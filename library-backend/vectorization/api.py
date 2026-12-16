"""Persistent Vietnamese embedding and Qdrant search API for the Node backend."""

from __future__ import annotations

import os
import re
import secrets
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from pyvi.ViTokenizer import tokenize
from qdrant_client import QdrantClient, models
from sentence_transformers import SentenceTransformer


# =============================================================================
# CẤU HÌNH MÔ HÌNH EMBEDDING VÀ CSDL VECTOR QDRANT (đọc từ library-backend/.env)
# =============================================================================
BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")
MODEL_NAME = os.getenv("EMBEDDING_MODEL", "dangvantuan/vietnamese-embedding").strip()
COLLECTION_NAME = os.getenv("QDRANT_COLLECTION", "library_books_v1").strip()
KNOWLEDGE_COLLECTION_NAME = os.getenv("QDRANT_KNOWLEDGE_COLLECTION", "library_chat_knowledge_v1").strip()
QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333").strip()
QDRANT_API_KEY = os.getenv("QDRANT_API_KEY", "").strip() or None
SERVICE_API_KEY = os.getenv("EMBEDDING_SERVICE_API_KEY", "").strip()
SCORE_THRESHOLD = float(os.getenv("EMBEDDING_SCORE_THRESHOLD", "0.35"))
BOOK_POINT_NAMESPACE = uuid.UUID("18ab8e50-3a6e-4e1c-95bd-21fa6b793650")


def stable_book_point_id(book_id: str) -> str:
    """Chuyển MongoDB ObjectId (24 ký tự hex) thành UUID cố định làm khóa chính trong Qdrant."""
    return str(uuid.uuid5(BOOK_POINT_NAMESPACE, f"library-book:{book_id}"))

# Lưu giữ model và kết nối Qdrant xuyên suốt vòng đời server để không phải nạp lại mỗi request
runtime: dict[str, Any] = {}


def get_effective_model_limit(model: SentenceTransformer) -> int:
    """Tính độ dài chuỗi token tối đa an toàn (tránh vượt max_position_embeddings của PhoBERT)."""
    transformer = model[0]
    model_config = getattr(getattr(transformer, "auto_model", None), "config", None)
    max_positions = getattr(model_config, "max_position_embeddings", model.max_seq_length)
    padding_token_id = getattr(model_config, "pad_token_id", 0) or 0
    return max(2, min(model.max_seq_length, int(max_positions) - int(padding_token_id) - 1))


SEARCH_FILLER_PREFIX = re.compile(
    r"^(?:(?:cho\s+(?:tôi|mình)\s+)?(?:tìm(?:\s+kiếm)?|gợi\s+ý|đề\s+xuất|giới\s+thiệu|xem)\s+)?"
    r"(?:(?:những|các|một\s+số|vài|một)\s+)?"
    r"(?:(?:quyển|cuốn|đầu|tác\s+phẩm|truyện|tiểu\s+thuyết)\s+)?"
    r"(?:sách\s+)?"
    r"(?:(?:nói\s+về|viết\s+về|kể\s+về|liên\s+quan\s+đến|về\s+chủ\s+đề|về\s+đề\s+tài|về|có\s+nội\s+dung|lấy)\s+)?",
    re.IGNORECASE,
)


def clean_semantic_query(raw_query: str) -> str:
    """Loại bỏ cụm mở đầu thừa (ví dụ 'Những quyển sách lấy ...') để không làm nhiễu vector ngữ nghĩa."""
    text = " ".join(raw_query.strip().split())
    cleaned = SEARCH_FILLER_PREFIX.sub("", text).strip(" ,;:-?!")
    return cleaned if len(cleaned) >= 2 else text


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    category_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    author_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    publisher_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{24}$")
    year: int | None = Field(default=None, ge=1000, le=2200)
    limit: int = Field(default=1000, ge=1, le=1000)
    score_threshold: float | None = Field(default=None, ge=0, le=1)
    relative_drop: float = Field(default=0.14, ge=0, le=1)


