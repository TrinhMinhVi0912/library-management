"""Persistent Vietnamese embedding and Qdrant search API for the Node backend."""

from __future__ import annotations

import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from pyvi.ViTokenizer import tokenize
from qdrant_client import QdrantClient, models
from sentence_transformers import SentenceTransformer


BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")
MODEL_NAME = os.getenv("EMBEDDING_MODEL", "dangvantuan/vietnamese-embedding").strip()
COLLECTION_NAME = os.getenv("QDRANT_COLLECTION", "library_books_v1").strip()
KNOWLEDGE_COLLECTION_NAME = os.getenv("QDRANT_KNOWLEDGE_COLLECTION", "library_chat_knowledge_v1").strip()
QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333").strip()
QDRANT_API_KEY = os.getenv("QDRANT_API_KEY", "").strip() or None
SERVICE_API_KEY = os.getenv("EMBEDDING_SERVICE_API_KEY", "").strip()
SCORE_THRESHOLD = float(os.getenv("EMBEDDING_SCORE_THRESHOLD", "0.2"))

runtime: dict[str, Any] = {}


def get_effective_model_limit(model: SentenceTransformer) -> int:
    transformer = model[0]
    model_config = getattr(getattr(transformer, "auto_model", None), "config", None)
    max_positions = getattr(model_config, "max_position_embeddings", model.max_seq_length)
    padding_token_id = getattr(model_config, "pad_token_id", 0) or 0
    return max(2, min(model.max_seq_length, int(max_positions) - int(padding_token_id) - 1))


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    category_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    author_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    publisher_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    year: int | None = Field(default=None, ge=1000, le=2200)
    limit: int = Field(default=1000, ge=1, le=1000)


class RecommendationRequest(BaseModel):
    profile_texts: list[str] = Field(min_length=1, max_length=100)
    exclude_book_ids: list[str] = Field(default_factory=list, max_length=1000)
    limit: int = Field(default=12, ge=1, le=30)


class KnowledgeSearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    audience: str = Field(pattern=r"^(guest|reader|staff|admin)$")
    limit: int = Field(default=5, ge=1, le=8)
    score_threshold: float = Field(default=0.3, ge=0, le=1)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    model = SentenceTransformer(MODEL_NAME)
    model.max_seq_length = get_effective_model_limit(model)
    runtime["model"] = model
    runtime["qdrant"] = QdrantClient(url=QDRANT_URL, api_key=QDRANT_API_KEY, timeout=30)
    yield
    runtime["qdrant"].close()


app = FastAPI(title="Library Semantic Search", lifespan=lifespan)


def verify_service_key(value: str | None) -> None:
    if SERVICE_API_KEY and not secrets.compare_digest(value or "", SERVICE_API_KEY):
        raise HTTPException(status_code=401, detail="Không được phép gọi dịch vụ tìm kiếm.")


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "collection": COLLECTION_NAME,
        "knowledge_collection": KNOWLEDGE_COLLECTION_NAME,
        "model": MODEL_NAME,
    }


@app.post("/search")
def search_books(payload: SearchRequest, x_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    verify_service_key(x_service_key)
    query_vector = runtime["model"].encode(
        tokenize(payload.query.strip()), normalize_embeddings=True, convert_to_numpy=True
    ).tolist()
    conditions: list[models.FieldCondition] = [
        models.FieldCondition(key="status", match=models.MatchValue(value="active"))
    ]
    if payload.category_id:
        conditions.append(models.FieldCondition(
            key="category_ids", match=models.MatchValue(value=payload.category_id)
        ))
    if payload.author_id:
        conditions.append(models.FieldCondition(
            key="author_ids", match=models.MatchValue(value=payload.author_id)
        ))
    if payload.publisher_id:
        conditions.append(models.FieldCondition(
            key="publisher_id", match=models.MatchValue(value=payload.publisher_id)
        ))
    if payload.year:
        conditions.append(models.FieldCondition(
            key="publish_year", match=models.MatchValue(value=payload.year)
        ))

    try:
        result = runtime["qdrant"].query_points(
            collection_name=COLLECTION_NAME,
            query=query_vector,
            query_filter=models.Filter(must=conditions),
            limit=payload.limit,
            score_threshold=SCORE_THRESHOLD,
            with_payload=["book_id"],
            with_vectors=False,
        )
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail="Chưa có collection sách trong Qdrant hoặc dịch vụ lưu trữ chưa sẵn sàng.",
        ) from error
    return {
        "results": [
            {"book_id": str(point.payload["book_id"]), "score": float(point.score)}
            for point in result.points
            if point.payload and point.payload.get("book_id")
        ]
    }


@app.post("/recommend")
def recommend_books(payload: RecommendationRequest, x_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    verify_service_key(x_service_key)
    profile_vectors = runtime["model"].encode(
        [tokenize(text.strip()) for text in payload.profile_texts if text.strip()],
        normalize_embeddings=True,
        convert_to_numpy=True,
    )
    if len(profile_vectors) == 0:
        return {"results": []}
    profile_vector = profile_vectors.mean(axis=0)
    norm = float((profile_vector**2).sum() ** 0.5)
    if norm:
        profile_vector = profile_vector / norm
    conditions: list[models.FieldCondition] = [
        models.FieldCondition(key="status", match=models.MatchValue(value="active"))
    ]
    if payload.exclude_book_ids:
        conditions.append(models.FieldCondition(
            key="book_id", match=models.MatchExcept(**{"except": payload.exclude_book_ids})
        ))
    try:
        result = runtime["qdrant"].query_points(
            collection_name=COLLECTION_NAME,
            query=profile_vector.tolist(),
            query_filter=models.Filter(must=conditions),
            limit=payload.limit,
            score_threshold=SCORE_THRESHOLD,
            with_payload=["book_id"],
            with_vectors=False,
        )
    except Exception as error:
        raise HTTPException(status_code=503, detail="Qdrant chưa sẵn sàng cho gợi ý sách.") from error
    return {
        "results": [
            {"book_id": str(point.payload["book_id"]), "score": float(point.score)}
            for point in result.points
            if point.payload and point.payload.get("book_id")
        ]
    }


@app.post("/knowledge/search")
def search_knowledge(payload: KnowledgeSearchRequest, x_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    verify_service_key(x_service_key)
    query_vector = runtime["model"].encode(
        tokenize(payload.query.strip()), normalize_embeddings=True, convert_to_numpy=True
    ).tolist()
    conditions = [
        models.FieldCondition(key="status", match=models.MatchValue(value="approved")),
        models.FieldCondition(key="audience", match=models.MatchAny(any=[payload.audience])),
    ]
    try:
        result = runtime["qdrant"].query_points(
            collection_name=KNOWLEDGE_COLLECTION_NAME,
            query=query_vector,
            query_filter=models.Filter(must=conditions),
            limit=payload.limit,
            score_threshold=payload.score_threshold,
            with_payload=["document_id", "title", "text", "category", "source", "audience", "status", "version"],
            with_vectors=False,
        )
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail="Kho tri thức chatbot chưa được lập chỉ mục hoặc chưa sẵn sàng.",
        ) from error
    return {
        "results": [
            {**point.payload, "score": float(point.score)}
            for point in result.points
            if point.payload and point.payload.get("status") == "approved"
        ]
    }
