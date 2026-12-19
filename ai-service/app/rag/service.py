from app.generation.provider import (
    GenerationProviderError,
    OpenAICompatibleChatProvider,
)
from app.security.prompt_injection import detect_prompt_injection
from app.vectorstore.qdrant import QdrantDocumentIndex
from app.verification.evidence import verify_answer


class RagChatService:
    def __init__(
        self,
        document_index: QdrantDocumentIndex,
        chat_provider: OpenAICompatibleChatProvider,
    ) -> None:
        self._document_index = document_index
        self._chat_provider = chat_provider

    def ask(
        self,
        *,
        organization_id: str,
        authorized_document_ids: list[str],
        question: str,
        top_k: int = 8,
    ) -> dict[str, object]:
        passages = self._document_index.retrieve_hybrid(
            organization_id=organization_id,
            authorized_document_ids=authorized_document_ids,
            query=question,
            top_k=top_k,
        )
        passage_findings = [
            set(detect_prompt_injection(str(passage["text"])))
            for passage in passages
        ]
        combined_findings = set(detect_prompt_injection(
            "\n".join(str(passage["text"]) for passage in passages),
        ))
        individual_findings = set().union(*passage_findings) if passage_findings else set()
        if combined_findings - individual_findings:
            suspicious_passage_count = len(passages)
            safe_passages = []
        else:
            safe_passages = [
                passage
                for passage, findings in zip(passages, passage_findings, strict=True)
                if not findings
            ]
            suspicious_passage_count = len(passages) - len(safe_passages)

        if safe_passages and detect_prompt_injection(
            "\n".join(str(passage["text"]) for passage in safe_passages),
        ):
            suspicious_passage_count = len(passages)
            safe_passages = []

        if not safe_passages:
            answer = (
                "Retrieved passages contained instruction-like text and were excluded. "
                "I couldn't safely answer from the remaining evidence."
                if suspicious_passage_count
                else (
                    "The authorized documents do not provide enough information "
                    "to answer this question."
                )
            )
            return {
                "answer": answer,
                "evidence": [],
                "evidence_status": "no_evidence",
                "claims": [],
                "unsupported_claim_count": 0,
                "verification_method": "not_run_no_evidence",
                "security": {
                    "suspicious_passages_removed": suspicious_passage_count,
                },
            }

        evidence = [
            {
                "evidence_id": f"E{index}",
                "document_id": passage["document_id"],
                "page_number": passage["page_number"],
                "chunk_index": passage["chunk_index"],
                "text": passage["text"],
            }
            for index, passage in enumerate(safe_passages, start=1)
        ]
        answer = self._chat_provider.generate_answer(question, evidence)
        result = verify_answer(answer, evidence, authorized_document_ids)
        result["security"] = {
            "suspicious_passages_removed": suspicious_passage_count,
        }
        return result
