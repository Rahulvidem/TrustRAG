from dataclasses import dataclass
from pathlib import Path
import os

from dotenv import load_dotenv

SERVICE_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(SERVICE_ROOT / ".env")


@dataclass(frozen=True)
class ServiceSettings:
    environment: str
    host: str
    port: int
    internal_api_key: str
    embedding_api_url: str
    embedding_model: str
    embedding_dimension: int
    embedding_api_key: str
    qdrant_url: str
    qdrant_api_key: str
    qdrant_collection: str
    llm_api_url: str
    llm_model: str
    llm_api_key: str


def get_settings() -> ServiceSettings:
    port_value = os.getenv("AI_SERVICE_PORT", "8000")
    try:
        port = int(port_value)
    except ValueError as error:
        raise ValueError("AI_SERVICE_PORT must be an integer between 1 and 65535.") from error

    if not 1 <= port <= 65535:
        raise ValueError("AI_SERVICE_PORT must be an integer between 1 and 65535.")

    dimension_value = os.getenv("EMBEDDING_DIMENSION", "768")
    try:
        embedding_dimension = int(dimension_value)
    except ValueError as error:
        raise ValueError("EMBEDDING_DIMENSION must be a positive integer.") from error

    if embedding_dimension < 1:
        raise ValueError("EMBEDDING_DIMENSION must be a positive integer.")

    return ServiceSettings(
        environment=os.getenv("AI_SERVICE_ENV", "development").strip().lower(),
        host=os.getenv("AI_SERVICE_HOST", "127.0.0.1").strip(),
        port=port,
        internal_api_key=os.getenv("AI_SERVICE_API_KEY", ""),
        embedding_api_url=os.getenv(
            "EMBEDDING_API_URL",
            "http://127.0.0.1:11434/v1/embeddings",
        ).strip(),
        embedding_model=os.getenv("EMBEDDING_MODEL", "nomic-embed-text").strip(),
        embedding_dimension=embedding_dimension,
        embedding_api_key=os.getenv("EMBEDDING_API_KEY", ""),
        qdrant_url=os.getenv("QDRANT_URL", "http://127.0.0.1:6333").strip(),
        qdrant_api_key=os.getenv("QDRANT_API_KEY", ""),
        qdrant_collection=os.getenv(
            "QDRANT_COLLECTION",
            "trustrag_documents_v1",
        ).strip(),
        llm_api_url=os.getenv(
            "LLM_API_URL",
            "http://127.0.0.1:11434/v1/chat/completions",
        ).strip(),
        llm_model=os.getenv("LLM_MODEL", "llama3.1").strip(),
        llm_api_key=os.getenv("LLM_API_KEY", ""),
    )
