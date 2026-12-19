from functools import lru_cache

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field, field_validator

from app.ingestion.extraction import (
    MAX_DOCUMENT_BYTES,
    DocumentExtractionError,
    chunk_pages,
    extract_document,
)
from app.core.config import get_settings
from app.embeddings.provider import (
    EmbeddingProviderError,
    OpenAICompatibleEmbeddingProvider,
)
from app.generation.provider import (
    GenerationProviderError,
    OpenAICompatibleChatProvider,
)
from app.rag.service import RagChatService
from app.vectorstore.qdrant import QdrantDocumentIndex, VectorStoreError

router = APIRouter()


class IndexChunk(BaseModel):
    chunk_index: int = Field(ge=0)
    page_number: int | None = Field(default=None, ge=1)
    text: str = Field(min_length=1, max_length=12_000)

    @field_validator("text")
    @classmethod
    def chunk_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Chunk text must not be blank.")
        return value


class IndexDocumentRequest(BaseModel):
    organization_id: str = Field(min_length=1, max_length=128)
    document_id: str = Field(min_length=1, max_length=128)
    chunks: list[IndexChunk] = Field(min_length=1, max_length=10_000)

    @field_validator("organization_id", "document_id")
    @classmethod
    def identifiers_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Organization and document identifiers must not be blank.")
        return value

    @field_validator("chunks")
    @classmethod
    def chunk_indexes_must_be_unique(cls, value: list[IndexChunk]) -> list[IndexChunk]:
        indexes = [chunk.chunk_index for chunk in value]
        if len(indexes) != len(set(indexes)):
            raise ValueError("Chunk indexes must be unique within a document.")
        return value


class DeleteDocumentRequest(BaseModel):
    organization_id: str = Field(min_length=1, max_length=128)
    document_id: str = Field(min_length=1, max_length=128)

    @field_validator("organization_id", "document_id")
    @classmethod
    def identifiers_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Organization and document identifiers must not be blank.")
        return value.strip()


class HybridSearchRequest(BaseModel):
    organization_id: str = Field(min_length=1, max_length=128)
    authorized_document_ids: list[str] = Field(max_length=1000)
    query: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=10, ge=1, le=50)

    @field_validator("organization_id")
    @classmethod
    def organization_id_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Organization identifier must not be blank.")
        return value.strip()

    @field_validator("authorized_document_ids")
    @classmethod
    def document_ids_must_not_be_blank(cls, value: list[str]) -> list[str]:
        if any(not document_id.strip() or len(document_id) > 128 for document_id in value):
            raise ValueError(
                "Authorized document identifiers must contain 1 to 128 characters."
            )
        return list(dict.fromkeys(document_id.strip() for document_id in value))

    @field_validator("query")
    @classmethod
    def query_must_not_be_blank(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("Search query must not be blank.")
        return normalized


class ChatAskRequest(BaseModel):
    organization_id: str = Field(min_length=1, max_length=128)
    authorized_document_ids: list[str] = Field(max_length=1000)
    question: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=8, ge=1, le=20)

    @field_validator("organization_id")
    @classmethod
    def chat_organization_id_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Organization identifier must not be blank.")
        return value.strip()

    @field_validator("authorized_document_ids")
    @classmethod
    def chat_document_ids_must_not_be_blank(cls, value: list[str]) -> list[str]:
        if any(not document_id.strip() or len(document_id) > 128 for document_id in value):
            raise ValueError(
                "Authorized document identifiers must contain 1 to 128 characters."
            )
        return list(dict.fromkeys(document_id.strip() for document_id in value))

    @field_validator("question")
    @classmethod
    def question_must_not_be_blank(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("Question must not be blank.")
        return normalized


@lru_cache(maxsize=1)
def get_document_index() -> QdrantDocumentIndex:
    settings = get_settings()
    if not settings.qdrant_url:
        raise VectorStoreError("QDRANT_URL is not configured.")
    embedding_provider = OpenAICompatibleEmbeddingProvider(settings)
    try:
        return QdrantDocumentIndex(embedding_provider, settings)
    except Exception:
        embedding_provider.close()
        raise


def close_document_index() -> None:
    if get_document_index.cache_info().currsize:
        get_document_index().close()
    get_document_index.cache_clear()


@lru_cache(maxsize=1)
def get_chat_provider() -> OpenAICompatibleChatProvider:
    return OpenAICompatibleChatProvider(get_settings())


def close_chat_provider() -> None:
    if get_chat_provider.cache_info().currsize:
        get_chat_provider().close()
    get_chat_provider.cache_clear()


def get_rag_chat_service(
    document_index: QdrantDocumentIndex = Depends(get_document_index),
    chat_provider: OpenAICompatibleChatProvider = Depends(get_chat_provider),
) -> RagChatService:
    return RagChatService(document_index, chat_provider)


@router.get("/health", tags=["health"])
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "trustrag-ai-service"}


