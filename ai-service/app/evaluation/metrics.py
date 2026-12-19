from collections.abc import Callable, Sequence
from dataclasses import dataclass


ChunkKey = tuple[str, int]


class EvaluationError(ValueError):
    """Raised when an evaluation dataset or retrieval response is invalid."""


@dataclass(frozen=True)
class EvaluationCase:
    case_id: str
    organization_id: str
    authorized_document_ids: tuple[str, ...]
    question: str
    relevant_chunks: frozenset[ChunkKey]


def evaluate_retrieval(
    cases: Sequence[EvaluationCase],
    search: Callable[[EvaluationCase, int], list[dict[str, object]]],
    *,
    top_k: int = 8,
) -> dict[str, object]:
    if not cases:
        raise EvaluationError("The evaluation dataset must contain at least one case.")
    if not isinstance(top_k, int) or isinstance(top_k, bool) or not 1 <= top_k <= 50:
        raise EvaluationError("top_k must be between 1 and 50.")

    case_results = []
    for case in cases:
        authorized_documents = set(case.authorized_document_ids)
        if (
            not case.relevant_chunks
            or any(
                document_id not in authorized_documents
                for document_id, _ in case.relevant_chunks
            )
        ):
            raise EvaluationError(
                f"Case {case.case_id!r} must label at least one authorized relevant chunk.",
            )
        results = search(case, top_k)
        if not isinstance(results, list):
            raise EvaluationError(
                f"Search response for case {case.case_id!r} must be a list.",
            )
        retrieved_chunks = []
        seen_chunks: set[ChunkKey] = set()
        unauthorized_result_count = 0

        for result in results:
            if not isinstance(result, dict):
                raise EvaluationError(
                    f"Search response for case {case.case_id!r} contains invalid chunk metadata.",
                )
            document_id = result.get("document_id")
            chunk_index = result.get("chunk_index")
            if (
                not isinstance(document_id, str)
                or not isinstance(chunk_index, int)
                or isinstance(chunk_index, bool)
                or chunk_index < 0
            ):
                raise EvaluationError(
                    f"Search response for case {case.case_id!r} contains invalid chunk metadata.",
                )
            chunk = (document_id, chunk_index)
            if chunk in seen_chunks:
                continue
            seen_chunks.add(chunk)
            retrieved_chunks.append(chunk)
            if document_id not in authorized_documents:
                unauthorized_result_count += 1

        ranked_chunks = retrieved_chunks[:top_k]
        relevant_retrieved = set(ranked_chunks) & case.relevant_chunks
        reciprocal_rank = next(
            (
                1 / rank
                for rank, chunk in enumerate(ranked_chunks, start=1)
                if chunk in case.relevant_chunks
            ),
            0.0,
        )
        case_results.append({
            "case_id": case.case_id,
            "relevant_count": len(case.relevant_chunks),
            "retrieved_count": len(ranked_chunks),
            "relevant_retrieved_count": len(relevant_retrieved),
            "recall_at_k": len(relevant_retrieved) / len(case.relevant_chunks),
            "precision_at_k": len(relevant_retrieved) / top_k,
            "reciprocal_rank_at_k": reciprocal_rank,
            "unauthorized_result_count": unauthorized_result_count,
        })

    case_count = len(case_results)
    return {
        "case_count": case_count,
        "top_k": top_k,
        "mean_recall_at_k": sum(
            float(result["recall_at_k"]) for result in case_results
        ) / case_count,
        "mean_precision_at_k": sum(
            float(result["precision_at_k"]) for result in case_results
        ) / case_count,
        "mean_reciprocal_rank_at_k": sum(
            float(result["reciprocal_rank_at_k"]) for result in case_results
        ) / case_count,
        "unauthorized_result_count": sum(
            int(result["unauthorized_result_count"]) for result in case_results
        ),
        "per_case": case_results,
    }
