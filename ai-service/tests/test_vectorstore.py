from dataclasses import replace

import pytest
from qdrant_client import QdrantClient, models

from app.core.config import get_settings
from app.vectorstore.qdrant import QdrantDocumentIndex, VectorStoreError


class FakeEmbeddingProvider:
    def __init__(self, vectors: list[list[float]]) -> None:
        self.vectors = vectors
        self.received_texts: list[str] = []
        self.closed = False

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        self.received_texts.extend(texts)
        return self.vectors[:len(texts)]

    def close(self) -> None:
        self.closed = True


def test_qdrant_indexes_vectors_with_organization_document_and_page_payloads() -> None:
    settings = replace(
        get_settings(),
        embedding_dimension=3,
        qdrant_collection="phase9_test_collection",
    )
    client = QdrantClient(location=":memory:")
    embedding_provider = FakeEmbeddingProvider([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])
    index = QdrantDocumentIndex(
        embedding_provider,
        settings,
        client=client,
        create_payload_indexes=False,
    )
    chunks = [
        {"chunk_index": 0, "page_number": 2, "text": "first passage"},
        {"chunk_index": 1, "page_number": None, "text": "second passage"},
    ]

    try:
        indexed_count = index.index_document(
            organization_id="org-a",
            document_id="doc-a",
            chunks=chunks,
        )
        records, next_offset = client.scroll(
            collection_name=settings.qdrant_collection,
            scroll_filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="organization_id",
                        match=models.MatchValue(value="org-a"),
                    ),
                    models.FieldCondition(
                        key="document_id",
                        match=models.MatchValue(value="doc-a"),
                    ),
                ],
            ),
            limit=10,
            with_payload=True,
            with_vectors=True,
        )

        assert indexed_count == 2
        assert len(embedding_provider.received_texts) == 2
        assert next_offset is None
        assert {record.payload["page_number"] for record in records} == {2, None}
        assert {record.payload["organization_id"] for record in records} == {"org-a"}
        assert {record.payload["document_id"] for record in records} == {"doc-a"}
        assert len({record.id for record in records}) == 2
    finally:
        client.close()


@pytest.mark.parametrize(
    "chunks",
    [
        [],
        [{"chunk_index": 0, "page_number": 1, "text": "first"}, {
            "chunk_index": 0,
            "page_number": 2,
            "text": "duplicate index",
        }],
        [{"chunk_index": -1, "page_number": 1, "text": "invalid index"}],
        [{"chunk_index": 0, "page_number": 0, "text": "invalid page"}],
        [{"chunk_index": 0, "page_number": None, "text": "  "}],
    ],
)
def test_qdrant_validates_chunks_before_embedding(chunks) -> None:
    settings = replace(get_settings(), embedding_dimension=3)
    embedding_provider = FakeEmbeddingProvider([])
    index = QdrantDocumentIndex(
        embedding_provider,
        settings,
        client=QdrantClient(location=":memory:"),
        create_payload_indexes=False,
    )
    try:
        with pytest.raises(ValueError):
            index.index_document(
                organization_id="org-a",
                document_id="doc-a",
                chunks=chunks,
            )
        assert embedding_provider.received_texts == []
    finally:
        index.close()


def test_qdrant_rejects_a_collection_with_wrong_vector_dimension() -> None:
    client = QdrantClient(location=":memory:")
    client.create_collection(
        collection_name="wrong_dimension_collection",
        vectors_config=models.VectorParams(
            size=2,
            distance=models.Distance.COSINE,
        ),
    )
    settings = replace(
        get_settings(),
        embedding_dimension=3,
        qdrant_collection="wrong_dimension_collection",
    )
    index = QdrantDocumentIndex(
        FakeEmbeddingProvider([[1.0, 0.0, 0.0]]),
        settings,
        client=client,
        create_payload_indexes=False,
    )
    try:
        with pytest.raises(VectorStoreError, match="vector size"):
            index.index_document(
                organization_id="org-a",
                document_id="doc-a",
                chunks=[{"chunk_index": 0, "page_number": None, "text": "passage"}],
            )
    finally:
        index.close()


def test_reindexing_a_document_removes_stale_chunks() -> None:
    settings = replace(
        get_settings(),
        embedding_dimension=3,
        qdrant_collection="reindex_test_collection",
    )
    client = QdrantClient(location=":memory:")
    index = QdrantDocumentIndex(
        FakeEmbeddingProvider(
            [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        ),
        settings,
        client=client,
        create_payload_indexes=False,
    )
    try:
        index.index_document(
            organization_id="org-b",
            document_id="doc-a",
            chunks=[
                {"chunk_index": 1, "page_number": 2, "text": "other organization"},
            ],
        )
        index.index_document(
            organization_id="org-a",
            document_id="doc-a",
            chunks=[
                {"chunk_index": 0, "page_number": 1, "text": "first passage"},
                {"chunk_index": 1, "page_number": 2, "text": "stale passage"},
            ],
        )
        index.index_document(
            organization_id="org-a",
            document_id="doc-a",
            chunks=[
                {"chunk_index": 0, "page_number": 1, "text": "updated passage"},
            ],
        )
        records, _ = client.scroll(
            collection_name=settings.qdrant_collection,
            scroll_filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="organization_id",
                        match=models.MatchValue(value="org-a"),
                    ),
                    models.FieldCondition(
                        key="document_id",
                        match=models.MatchValue(value="doc-a"),
                    ),
                ],
            ),
            limit=10,
            with_payload=True,
        )

        assert len(records) == 1
        assert records[0].payload["text"] == "updated passage"
        other_org_records, _ = client.scroll(
            collection_name=settings.qdrant_collection,
            scroll_filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="organization_id",
                        match=models.MatchValue(value="org-b"),
                    ),
                    models.FieldCondition(
                        key="document_id",
                        match=models.MatchValue(value="doc-a"),
                    ),
                ],
            ),
            limit=10,
            with_payload=True,
        )
        assert len(other_org_records) == 1
    finally:
        index.close()