@router.get(
    "/internal/v1/health",
    tags=["internal"],
)
def internal_health_check() -> dict[str, str]:
    return {"status": "ok", "service": "trustrag-ai-service"}


@router.post(
    "/internal/v1/documents/extract",
    tags=["internal"],
)
async def extract_uploaded_document(
    file: UploadFile = File(...),
) -> dict[str, object]:
    if not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An uploaded filename is required.",
        )

    data = await file.read(MAX_DOCUMENT_BYTES + 1)
    if len(data) > MAX_DOCUMENT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Documents must be 20 MB or smaller.",
        )

    safe_filename = file.filename.replace("\\", "/").rsplit("/", maxsplit=1)[-1]
    try:
        pages = extract_document(data, safe_filename)
        chunks = chunk_pages(pages)
    except DocumentExtractionError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error
    finally:
        await file.close()

    return {
        "filename": safe_filename,
        "page_count": max(
            (page.page_number for page in pages if page.page_number is not None),
            default=None,
        ),
        "text_unit_count": len(pages),
        "chunk_count": len(chunks),
        "chunks": [
            {
                "chunk_index": chunk.chunk_index,
                "page_number": chunk.page_number,
                "text": chunk.text,
            }
            for chunk in chunks
        ],
    }


@router.post(
    "/internal/v1/documents/index",
    tags=["internal"],
)
def index_document(
    request: IndexDocumentRequest,
    document_index: QdrantDocumentIndex = Depends(get_document_index),
) -> dict[str, object]:
    try:
        indexed_count = document_index.index_document(
            organization_id=request.organization_id,
            document_id=request.document_id,
            chunks=[chunk.model_dump() for chunk in request.chunks],
        )
    except EmbeddingProviderError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except VectorStoreError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error

    return {
        "document_id": request.document_id,
        "indexed_chunks": indexed_count,
        "collection": get_settings().qdrant_collection,
    }


@router.post(
    "/internal/v1/documents/delete",
    tags=["internal"],
)
def delete_document_vectors(
    request: DeleteDocumentRequest,
    document_index: QdrantDocumentIndex = Depends(get_document_index),
) -> dict[str, object]:
    try:
        document_index.delete_document(
            organization_id=request.organization_id,
            document_id=request.document_id,
        )
    except VectorStoreError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error

    return {"document_id": request.document_id, "removed": True}


@router.post(
    "/internal/v1/retrieval/search",
    tags=["internal"],
)
def search_authorized_documents(
    request: HybridSearchRequest,
    document_index: QdrantDocumentIndex = Depends(get_document_index),
) -> dict[str, object]:
    try:
        results = document_index.retrieve_hybrid(
            organization_id=request.organization_id,
            authorized_document_ids=request.authorized_document_ids,
            query=request.query,
            top_k=request.top_k,
        )
    except EmbeddingProviderError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except VectorStoreError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error

    return {
        "results": results,
        "result_count": len(results),
    }


@router.post(
    "/internal/v1/chat/ask",
    tags=["internal"],
)
def ask_authorized_documents(
    request: ChatAskRequest,
    chat_service: RagChatService = Depends(get_rag_chat_service),
) -> dict[str, object]:
    try:
        return chat_service.ask(
            organization_id=request.organization_id,
            authorized_document_ids=request.authorized_document_ids,
            question=request.question,
            top_k=request.top_k,
        )
    except EmbeddingProviderError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except GenerationProviderError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except VectorStoreError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error
