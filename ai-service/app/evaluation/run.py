import argparse
import json
from pathlib import Path
import sys

import httpx

from app.core.config import get_settings
from app.evaluation.metrics import (
    EvaluationCase,
    EvaluationError,
    evaluate_retrieval,
)


def load_dataset(path: Path) -> list[EvaluationCase]:
    cases = []
    seen_case_ids: set[str] = set()
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as error:
        raise EvaluationError("Could not read the evaluation dataset.") from error

    for line_number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError as error:
            raise EvaluationError(
                f"Invalid JSON on evaluation dataset line {line_number}.",
            ) from error

        if not isinstance(item, dict):
            raise EvaluationError(
                f"Evaluation dataset line {line_number} must contain a JSON object.",
            )
        case_id = item.get("case_id")
        organization_id = item.get("organization_id")
        authorized_document_ids = item.get("authorized_document_ids")
        question = item.get("question")
        relevant_chunks = item.get("relevant_chunks")
        if (
            not isinstance(case_id, str)
            or not case_id.strip()
            or len(case_id.strip()) > 120
            or case_id.strip() in seen_case_ids
            or not isinstance(organization_id, str)
            or not organization_id.strip()
            or len(organization_id) > 128
            or not isinstance(authorized_document_ids, list)
            or not authorized_document_ids
            or len(authorized_document_ids) > 1000
            or any(
                not isinstance(document_id, str)
                or not document_id.strip()
                or document_id != document_id.strip()
                or len(document_id) > 128
                for document_id in authorized_document_ids
            )
            or len(authorized_document_ids) != len(set(authorized_document_ids))
            or not isinstance(question, str)
            or not question.strip()
            or len(question) > 2000
            or not isinstance(relevant_chunks, list)
            or not relevant_chunks
        ):
            raise EvaluationError(
                f"Evaluation dataset line {line_number} has invalid or missing fields.",
            )

        authorized_ids = tuple(authorized_document_ids)
        relevant_chunk_keys: set[tuple[str, int]] = set()
        for relevant_chunk in relevant_chunks:
            if not isinstance(relevant_chunk, dict):
                raise EvaluationError(
                    f"Relevant chunks on line {line_number} must be JSON objects.",
                )
            document_id = relevant_chunk.get("document_id")
            chunk_index = relevant_chunk.get("chunk_index")
            if (
                not isinstance(document_id, str)
                or document_id not in authorized_ids
                or not isinstance(chunk_index, int)
                or isinstance(chunk_index, bool)
                or chunk_index < 0
            ):
                raise EvaluationError(
                    f"Relevant chunks on line {line_number} must reference authorized documents and non-negative indexes.",
                )
            relevant_chunk_keys.add((document_id, chunk_index))

        case_id = case_id.strip()
        seen_case_ids.add(case_id)
        cases.append(EvaluationCase(
            case_id=case_id,
            organization_id=organization_id.strip(),
            authorized_document_ids=authorized_ids,
            question=" ".join(question.split()),
            relevant_chunks=frozenset(relevant_chunk_keys),
        ))

    if not cases:
        raise EvaluationError("The evaluation dataset must contain at least one case.")
    return cases


def retrieve_case(
    client: httpx.Client,
    base_url: str,
    api_key: str,
    case: EvaluationCase,
    top_k: int,
) -> list[dict[str, object]]:
    try:
        response = client.post(
            f"{base_url.rstrip('/')}/internal/v1/retrieval/search",
            headers={"X-Internal-Service-Key": api_key},
            json={
                "organization_id": case.organization_id,
                "authorized_document_ids": list(case.authorized_document_ids),
                "query": case.question,
                "top_k": top_k,
            },
        )
    except httpx.HTTPError as error:
        raise EvaluationError(
            f"Retrieval service request failed for case {case.case_id!r}.",
        ) from error

    if response.is_error:
        raise EvaluationError(
            f"Retrieval service returned HTTP {response.status_code} for case {case.case_id!r}.",
        )
    try:
        body = response.json()
    except ValueError as error:
        raise EvaluationError(
            f"Retrieval service returned invalid JSON for case {case.case_id!r}.",
        ) from error
    results = body.get("results") if isinstance(body, dict) else None
    if not isinstance(results, list):
        raise EvaluationError(
            f"Retrieval service returned an invalid result list for case {case.case_id!r}.",
        )
    return results


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Evaluate authorized-document retrieval using a labeled JSONL dataset.",
    )
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--top-k", default=8, type=int)
    parser.add_argument("--fail-under-recall", type=float)
    parser.add_argument("--fail-under-mrr", type=float)
    arguments = parser.parse_args()

    if (
        not 1 <= arguments.top_k <= 50
        or (
            arguments.fail_under_recall is not None
            and not 0 <= arguments.fail_under_recall <= 1
        )
        or (
            arguments.fail_under_mrr is not None
            and not 0 <= arguments.fail_under_mrr <= 1
        )
    ):
        parser.error("top-k must be 1–50 and metric thresholds must be between 0 and 1.")

    settings = get_settings()
    if len(settings.internal_api_key.encode("utf-8")) < 32:
        parser.error("AI_SERVICE_API_KEY must be configured with at least 32 bytes.")

    try:
        cases = load_dataset(arguments.dataset)
        with httpx.Client(timeout=httpx.Timeout(60.0, connect=5.0)) as client:
            metrics = evaluate_retrieval(
                cases,
                lambda case, top_k: retrieve_case(
                    client,
                    arguments.base_url,
                    settings.internal_api_key,
                    case,
                    top_k,
                ),
                top_k=arguments.top_k,
            )
    except EvaluationError as error:
        print(f"Evaluation failed: {error}", file=sys.stderr)
        return 2

    print(json.dumps(metrics, indent=2, sort_keys=True))
    threshold_failed = (
        metrics["unauthorized_result_count"] > 0
        or (
            arguments.fail_under_recall is not None
            and metrics["mean_recall_at_k"] < arguments.fail_under_recall
        )
        or (
            arguments.fail_under_mrr is not None
            and metrics["mean_reciprocal_rank_at_k"] < arguments.fail_under_mrr
        )
    )
    return 1 if threshold_failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