def test_deleting_a_document_only_removes_vectors_from_its_organization() -> None:
    settings = replace(
        get_settings(),
        embedding_dimension=3,
        qdrant_collection="delete_document_test_collection",
    )
    client = QdrantClient(location=":memory:")
    index = QdrantDocumentIndex(
        FakeEmbeddingProvider([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]),
        settings,
        client=client,
        create_payload_indexes=False,
    )
    chunk = [{"chunk_index": 0, "page_number": 1, "text": "same identifier"}]
    try:
        index.index_document(
            organization_id="org-a",
            document_id="doc-a",
            chunks=chunk,
        )
        index.index_document(
            organization_id="org-b",
            document_id="doc-a",
            chunks=chunk,
        )

        index.delete_document(organization_id="org-a", document_id="doc-a")
        index.delete_document(organization_id="org-a", document_id="doc-a")

        remaining, _ = client.scroll(
            collection_name=settings.qdrant_collection,
            scroll_filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="document_id",
                        match=models.MatchValue(value="doc-a"),
                    ),
                ],
            ),
            limit=10,
            with_payload=True,
        )
        assert len(remaining) == 1
        assert remaining[0].payload["organization_id"] == "org-b"
    finally:
        index.close()


def test_deleting_a_document_from_a_missing_collection_is_idempotent() -> None:
    index = QdrantDocumentIndex(
        FakeEmbeddingProvider([]),
        replace(
            get_settings(),
            embedding_dimension=3,
            qdrant_collection="missing_delete_collection",
        ),
        client=QdrantClient(location=":memory:"),
        create_payload_indexes=False,
    )
    try:
        index.delete_document(organization_id="org-a", document_id="doc-a")
    finally:
        index.close()


@pytest.mark.parametrize(
    ("organization_id", "document_id"),
    [("", "doc-a"), ("org-a", "  ")],
)
def test_delete_document_rejects_blank_identifiers(
    organization_id: str,
    document_id: str,
) -> None:
    index = QdrantDocumentIndex(
        FakeEmbeddingProvider([]),
        replace(get_settings(), embedding_dimension=3),
        client=QdrantClient(location=":memory:"),
        create_payload_indexes=False,
    )
    try:
        with pytest.raises(ValueError, match="identifiers are required"):
            index.delete_document(
                organization_id=organization_id,
                document_id=document_id,
            )
    finally:
        index.close()


def test_hybrid_retrieval_fuses_results_with_organization_and_document_filters() -> None:
    class SequencedEmbeddingProvider(FakeEmbeddingProvider):
        def __init__(self) -> None:
            super().__init__([])
            self.responses = [
                [[1.0, 0.0, 0.0]],
                [[0.0, 1.0, 0.0]],
                [[1.0, 0.0, 0.0]],
                [[0.0, 1.0, 0.0]],
            ]

        def embed_texts(self, texts: list[str]) -> list[list[float]]:
            self.received_texts.extend(texts)
            return self.responses.pop(0)

    settings = replace(
        get_settings(),
        embedding_dimension=3,
        qdrant_collection="phase10_hybrid_test_collection",
    )
    client = QdrantClient(location=":memory:")
    embedding_provider = SequencedEmbeddingProvider()
    index = QdrantDocumentIndex(embedding_provider, settings, client=client)
    try:
        index.index_document(
            organization_id="org-a",
            document_id="doc-a",
            chunks=[{
                "chunk_index": 0,
                "page_number": 1,
                "text": "secure policy secure access",
            }],
        )
        index.index_document(
            organization_id="org-a",
            document_id="doc-b",
            chunks=[{
                "chunk_index": 0,
                "page_number": 2,
                "text": "secure policy access",
            }],
        )
        index.index_document(
            organization_id="org-b",
            document_id="doc-a",
            chunks=[{
                "chunk_index": 0,
                "page_number": 3,
                "text": "secure policy secure access from another organization",
            }],
        )

        results = index.retrieve_hybrid(
            organization_id="org-a",
            authorized_document_ids=["doc-a", "doc-b"],
            query="  secure   access ",
            top_k=5,
        )

        assert len(results) == 2
        assert {result["document_id"] for result in results} == {"doc-a", "doc-b"}
        assert all("another organization" not in result["text"] for result in results)
        assert all(result["page_number"] in (1, 2) for result in results)
        assert results[0]["score"] >= results[1]["score"]
        assert embedding_provider.received_texts[-1] == "secure access"
    finally:
        index.close()


def test_hybrid_retrieval_returns_no_results_without_authorized_documents() -> None:
    embedding_provider = FakeEmbeddingProvider([])
    index = QdrantDocumentIndex(
        embedding_provider,
        replace(get_settings(), embedding_dimension=3),
        client=QdrantClient(location=":memory:"),
        create_payload_indexes=False,
    )
    try:
        assert index.retrieve_hybrid(
            organization_id="org-a",
            authorized_document_ids=[],
            query="sensitive query",
        ) == []
        assert embedding_provider.received_texts == []
    finally:
        index.close()
