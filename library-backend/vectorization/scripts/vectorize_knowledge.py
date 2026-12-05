"""Index only approved FAQ and policy content for chatbot retrieval."""

from __future__ import annotations

import json
import os
import re
import uuid
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pyvi.ViTokenizer import tokenize
from qdrant_client import QdrantClient, models
from sentence_transformers import SentenceTransformer


BACKEND_DIR = Path(__file__).resolve().parents[2]
KNOWLEDGE_DIR = BACKEND_DIR / "chatbot-knowledge"
load_dotenv(BACKEND_DIR / ".env")

MODEL_NAME = os.getenv("EMBEDDING_MODEL", "dangvantuan/vietnamese-embedding").strip()
COLLECTION_NAME = os.getenv("QDRANT_KNOWLEDGE_COLLECTION", "library_chat_knowledge_v1").strip()
QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333").strip()
QDRANT_API_KEY = os.getenv("QDRANT_API_KEY", "").strip() or None
MAX_CHUNK_TOKENS = 420
TOKEN_OVERLAP = 48
POINT_NAMESPACE = uuid.UUID("b2ec8e66-7f4a-4c9e-a196-063fa0f35e17")


def parse_front_matter(content: str) -> tuple[dict[str, str], str]:
    match = re.match(r"\A---\s*\r?\n(.*?)\r?\n---\s*\r?\n?(.*)\Z", content, re.S)
    if not match:
        return {}, content
    metadata: dict[str, str] = {}
    for line in match.group(1).splitlines():
        if ":" not in line:
            continue
        key, value = line.split(":", 1)
        metadata[key.strip()] = value.strip().strip("\"'")
    return metadata, match.group(2)


def parse_audience(value: str) -> list[str]:
    return [part.strip().strip("\"'") for part in value.strip("[]").split(",") if part.strip()]


def get_effective_model_limit(model: SentenceTransformer) -> int:
    transformer = model[0]
    model_config = getattr(getattr(transformer, "auto_model", None), "config", None)
    max_positions = getattr(model_config, "max_position_embeddings", model.max_seq_length)
    padding_token_id = getattr(model_config, "pad_token_id", 0) or 0
    return max(2, min(model.max_seq_length, int(max_positions) - int(padding_token_id) - 1))


def read_approved_documents() -> list[dict[str, Any]]:
    documents: list[dict[str, Any]] = []
    faq_path = KNOWLEDGE_DIR / "faq" / "faq.v1.json"
    if faq_path.exists():
        faq_items = json.loads(faq_path.read_text(encoding="utf-8"))
        for item in faq_items:
            if item.get("status") != "approved":
                continue
            questions = [item.get("question", ""), *item.get("paraphrases", [])]
            text = "Câu hỏi: " + " | ".join(question.strip() for question in questions if question.strip())
            text += "\nCâu trả lời đã duyệt: " + item.get("answer", "").strip()
            documents.append({
                "document_id": item["id"],
                "title": item.get("question", item["id"]),
                "text": text,
                "category": item.get("category", "faq"),
                "audience": item.get("audience", ["guest", "reader"]),
                "source": item.get("source", "faq"),
                "version": int(item.get("version", 1)),
            })

    policy_dir = KNOWLEDGE_DIR / "policies"
    for path in sorted(policy_dir.glob("*.md")):
        if path.name.lower() == "readme.md":
            continue
        metadata, body = parse_front_matter(path.read_text(encoding="utf-8"))
        if metadata.get("status") != "approved":
            continue
        paragraphs = [part.strip() for part in re.split(r"\n\s*\n", body) if part.strip()]
        if paragraphs:
            documents.append({
                "document_id": metadata.get("documentId", path.stem),
                "title": metadata.get("title", path.stem),
                "text": "\n\n".join(paragraphs),
                "category": "policy",
                "audience": parse_audience(metadata.get("audience", "[guest, reader]")),
                "source": metadata.get("source", path.name),
                "version": int(metadata.get("version", "1")),
            })
    return documents


