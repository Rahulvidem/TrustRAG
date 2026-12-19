import json

import httpx
import pytest

from app.evaluation.metrics import (
    EvaluationCase,
    EvaluationError,
    evaluate_retrieval,
)
from app.evaluation.run import load_dataset, retrieve_case


def _case(
    case_id: str,
    relevant_chunks: set[tuple[str, int]],
) -> EvaluationCase:
    return EvaluationCase(
        case_id=case_id,
        organization_id="org-a",
        authorized_document_ids=("doc-a", "doc-b", "doc-c"),
        question=f"Question for {case_id}",
        relevant_chunks=frozenset(relevant_chunks),
    )


def test_evaluate_retrieval_computes_recall_precision_and_reciprocal_rank() -> None:
    cases = [
        _case("case-a", {("doc-a", 1), ("doc-a", 2)}),
        _case("case-b", {("doc-c", 4)}),
    ]
    retrieved = {
        "case-a": [
            {"document_id": "doc-a", "chunk_index": 1},
            {"document_id": "doc-b", "chunk_index": 1},
            {"document_id": "doc-a", "chunk_index": 2},
        ],
        "case-b": [
            {"document_id": "doc-b", "chunk_index": 5},
            {"document_id": "doc-c", "chunk_index": 4},
        ],
    }

    metrics = evaluate_retrieval(
        cases,
        lambda case, _top_k: retrieved[case.case_id],
        top_k=3,
    )

    assert metrics["case_count"] == 2
    assert metrics["mean_recall_at_k"] == 1
    assert metrics["mean_precision_at_k"] == pytest.approx(0.5)
    assert metrics["mean_reciprocal_rank_at_k"] == pytest.approx(0.75)
    assert metrics["unauthorized_result_count"] == 0


def test_evaluate_retrieval_flags_results_outside_the_authorized_allowlist() -> None:
    metrics = evaluate_retrieval(
        [_case("case-a", {("doc-a", 1)})],
        lambda _case, _top_k: [
            {"document_id": "other-org-doc", "chunk_index": 9},
        ],
        top_k=1,
    )

    assert metrics["unauthorized_result_count"] == 1
    assert metrics["mean_recall_at_k"] == 0


def test_evaluate_retrieval_rejects_empty_or_out_of_scope_labels() -> None:
    with pytest.raises(EvaluationError, match="at least one authorized relevant chunk"):
        evaluate_retrieval(
            [_case("case-a", set())],
            lambda _case, _top_k: [],
        )

    with pytest.raises(EvaluationError, match="at least one authorized relevant chunk"):
        evaluate_retrieval(
            [_case("case-b", {("other-doc", 0)})],
            lambda _case, _top_k: [],
        )


def test_load_dataset_validates_case_ids_and_authorized_relevance(tmp_path) -> None:
    dataset_path = tmp_path / "benchmark.jsonl"
    dataset_path.write_text(
        json.dumps({
            "case_id": "case-a",
            "organization_id": "org-a",
            "authorized_document_ids": ["doc-a"],
            "question": " What is the policy? ",
            "relevant_chunks": [{"document_id": "doc-a", "chunk_index": 0}],
        }) + "\n",
        encoding="utf-8",
    )

    cases = load_dataset(dataset_path)

    assert len(cases) == 1
    assert cases[0].question == "What is the policy?"
    assert cases[0].relevant_chunks == frozenset({("doc-a", 0)})

    dataset_path.write_text(
        json.dumps({
            "case_id": "case-b",
            "organization_id": "org-a",
            "authorized_document_ids": ["doc-a"],
            "question": "What is the policy?",
            "relevant_chunks": [{"document_id": "other-doc", "chunk_index": 0}],
        }) + "\n",
        encoding="utf-8",
    )
    with pytest.raises(EvaluationError, match="authorized documents"):
        load_dataset(dataset_path)


def test_retrieve_case_calls_authenticated_search_endpoint() -> None:
    case = _case("case-a", {("doc-a", 1)})
    captured_request = {}

    def handle_request(request: httpx.Request) -> httpx.Response:
        captured_request["url"] = str(request.url)
        captured_request["headers"] = request.headers
        captured_request["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "results": [{"document_id": "doc-a", "chunk_index": 1}],
                "result_count": 1,
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handle_request)) as client:
        results = retrieve_case(
            client,
            "http://127.0.0.1:8000/",
            "local-test-key",
            case,
            5,
        )

    assert captured_request["url"] == (
        "http://127.0.0.1:8000/internal/v1/retrieval/search"
    )
    assert captured_request["headers"]["X-Internal-Service-Key"] == "local-test-key"
    assert captured_request["body"] == {
        "organization_id": "org-a",
        "authorized_document_ids": ["doc-a", "doc-b", "doc-c"],
        "query": "Question for case-a",
        "top_k": 5,
    }
    assert results == [{"document_id": "doc-a", "chunk_index": 1}]
