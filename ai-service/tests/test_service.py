import asyncio
from io import BytesIO

import httpx
from docx import Document as WordDocument
from reportlab.pdfgen import canvas
from starlette.requests import Request
from starlette.responses import Response

from app.core.middleware import InternalServiceAuthMiddleware
from app.api.routes import get_document_index, get_rag_chat_service
from app.ingestion.extraction import ExtractedPage, chunk_pages, chunk_text
from app.main import app

valid_key = "a" * 32


def request_api(
    method: str,
    path: str,
    headers: dict[str, str] | None = None,
    json_data: dict[str, object] | None = None,
) -> httpx.Response:
    async def send_request() -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            return await client.request(
                method,
                path,
                headers=headers,
                json=json_data,
            )

    return asyncio.run(send_request())


def test_health_endpoint_is_available_without_internal_credentials() -> None:
    response = request_api("GET", "/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "trustrag-ai-service",
    }


def test_internal_health_requires_a_service_key(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    unauthorized = request_api("GET", "/internal/v1/health")
    authorized = request_api(
        "GET",
        "/internal/v1/health",
        headers={"X-Internal-Service-Key": valid_key},
    )

    assert unauthorized.status_code == 401
    assert authorized.status_code == 200


def test_internal_service_rejects_an_incorrect_key(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    response = request_api(
        "GET",
        "/internal/v1/health",
        headers={"X-Internal-Service-Key": "b" * 32},
    )

    assert response.status_code == 401


def test_internal_api_is_unavailable_without_a_strong_key(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", "short")

    response = request_api(
        "GET",
        "/internal/v1/health",
        headers={"X-Internal-Service-Key": "short"},
    )

    assert response.status_code == 503


def test_unknown_route_returns_not_found() -> None:
    response = request_api("GET", "/missing")

    assert response.status_code == 404


def create_pdf(pages: list[str]) -> bytes:
    output = BytesIO()
    pdf = canvas.Canvas(output)
    for text in pages:
        pdf.drawString(72, 720, text)
        pdf.showPage()
    pdf.save()
    return output.getvalue()


def create_docx(paragraphs: list[str]) -> bytes:
    document = WordDocument()
    for text in paragraphs:
        document.add_paragraph(text)
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def request_extract(
    filename: str,
    content: bytes,
    key: str = valid_key,
) -> httpx.Response:
    async def send_request() -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
        ) as client:
            return await client.post(
                "/internal/v1/documents/extract",
                headers={"X-Internal-Service-Key": key},
                files={"file": (filename, content)},
            )

    return asyncio.run(send_request())


def test_extract_endpoint_returns_pdf_page_citations_and_chunks(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)
    pdf = create_pdf(["First page evidence", "Second page evidence"])

    response = request_extract("policy.pdf", pdf)

    assert response.status_code == 200
    result = response.json()
    assert result["page_count"] == 2
    assert result["text_unit_count"] == 2
    assert {chunk["page_number"] for chunk in result["chunks"]} == {1, 2}
    assert "First page evidence" in result["chunks"][0]["text"]
    assert result["chunks"][0]["chunk_index"] == 0


def test_extract_endpoint_reports_docx_pages_as_unknown(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)
    docx = create_docx(["First paragraph", "Second paragraph"])

    response = request_extract("handbook.docx", docx)

    assert response.status_code == 200
    result = response.json()
    assert result["page_count"] is None
    assert result["text_unit_count"] == 1
    assert result["chunks"][0]["page_number"] is None
    assert "First paragraph" in result["chunks"][0]["text"]
    assert "Second paragraph" in result["chunks"][0]["text"]


def test_extract_endpoint_rejects_mismatched_and_unsupported_files(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    mismatch = request_extract("renamed.pdf", create_docx(["not a PDF"]))
    unsupported = request_extract("notes.txt", b"plain text")
    invalid_pdf = request_extract("broken.pdf", b"%PDF- but malformed")

    assert mismatch.status_code == 422
    assert "PDF signature" in mismatch.json()["detail"]
    assert unsupported.status_code == 422
    assert invalid_pdf.status_code == 422


def test_extract_endpoint_rejects_empty_and_oversized_uploads(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    empty = request_extract("empty.pdf", b"")
    oversized = request_extract("large.pdf", b"x" * (20 * 1024 * 1024 + 1))

    assert empty.status_code == 422
    assert "empty" in empty.json()["detail"]
    assert oversized.status_code == 413


def test_document_extraction_requires_internal_authentication(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)
    response = request_extract(
        "policy.pdf",
        create_pdf(["Secret content"]),
        key="",
    )

    assert response.status_code == 401


def test_internal_authentication_rejects_request_before_reading_upload_body(
    monkeypatch,
) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)
    body_requested = False
    downstream_called = False

    async def receive() -> dict[str, object]:
        nonlocal body_requested
        body_requested = True
        return {"type": "http.request", "body": b"", "more_body": False}

    scope: dict[str, object] = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/internal/v1/documents/extract",
        "raw_path": b"/internal/v1/documents/extract",
        "query_string": b"",
        "root_path": "",
        "headers": [(b"content-type", b"multipart/form-data; boundary=test")],
        "client": ("127.0.0.1", 1),
        "server": ("127.0.0.1", 80),
    }
    middleware = InternalServiceAuthMiddleware(app)
    request = Request(scope, receive)

    async def call_next(_request: Request) -> Response:
        nonlocal downstream_called
        downstream_called = True
        return Response()

    response = asyncio.run(middleware.dispatch(request, call_next))

    assert response.status_code == 401
    assert body_requested is False
    assert downstream_called is False


def test_chunking_overlaps_text_and_keeps_source_pages_separate() -> None:
    text = "one two three four five six seven eight nine ten"
    chunks = chunk_text(text, chunk_size=15, overlap=5, page_number=4)
    page_chunks = chunk_pages(
        [
            ExtractedPage(page_number=1, text="alpha beta gamma"),
            ExtractedPage(page_number=2, text="delta epsilon zeta"),
        ],
        chunk_size=10,
        overlap=2,
    )

    assert len(chunks) > 1
    assert all(len(chunk.text) <= 15 for chunk in chunks)
    assert all(chunk.page_number == 4 for chunk in chunks)
    assert any(
        left.text[-5:] in right.text
        for left, right in zip(chunks, chunks[1:])
        if len(left.text) >= 5
    )
    assert {chunk.page_number for chunk in page_chunks} == {1, 2}
    assert [chunk.chunk_index for chunk in page_chunks] == list(range(len(page_chunks)))


def test_internal_index_endpoint_scopes_and_persists_source_metadata(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    class CapturingIndex:
        def __init__(self) -> None:
            self.received: dict[str, object] = {}

        def index_document(self, **kwargs) -> int:
            self.received = kwargs
            return len(kwargs["chunks"])

    fake_index = CapturingIndex()
    app.dependency_overrides[get_document_index] = lambda: fake_index
    try:
        response = request_api(
            "POST",
            "/internal/v1/documents/index",
            headers={"X-Internal-Service-Key": valid_key},
            json_data={
                "organization_id": "org-trusted",
                "document_id": "doc-trusted",
                "chunks": [
                    {"chunk_index": 0, "page_number": 3, "text": "source passage"},
                ],
            },
        )
    finally:
        app.dependency_overrides.pop(get_document_index, None)

    assert response.status_code == 200
    assert response.json()["indexed_chunks"] == 1
    assert fake_index.received["organization_id"] == "org-trusted"
    assert fake_index.received["document_id"] == "doc-trusted"
    assert fake_index.received["chunks"][0]["page_number"] == 3


def test_internal_index_endpoint_rejects_duplicate_chunk_indexes(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    response = request_api(
        "POST",
        "/internal/v1/documents/index",
        headers={"X-Internal-Service-Key": valid_key},
        json_data={
            "organization_id": "org-a",
            "document_id": "doc-a",
            "chunks": [
                {"chunk_index": 0, "page_number": 1, "text": "first passage"},
                {"chunk_index": 0, "page_number": 2, "text": "second passage"},
            ],
        },
    )

    assert response.status_code == 422


def test_internal_document_delete_requires_auth_and_forwards_scoped_identifiers(
    monkeypatch,
) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    class CapturingIndex:
        def __init__(self) -> None:
            self.received: dict[str, str] = {}

        def delete_document(self, **kwargs) -> None:
            self.received = kwargs

    fake_index = CapturingIndex()
    app.dependency_overrides[get_document_index] = lambda: fake_index
    try:
        unauthorized = request_api(
            "POST",
            "/internal/v1/documents/delete",
            json_data={"organization_id": "org-a", "document_id": "doc-a"},
        )
        authorized = request_api(
            "POST",
            "/internal/v1/documents/delete",
            headers={"X-Internal-Service-Key": valid_key},
            json_data={"organization_id": "org-a", "document_id": "doc-a"},
        )
    finally:
        app.dependency_overrides.pop(get_document_index, None)

    assert unauthorized.status_code == 401
    assert authorized.status_code == 200
    assert authorized.json() == {"document_id": "doc-a", "removed": True}
    assert fake_index.received == {
        "organization_id": "org-a",
        "document_id": "doc-a",
    }


def test_internal_document_delete_rejects_blank_identifiers(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    response = request_api(
        "POST",
        "/internal/v1/documents/delete",
        headers={"X-Internal-Service-Key": valid_key},
        json_data={"organization_id": "org-a", "document_id": " "},
    )

    assert response.status_code == 422


def test_internal_hybrid_search_requires_auth_and_forwards_authorized_scope(
    monkeypatch,
) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    class CapturingIndex:
        def __init__(self) -> None:
            self.received: dict[str, object] = {}

        def retrieve_hybrid(self, **kwargs) -> list[dict[str, object]]:
            self.received = kwargs
            return [{
                "document_id": "doc-a",
                "chunk_index": 0,
                "page_number": 2,
                "text": "authorized evidence",
                "score": 0.03,
            }]

    fake_index = CapturingIndex()
    app.dependency_overrides[get_document_index] = lambda: fake_index
    try:
        unauthorized = request_api(
            "POST",
            "/internal/v1/retrieval/search",
            json_data={
                "organization_id": "org-a",
                "authorized_document_ids": ["doc-a"],
                "query": "policy",
            },
        )
        authorized = request_api(
            "POST",
            "/internal/v1/retrieval/search",
            headers={"X-Internal-Service-Key": valid_key},
            json_data={
                "organization_id": "org-a",
                "authorized_document_ids": ["doc-a"],
                "query": "  policy   access ",
                "top_k": 5,
            },
        )
    finally:
        app.dependency_overrides.pop(get_document_index, None)

    assert unauthorized.status_code == 401
    assert authorized.status_code == 200
    assert authorized.json()["result_count"] == 1
    assert fake_index.received == {
        "organization_id": "org-a",
        "authorized_document_ids": ["doc-a"],
        "query": "policy access",
        "top_k": 5,
    }


def test_internal_hybrid_search_rejects_blank_authorized_document_ids(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    response = request_api(
        "POST",
        "/internal/v1/retrieval/search",
        headers={"X-Internal-Service-Key": valid_key},
        json_data={
            "organization_id": "org-a",
            "authorized_document_ids": [" "],
            "query": "policy",
        },
    )

    assert response.status_code == 422


def test_internal_chat_endpoint_requires_auth_and_forwards_scoped_question(
    monkeypatch,
) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    class CapturingChatService:
        def __init__(self) -> None:
            self.received: dict[str, object] = {}

        def ask(self, **kwargs) -> dict[str, object]:
            self.received = kwargs
            return {
                "answer": "20 days [E1].",
                "evidence": [{
                    "evidence_id": "E1",
                    "document_id": "doc-a",
                    "page_number": 2,
                    "chunk_index": 0,
                    "text": "20 days of leave",
                }],
                "evidence_status": "supported",
            }

    fake_service = CapturingChatService()
    app.dependency_overrides[get_rag_chat_service] = lambda: fake_service
    try:
        unauthorized = request_api(
            "POST",
            "/internal/v1/chat/ask",
            json_data={
                "organization_id": "org-a",
                "authorized_document_ids": ["doc-a"],
                "question": "How many days?",
            },
        )
        authorized = request_api(
            "POST",
            "/internal/v1/chat/ask",
            headers={"X-Internal-Service-Key": valid_key},
            json_data={
                "organization_id": "org-a",
                "authorized_document_ids": ["doc-a"],
                "question": "  How many   days? ",
            },
        )
    finally:
        app.dependency_overrides.pop(get_rag_chat_service, None)

    assert unauthorized.status_code == 401
    assert authorized.status_code == 200
    assert authorized.json()["evidence_status"] == "supported"
    assert fake_service.received == {
        "organization_id": "org-a",
        "authorized_document_ids": ["doc-a"],
        "question": "How many days?",
        "top_k": 8,
    }


def test_internal_chat_endpoint_rejects_blank_questions(monkeypatch) -> None:
    monkeypatch.setenv("AI_SERVICE_API_KEY", valid_key)

    response = request_api(
        "POST",
        "/internal/v1/chat/ask",
        headers={"X-Internal-Service-Key": valid_key},
        json_data={
            "organization_id": "org-a",
            "authorized_document_ids": ["doc-a"],
            "question": "   ",
        },
    )

    assert response.status_code == 422
