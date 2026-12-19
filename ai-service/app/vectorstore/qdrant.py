import json
import math
import re
from collections import Counter
from uuid import NAMESPACE_URL, uuid5

from qdrant_client import QdrantClient, models
from qdrant_client.http.exceptions import (
    ResponseHandlingException,
    UnexpectedResponse,
)

from app.core.config import ServiceSettings, get_settings
from app.embeddings.provider import OpenAICompatibleEmbeddingProvider

MAX_AUTHORIZED_DOCUMENTS = 1000
MAX_KEYWORD_CANDIDATES = 500
MAX_SEMANTIC_CANDIDATES = 200
RRF_CONSTANT = 60


class VectorStoreError(RuntimeError):
    """Raised when vectors cannot be safely persisted to Qdrant."""


class QdrantDocumentIndex:
    def __init__(
        self,
        embedding_provider: OpenAICompatibleEmbeddingProvider,
        settings: ServiceSettings | None = None,
        *,
        client: QdrantClient | None = None,
        create_payload_indexes: bool = True,
    ) -> None:
        self._settings = settings or get_settings()
        if client is None and not self._settings.qdrant_url:
            raise VectorStoreError("QDRANT_URL is not configured.")

        self._embedding_provider = embedding_provider
        self._create_payload_indexes = create_payload_indexes
        self._client = client or QdrantClient(
            url=self._settings.qdrant_url,
            api_key=self._settings.qdrant_api_key or None,
            timeout=10,
        )

    def close(self) -> None:
        self._client.close()
        self._embedding_provider.close()

    def _ensure_collection(self) -> None:
        collection_name = self._settings.qdrant_collection
        if not collection_name:
            raise VectorStoreError("QDRANT_COLLECTION must not be empty.")

        try:
            collection = self._client.get_collection(collection_name)
        except UnexpectedResponse as error:
            if error.status_code != 404:
                raise VectorStoreError(
                    "Qdrant rejected access to the configured collection."
                ) from error
            self._create_collection()
            return
        except ResponseHandlingException as error:
            raise VectorStoreError("The configured Qdrant service could not be reached.") from error
        except ValueError:
            self._create_collection()
            return
        self._validate_collection(collection)
        self._ensure_payload_indexes()

    def _create_collection(self) -> None:
        collection_name = self._settings.qdrant_collection
        try:
            self._client.create_collection(
                collection_name=collection_name,
                vectors_config=models.VectorParams(
                    size=self._settings.embedding_dimension,
                    distance=models.Distance.COSINE,
                ),
            )
            self._ensure_payload_indexes()
        except (UnexpectedResponse, ResponseHandlingException, ValueError) as error:
            raise VectorStoreError("Qdrant could not initialize the document collection.") from error

    def _ensure_payload_indexes(self) -> None:
        if not self._create_payload_indexes:
            return

        try:
            for field_name in ("organization_id", "document_id"):
                self._client.create_payload_index(
                    collection_name=self._settings.qdrant_collection,
                    field_name=field_name,
                    field_schema=models.PayloadSchemaType.KEYWORD,
                )
            self._client.create_payload_index(
                collection_name=self._settings.qdrant_collection,
                field_name="text",
                field_schema=models.TextIndexParams(
                    type="text",
                    tokenizer=models.TokenizerType.WORD,
                    min_token_len=2,
                    lowercase=True,
                ),
            )
        except (UnexpectedResponse, ResponseHandlingException, ValueError) as error:
            raise VectorStoreError("Qdrant could not initialize document filters.") from error

    def _validate_collection(self, collection: models.CollectionInfo) -> None:
        vector_config = collection.config.params.vectors
        if not isinstance(vector_config, models.VectorParams):
            raise VectorStoreError(
                "Qdrant collection must use one unnamed dense vector."
            )
        if vector_config.size != self._settings.embedding_dimension:
            raise VectorStoreError(
                "Qdrant collection vector size does not match EMBEDDING_DIMENSION."
            )
        if vector_config.distance != models.Distance.COSINE:
            raise VectorStoreError(
                "Qdrant collection must use cosine distance for this embedding model."
            )

    @staticmethod
    def _point_id(
        organization_id: str,
        document_id: str,
        chunk_index: int,
    ) -> str:
        return str(
            uuid5(
                NAMESPACE_URL,
                json.dumps(
                    [organization_id, document_id, chunk_index],
                    separators=(",", ":"),
                ),
            )
        )

    def index_document(
        self,
        *,
        organization_id: str,
        document_id: str,
        chunks: list[dict[str, object]],
    ) -> int:
        if not organization_id.strip() or not document_id.strip():
            raise ValueError("Organization and document identifiers are required.")
        if not chunks:
            raise ValueError("At least one text chunk is required.")

        chunk_indexes: set[int] = set()
        texts: list[str] = []
        for chunk in chunks:
            chunk_index = chunk["chunk_index"]
            text = chunk["text"]
            page_number = chunk.get("page_number")
            if not isinstance(chunk_index, int) or chunk_index < 0:
                raise ValueError("Chunk indexes must be non-negative integers.")
            if chunk_index in chunk_indexes:
                raise ValueError("Chunk indexes must be unique within a document.")
            if not isinstance(text, str) or not text.strip():
                raise ValueError("Every indexed chunk must contain text.")
            if page_number is not None and (
                not isinstance(page_number, int) or page_number < 1
            ):
                raise ValueError("Chunk page numbers must be positive integers.")
            chunk_indexes.add(chunk_index)
            texts.append(text)

        vectors = self._embedding_provider.embed_texts(texts)
        if len(vectors) != len(chunks):
            raise VectorStoreError("Embedding count did not match the document chunks.")
        self._ensure_collection()
        points = [
            models.PointStruct(
                id=self._point_id(
                    organization_id,
                    document_id,
                    int(chunk["chunk_index"]),
                ),
                vector=vector,
                payload={
                    "organization_id": organization_id,
                    "document_id": document_id,
                    "chunk_index": int(chunk["chunk_index"]),
                    "page_number": chunk.get("page_number"),
                    "text": str(chunk["text"]),
                },
            )
            for chunk, vector in zip(chunks, vectors, strict=True)
        ]

        try:
            self._client.upsert(
                collection_name=self._settings.qdrant_collection,
                points=points,
                wait=True,
            )
            self._client.delete(
                collection_name=self._settings.qdrant_collection,
                points_selector=models.FilterSelector(
                    filter=models.Filter(
                        must=[
                            models.FieldCondition(
                                key="organization_id",
                                match=models.MatchValue(value=organization_id),
                            ),
                            models.FieldCondition(
                                key="document_id",
                                match=models.MatchValue(value=document_id),
                            ),
                        ],
                        must_not=[
                            models.FieldCondition(
                                key="chunk_index",
                                match=models.MatchAny(any=sorted(chunk_indexes)),
                            ),
                        ],
                    ),
                ),
                wait=True,
            )
        except (UnexpectedResponse, ResponseHandlingException, ValueError) as error:
            raise VectorStoreError("Qdrant could not store the document vectors.") from error

        return len(points)

    def delete_document(
        self,
        *,
        organization_id: str,
        document_id: str,
    ) -> None:
        if not organization_id.strip() or not document_id.strip():
            raise ValueError("Organization and document identifiers are required.")

        collection_name = self._settings.qdrant_collection
        if not collection_name:
            raise VectorStoreError("QDRANT_COLLECTION must not be empty.")
        try:
            self._client.get_collection(collection_name)
        except UnexpectedResponse as error:
            if error.status_code == 404:
                return
            raise VectorStoreError(
                "Qdrant rejected access to the configured collection.",
            ) from error
        except ResponseHandlingException as error:
            raise VectorStoreError(
                "The configured Qdrant service could not be reached.",
            ) from error
        except ValueError as error:
            if str(error) == f"Collection {collection_name} not found":
                return
            raise VectorStoreError(
                "Qdrant rejected access to the configured collection.",
            ) from error

        try:
            self._client.delete(
                collection_name=collection_name,
                points_selector=models.FilterSelector(
                    filter=models.Filter(
                        must=[
                            models.FieldCondition(
                                key="organization_id",
                                match=models.MatchValue(value=organization_id),
                            ),
                            models.FieldCondition(
                                key="document_id",
                                match=models.MatchValue(value=document_id),
                            ),
                        ],
                    ),
                ),
                wait=True,
            )
        except (UnexpectedResponse, ResponseHandlingException, ValueError) as error:
            raise VectorStoreError(
                "Qdrant could not remove the document vectors.",
            ) from error

    def retrieve_hybrid(
        self,
        *,
        organization_id: str,
        authorized_document_ids: list[str],
        query: str,
        top_k: int = 10,
    ) -> list[dict[str, object]]:
        normalized_query = re.sub(r"\s+", " ", query).strip()
        if not organization_id.strip():
            raise ValueError("An organization identifier is required.")
        if not normalized_query or len(normalized_query) > 2000:
            raise ValueError("The search query must contain 1 to 2000 characters.")
        if not 1 <= top_k <= 50:
            raise ValueError("top_k must be between 1 and 50.")
        if len(authorized_document_ids) > MAX_AUTHORIZED_DOCUMENTS:
            raise ValueError("The authorized document list exceeds the supported limit.")
        document_ids = sorted({
            document_id.strip()
            for document_id in authorized_document_ids
            if isinstance(document_id, str) and document_id.strip()
        })
        if not document_ids:
            return []

        self._ensure_collection()
        query_vector = self._embedding_provider.embed_texts([normalized_query])[0]
        authorized_filter = models.Filter(
            must=[
                models.FieldCondition(
                    key="organization_id",
                    match=models.MatchValue(value=organization_id),
                ),
                models.FieldCondition(
                    key="document_id",
                    match=models.MatchAny(any=document_ids),
                ),
            ],
        )
        try:
            semantic_response = self._client.query_points(
                collection_name=self._settings.qdrant_collection,
                query=query_vector,
                query_filter=authorized_filter,
                limit=min(top_k * 4, MAX_SEMANTIC_CANDIDATES),
                with_payload=True,
            )
            keyword_candidates, _ = self._client.scroll(
                collection_name=self._settings.qdrant_collection,
                scroll_filter=models.Filter(
                    must=[
                        *authorized_filter.must,
                        models.FieldCondition(
                            key="text",
                            match=models.MatchTextAny(text_any=normalized_query),
                        ),
                    ],
                ),
                limit=MAX_KEYWORD_CANDIDATES,
                with_payload=True,
            )
        except (UnexpectedResponse, ResponseHandlingException, ValueError) as error:
            raise VectorStoreError("Qdrant could not retrieve authorized document chunks.") from error

        semantic_points = semantic_response.points
        keyword_ranked = self._rank_keyword_candidates(keyword_candidates, normalized_query)
        fused: dict[str, dict[str, object]] = {}
        for rank, point in enumerate(semantic_points, start=1):
            self._add_ranked_point(fused, point, rank)
        for rank, point in enumerate(keyword_ranked, start=1):
            self._add_ranked_point(fused, point, rank)

        results = sorted(
            fused.values(),
            key=lambda result: (
                -float(result["score"]),
                str(result["document_id"]),
                int(result["chunk_index"]),
            ),
        )[:top_k]
        return results

    @staticmethod
    def _rank_keyword_candidates(
        points: list[models.Record],
        query: str,
    ) -> list[models.Record]:
        terms = set(re.findall(r"\w+", query.casefold()))
        if not points or not terms:
            return []

        tokenized = [
            re.findall(r"\w+", str((point.payload or {}).get("text", "")).casefold())
            for point in points
        ]
        document_frequency = Counter(
            term for tokens in tokenized for term in set(tokens) & terms
        )
        average_length = sum(map(len, tokenized)) / len(tokenized) or 1.0
        scored = []
        for point, tokens in zip(points, tokenized, strict=True):
            counts = Counter(tokens)
            score = 0.0
            for term in terms:
                frequency = counts[term]
                if frequency == 0:
                    continue
                frequency_in_documents = document_frequency[term]
                inverse_frequency = math.log(
                    1 + (
                        len(points) - frequency_in_documents + 0.5
                    ) / (frequency_in_documents + 0.5)
                )
                score += inverse_frequency * (
                    frequency * 2.2
                    / (
                        frequency
                        + 1.2 * (0.25 + 0.75 * len(tokens) / average_length)
                    )
                )
            scored.append((score, str(point.id), point))
        return [
            point
            for _, _, point in sorted(scored, key=lambda item: (-item[0], item[1]))
        ]

    @staticmethod
    def _add_ranked_point(
        fused: dict[str, dict[str, object]],
        point: models.ScoredPoint | models.Record,
        rank: int,
    ) -> None:
        point_id = str(point.id)
        payload = point.payload or {}
        result = fused.get(point_id)
        if result is None:
            result = {
                "document_id": payload.get("document_id"),
                "chunk_index": payload.get("chunk_index"),
                "page_number": payload.get("page_number"),
                "text": payload.get("text"),
                "score": 0.0,
            }
            fused[point_id] = result
        result["score"] = float(result["score"]) + 1 / (RRF_CONSTANT + rank)
