from dataclasses import replace

import httpx
import pytest

from app.core.config import get_settings
from app.embeddings.provider import (
    EmbeddingProviderError,
    OpenAICompatibleEmbeddingProvider,
)


def build_provider(handler, *, dimension: int = 3, api_key: str = "test-key"):
    settings = replace(
        get_settings(),
        embedding_api_url="https://embedding.example/v1/embeddings",
        embedding_model="test-embedding-model",
        embedding_dimension=dimension,
        embedding_api_key=api_key,
    )
    return OpenAICompatibleEmbeddingProvider(
        settings,
        transport=httpx.MockTransport(handler),
    )


def test_embedding_provider_sends_configured_model_and_orders_vectors() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/embeddings"
        assert request.headers["authorization"] == "Bearer test-key"
        assert request.read() == (
            b'{"model":"test-embedding-model","input":["first","second"]}'
        )
        return httpx.Response(
            200,
            json={
                "data": [
                    {"index": 1, "embedding": [0.0, 1.0, 0.0]},
                    {"index": 0, "embedding": [1.0, 0.0, 0.0]},
                ]
            },
        )

    provider = build_provider(handler)
    try:
        assert provider.embed_texts(["first", "second"]) == [
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
        ]
    finally:
        provider.close()


@pytest.mark.parametrize(
    "body",
    [
        {"data": [{"index": 0, "embedding": [1.0, 0.0]}]},
        {"data": [{"index": 1, "embedding": [1.0, 0.0, 0.0]}]},
        {"data": [{"index": 0, "embedding": ["bad", 0.0, 0.0]}]},
    ],
)
def test_embedding_provider_rejects_malformed_vectors(body) -> None:
    provider = build_provider(lambda _request: httpx.Response(200, json=body))
    try:
        with pytest.raises(EmbeddingProviderError):
            provider.embed_texts(["one"])
    finally:
        provider.close()


def test_embedding_provider_rejects_non_finite_vector_values() -> None:
    provider = build_provider(
        lambda _request: httpx.Response(
            200,
            content=b'{"data":[{"index":0,"embedding":[NaN,0.0,0.0]}]}',
        )
    )
    try:
        with pytest.raises(EmbeddingProviderError, match="non-finite"):
            provider.embed_texts(["one"])
    finally:
        provider.close()


def test_embedding_provider_reports_upstream_errors_without_response_body() -> None:
    provider = build_provider(
        lambda _request: httpx.Response(401, text="private provider details"),
    )
    try:
        with pytest.raises(EmbeddingProviderError, match="HTTP 401") as error:
            provider.embed_texts(["one"])
        assert "private provider details" not in str(error.value)
    finally:
        provider.close()


def test_embedding_provider_rejects_blank_input_before_network_call() -> None:
    provider = build_provider(
        lambda _request: pytest.fail("No network request is expected."),
    )
    try:
        with pytest.raises(ValueError, match="non-empty text"):
            provider.embed_texts(["   "])
    finally:
        provider.close()
