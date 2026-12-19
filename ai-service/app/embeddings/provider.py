import math
from typing import Any

import httpx

from app.core.config import ServiceSettings, get_settings


class EmbeddingProviderError(RuntimeError):
    """Raised when a configured embedding provider cannot return valid vectors."""


class OpenAICompatibleEmbeddingProvider:
    def __init__(
        self,
        settings: ServiceSettings | None = None,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._client = httpx.Client(
            timeout=httpx.Timeout(30.0, connect=5.0),
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts or any(not text.strip() for text in texts):
            raise ValueError("Embedding input must contain non-empty text.")
        if not self._settings.embedding_api_url or not self._settings.embedding_model:
            raise EmbeddingProviderError("Embedding provider configuration is incomplete.")

        headers = {"Accept": "application/json"}
        if self._settings.embedding_api_key:
            headers["Authorization"] = f"Bearer {self._settings.embedding_api_key}"

        try:
            response = self._client.post(
                self._settings.embedding_api_url,
                headers=headers,
                json={
                    "model": self._settings.embedding_model,
                    "input": texts,
                },
            )
        except httpx.HTTPError as error:
            raise EmbeddingProviderError(
                "The configured embedding provider could not be reached."
            ) from error

        if response.is_error:
            raise EmbeddingProviderError(
                f"The embedding provider returned HTTP {response.status_code}."
            )

        try:
            body: Any = response.json()
            items = body["data"]
            if not isinstance(items, list) or len(items) != len(texts):
                raise ValueError("Embedding response count did not match the input.")
            indexes = [item["index"] for item in items]
            if (
                any(not isinstance(index, int) for index in indexes)
                or set(indexes) != set(range(len(texts)))
            ):
                raise ValueError("Embedding response indexes were invalid.")
            ordered_items = sorted(items, key=lambda item: item["index"])
            vectors = [item["embedding"] for item in ordered_items]
        except (KeyError, TypeError, ValueError) as error:
            raise EmbeddingProviderError(
                "The embedding provider returned an invalid response."
            ) from error

        expected_dimension = self._settings.embedding_dimension
        validated_vectors: list[list[float]] = []
        for vector in vectors:
            if not isinstance(vector, list) or len(vector) != expected_dimension:
                raise EmbeddingProviderError(
                    "Embedding dimensions do not match EMBEDDING_DIMENSION."
                )
            try:
                values = [float(value) for value in vector]
            except (TypeError, ValueError) as error:
                raise EmbeddingProviderError(
                    "The embedding provider returned non-numeric vector values."
                ) from error
            if not all(math.isfinite(value) for value in values):
                raise EmbeddingProviderError(
                    "The embedding provider returned non-finite vector values."
                )
            validated_vectors.append(values)

        return validated_vectors