def split_text(model: SentenceTransformer, text: str) -> list[str]:
    tokenizer_model = model.tokenizer
    chunk_limit = min(MAX_CHUNK_TOKENS, model.max_seq_length)

    def token_count(value: str) -> int:
        return len(tokenizer_model.encode(tokenize(value), add_special_tokens=True, verbose=False))

    if token_count(text) <= chunk_limit:
        return [text]

    chunks: list[str] = []
    current_words: list[str] = []
    words = text.split()
    for word in words:
        candidate = ' '.join([*current_words, word])
        if token_count(candidate) <= chunk_limit:
            current_words.append(word)
            continue

        if current_words:
            chunks.append(' '.join(current_words))
            overlap_words: list[str] = []
            for previous_word in reversed(current_words):
                candidate_overlap = ' '.join([previous_word, *overlap_words])
                if token_count(candidate_overlap) > TOKEN_OVERLAP:
                    break
                overlap_words.insert(0, previous_word)
            while overlap_words and token_count(' '.join([*overlap_words, word])) > chunk_limit:
                overlap_words.pop(0)
            current_words = [*overlap_words, word]
        else:
            # A single unusually long token should still be bounded before encode.
            chunks.append(word[: max(1, chunk_limit * 2)])
            current_words = []

    if current_words:
        chunks.append(' '.join(current_words))
    return chunks


def point_id(document_id: str, version: int, chunk_index: int) -> str:
    stable_key = f"{document_id}:v{version}:chunk:{chunk_index}"
    return str(uuid.uuid5(POINT_NAMESPACE, stable_key))


def ensure_collection(client: QdrantClient, vector_size: int) -> None:
    if client.collection_exists(COLLECTION_NAME):
        return
    client.create_collection(
        collection_name=COLLECTION_NAME,
        vectors_config=models.VectorParams(size=vector_size, distance=models.Distance.COSINE),
    )
    for field in ("status", "audience", "document_id", "category"):
        client.create_payload_index(COLLECTION_NAME, field, field_schema=models.PayloadSchemaType.KEYWORD)


def main() -> None:
    documents = read_approved_documents()
    model = SentenceTransformer(MODEL_NAME)
    model.max_seq_length = get_effective_model_limit(model)
    vector_size = model.get_embedding_dimension()
    chunk_limit = min(MAX_CHUNK_TOKENS, model.max_seq_length)
    print(f"Giới hạn model thực tế: {model.max_seq_length} token tổng mỗi đoạn.")
    client = QdrantClient(url=QDRANT_URL, api_key=QDRANT_API_KEY, timeout=30)
    try:
        ensure_collection(client, vector_size)
        points: list[models.PointStruct] = []
        active_ids: set[str] = set()
        for document in documents:
            chunks = split_text(model, document["text"])
            if not chunks:
                continue
            vectors = model.encode(
                [tokenize(chunk) for chunk in chunks],
                normalize_embeddings=True,
                convert_to_numpy=True,
            )
            for index, (chunk, vector) in enumerate(zip(chunks, vectors, strict=False)):
                identifier = point_id(document["document_id"], document["version"], index)
                active_ids.add(identifier)
                payload = dict(document)
                payload.update({"text": chunk, "status": "approved", "chunk_index": index, "embedding_model": MODEL_NAME})
                points.append(models.PointStruct(id=identifier, vector=vector.tolist(), payload=payload))

        if points:
            client.upsert(collection_name=COLLECTION_NAME, points=points, wait=True)

        stale_ids: list[str] = []
        offset = None
        while True:
            existing, offset = client.scroll(
                collection_name=COLLECTION_NAME,
                limit=256,
                offset=offset,
                with_payload=False,
                with_vectors=False,
            )
            stale_ids.extend(str(point.id) for point in existing if str(point.id) not in active_ids)
            if offset is None:
                break
        if stale_ids:
            client.delete(
                collection_name=COLLECTION_NAME,
                points_selector=models.PointIdsList(points=stale_ids),
                wait=True,
            )
        print(f"Đã lập chỉ mục {len(points)} đoạn từ {len(documents)} mục đã duyệt vào '{COLLECTION_NAME}'; đã xóa {len(stale_ids)} đoạn cũ.")
        if not documents:
            print("Hiện chưa có FAQ/chính sách nào được duyệt. Không có tài liệu nháp nào được lập chỉ mục.")
    finally:
        client.close()


if __name__ == "__main__":
    main()