class BookUpsertRequest(BaseModel):
    book_id: str = Field(pattern=r"^[0-9a-fA-F]{24}$")
    title: str = Field(default="", max_length=500)
    author_text: str = Field(default="", max_length=500)
    category_names: list[str] = Field(default_factory=list, max_length=30)
    description: str = Field(default="", max_length=5000)
    status: str = Field(default="active", pattern=r"^(active|hidden)$")
    category_ids: list[str] = Field(default_factory=list, max_length=30)
    author_ids: list[str] = Field(default_factory=list, max_length=30)
    publisher_id: str | None = Field(default=None)
    publish_year: int | None = Field(default=None, ge=1000, le=2200)


class WeightedTextItem(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    weight: float = Field(default=1.0, gt=0, le=10)


class RecommendationRequest(BaseModel):
    profile_texts: list[str] = Field(default_factory=list, max_length=100)
    long_term_items: list[WeightedTextItem] = Field(default_factory=list, max_length=100)
    search_items: list[WeightedTextItem] = Field(default_factory=list, max_length=30)
    long_term_weight: float = Field(default=0.7, ge=0, le=1)
    search_weight: float = Field(default=0.3, ge=0, le=1)
    exclude_book_ids: list[str] = Field(default_factory=list, max_length=1000)
    limit: int = Field(default=12, ge=1, le=30)


class KnowledgeSearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    audience: str = Field(pattern=r"^(guest|reader|staff|admin)$")
    limit: int = Field(default=5, ge=1, le=8)
    score_threshold: float = Field(default=0.3, ge=0, le=1)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Khởi tạo 1 lần duy nhất khi bật FastAPI: nạp mô hình embedding tiếng Việt và kết nối Qdrant."""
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
    """
    Endpoint tìm kiếm ngữ nghĩa cho sách:
    1. Làm sạch câu truy vấn (bỏ cụm mở đầu thừa) -> tách từ tiếng Việt (pyvi) -> sinh vector 768 chiều chuẩn hóa L2.
    2. Lọc theo metadata trên Qdrant (chỉ sách active + thể loại/tác giả/NXB/năm nếu có).
    3. Truy vấn Cosine Similarity với ngưỡng tối thiểu (score_threshold) và lọc độ rơi tương đối (relative_drop)
       so với kết quả Top 1 để loại bớt sách nhiễu ở đuôi danh sách.
    """
    verify_service_key(x_service_key)
    cleaned_query = clean_semantic_query(payload.query)
    # Tách từ tiếng Việt bằng pyvi (bắt buộc cho họ PhoBERT) rồi mã hóa thành vector chuẩn hóa L2
    query_vector = runtime["model"].encode(
        tokenize(cleaned_query), normalize_embeddings=True, convert_to_numpy=True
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

    effective_threshold = (
        payload.score_threshold if payload.score_threshold is not None else SCORE_THRESHOLD
    )
    try:
        result = runtime["qdrant"].query_points(
            collection_name=COLLECTION_NAME,
            query=query_vector,
            query_filter=models.Filter(must=conditions),
            limit=payload.limit,
            score_threshold=effective_threshold,
            with_payload=["book_id"],
            with_vectors=False,
        )
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail="Chưa có collection sách trong Qdrant hoặc dịch vụ lưu trữ chưa sẵn sàng.",
        ) from error

    points = [
        {"book_id": str(point.payload["book_id"]), "score": float(point.score)}
        for point in result.points
        if point.payload and point.payload.get("book_id")
    ]
    # Lọc thêm theo độ rơi tương đối: bỏ các sách kém điểm Top 1 quá relative_drop (mặc định 0.14)
    if points and payload.relative_drop > 0:
        min_relative = max(effective_threshold, points[0]["score"] - payload.relative_drop)
        points = [item for item in points if item["score"] >= min_relative]
    return {"results": points}


@app.post("/books/upsert")
def upsert_book_vector(
    payload: BookUpsertRequest,
    x_service_key: str | None = Header(default=None),
) -> dict[str, Any]:
    """
    Đồng bộ vector cho 1 cuốn sách lên Qdrant (được Node backend gọi khi thêm/sửa sách).
    Ghép Tên sách + Tác giả + Thể loại + Mô tả -> tách từ pyvi -> mã hóa 768d -> upsert vào Qdrant.
    """
    verify_service_key(x_service_key)
    parts = [
        f"Tên sách: {payload.title}",
        f"Tác giả: {payload.author_text}",
        f"Thể loại: {', '.join(name for name in payload.category_names if name)}",
        f"Nội dung: {payload.description}",
    ]
    raw_text = " ".join(" ".join(part.split()) for part in parts if part.split())
    vector = runtime["model"].encode(
        tokenize(raw_text), normalize_embeddings=True, convert_to_numpy=True
    ).tolist()
    point_payload: dict[str, Any] = {
        "book_id": payload.book_id,
        "status": payload.status,
        "category_ids": payload.category_ids,
        "author_ids": payload.author_ids,
    }
    if payload.publisher_id:
        point_payload["publisher_id"] = payload.publisher_id
    if payload.publish_year is not None:
        point_payload["publish_year"] = int(payload.publish_year)
    try:
        runtime["qdrant"].upsert(
            collection_name=COLLECTION_NAME,
            points=[
                models.PointStruct(
                    id=stable_book_point_id(payload.book_id),
                    vector=vector,
                    payload=point_payload,
                )
            ],
            wait=False,
        )
    except Exception as error:
        raise HTTPException(status_code=503, detail="Không thể đồng bộ vector sách vào Qdrant.") from error
    return {"status": "ok", "book_id": payload.book_id}


@app.delete("/books/{book_id}")
def delete_book_vector(
    book_id: str,
    x_service_key: str | None = Header(default=None),
) -> dict[str, Any]:
    verify_service_key(x_service_key)
    try:
        runtime["qdrant"].delete(
            collection_name=COLLECTION_NAME,
            points_selector=models.PointIdsList(points=[stable_book_point_id(book_id)]),
            wait=False,
        )
    except Exception as error:
        raise HTTPException(status_code=503, detail="Không thể xóa vector sách khỏi Qdrant.") from error
    return {"status": "ok", "book_id": book_id}


def build_weighted_profile_vector(items: list[WeightedTextItem]) -> list[float] | None:
    """
    Tổng hợp nhiều văn bản kèm trọng số (đã tính time-decay từ Node) thành 1 vector đại diện duy nhất:
    - Bước 1: Tách từ pyvi và mã hóa từng văn bản thành vector chuẩn hóa L2.
    - Bước 2: Cộng có trọng số (weighted sum) rồi chuẩn hóa lại L2 để dùng trực tiếp cho Cosine Similarity.
    """
    valid_items = [item for item in items if item.text.strip() and item.weight > 0]
    if not valid_items:
        return None
    texts = [tokenize(item.text.strip()) for item in valid_items]
    vectors = runtime["model"].encode(
        texts,
        normalize_embeddings=True,
        convert_to_numpy=True,
    )
    if len(vectors) == 0:
        return None
    weighted_sum = sum(vectors[i] * float(valid_items[i].weight) for i in range(len(valid_items)))
    norm = float((weighted_sum**2).sum() ** 0.5)
    if not norm:
        return None
    return (weighted_sum / norm).tolist()


def query_book_candidates(
    query_vector: list[float],
    conditions: list[models.FieldCondition],
    limit: int,
) -> dict[str, float]:
    """Truy vấn Top ứng viên sách từ Qdrant cho 1 vector hồ sơ, trả về map {book_id: cosine_score}."""
    result = runtime["qdrant"].query_points(
        collection_name=COLLECTION_NAME,
        query=query_vector,
        query_filter=models.Filter(must=conditions),
        limit=limit,
        score_threshold=SCORE_THRESHOLD,
        with_payload=["book_id"],
        with_vectors=False,
    )
    scores: dict[str, float] = {}
    for point in result.points:
        if point.payload and point.payload.get("book_id"):
            scores[str(point.payload["book_id"])] = float(point.score)
    return scores


@app.post("/recommend")
def recommend_books(payload: RecommendationRequest, x_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    """
    Endpoint Gợi ý sách cá nhân hóa theo kiến trúc 2-Vector + Score Fusion:
    1. Tạo 2 vector độc lập: long_term_vector (sở thích dài hạn) và search_vector (lịch sử tìm kiếm gần đây).
    2. Truy vấn Qdrant riêng cho từng vector (đã loại trừ các sách độc giả từng mượn/lưu kệ/đánh giá).
    3. Trộn điểm cuối theo tỷ lệ 70% dài hạn + 30% tìm kiếm (nếu thiếu 1 nhánh thì dồn 100% cho nhánh còn lại).
    4. Sắp xếp giảm dần theo điểm tổng hợp và trả về Top limit cuốn sách.
    """
    verify_service_key(x_service_key)
    long_term_items = list(payload.long_term_items)
    if not long_term_items and payload.profile_texts:
        long_term_items = [
            WeightedTextItem(text=text.strip(), weight=1.0)
            for text in payload.profile_texts
            if text.strip()
        ]

    long_term_vector = build_weighted_profile_vector(long_term_items)
    search_vector = build_weighted_profile_vector(payload.search_items)
    if long_term_vector is None and search_vector is None:
        return {"results": []}

    conditions: list[models.FieldCondition] = [
        models.FieldCondition(key="status", match=models.MatchValue(value="active"))
    ]
    if payload.exclude_book_ids:
        conditions.append(models.FieldCondition(
            key="book_id", match=models.MatchExcept(**{"except": payload.exclude_book_ids})
        ))

    candidate_limit = min(60, max(payload.limit * 2, 24))
    try:
        long_term_scores = (
            query_book_candidates(long_term_vector, conditions, candidate_limit)
            if long_term_vector is not None
            else {}
        )
        search_scores = (
            query_book_candidates(search_vector, conditions, candidate_limit)
            if search_vector is not None
            else {}
        )
    except Exception as error:
        raise HTTPException(status_code=503, detail="Qdrant chưa sẵn sàng cho gợi ý sách.") from error

    all_book_ids = set(long_term_scores.keys()) | set(search_scores.keys())
    if not all_book_ids:
        return {"results": []}

    has_long_term = long_term_vector is not None and bool(long_term_scores)
    has_search = search_vector is not None and bool(search_scores)
    if has_long_term and has_search:
        weight_total = payload.long_term_weight + payload.search_weight
        w_lt = (payload.long_term_weight / weight_total) if weight_total > 0 else 0.7
        w_search = (payload.search_weight / weight_total) if weight_total > 0 else 0.3
    elif has_long_term:
        w_lt, w_search = 1.0, 0.0
    else:
        w_lt, w_search = 0.0, 1.0

    fused = []
    for book_id in all_book_ids:
        lt_score = long_term_scores.get(book_id, 0.0)
        s_score = search_scores.get(book_id, 0.0)
        final_score = (w_lt * lt_score) + (w_search * s_score)
        fused.append({
            "book_id": book_id,
            "score": float(final_score),
            "long_term_score": float(lt_score),
            "search_score": float(s_score),
        })

    fused.sort(key=lambda item: item["score"], reverse=True)
    return {"results": fused[: payload.limit]}


@app.post("/knowledge/search")
def search_knowledge(payload: KnowledgeSearchRequest, x_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    """
    Endpoint RAG cho Chatbot: mã hóa câu hỏi bằng pyvi + vietnamese-embedding,
    chỉ truy vấn các tài liệu đã duyệt (status = 'approved') khớp đúng nhóm người dùng (audience: guest/reader/staff/admin).
    """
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
