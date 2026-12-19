from app.verification.evidence import UNSUPPORTED_ANSWER, verify_answer


def build_evidence(
    *,
    evidence_id: str = "E1",
    document_id: str = "doc-a",
    page_number: int | None = 2,
    text: str = "The policy grants 20 paid leave days per employee.",
) -> dict[str, object]:
    return {
        "evidence_id": evidence_id,
        "document_id": document_id,
        "page_number": page_number,
        "chunk_index": 0,
        "text": text,
    }


def test_verification_accepts_supported_claim_and_valid_page_citation() -> None:
    evidence = build_evidence()

    result = verify_answer(
        "On page 2, the policy grants 20 paid leave days per employee [E1].",
        [evidence],
        ["doc-a"],
    )

    assert result["answer"] == (
        "On page 2, the policy grants 20 paid leave days per employee [E1]."
    )
    assert result["evidence_status"] == "supported"
    assert result["evidence"] == [evidence]
    assert result["unsupported_claim_count"] == 0


def test_verification_joins_pdf_line_wraps_within_evidence_sentences() -> None:
    evidence = build_evidence(
        text=(
            "The Pine workspace holds its weekly sync in Cedar Room\n"
            "Four on Tuesdays."
        ),
    )

    result = verify_answer(
        "The Pine workspace holds its weekly sync in Cedar Room Four on Tuesdays [E1].",
        [evidence],
        ["doc-a"],
    )

    assert result["evidence_status"] == "supported"
    assert result["claims"][0]["lexical_support"] == 1.0


def test_verification_keeps_list_items_as_separate_evidence_sentences() -> None:
    result = verify_answer(
        "The policy grants paid leave days and standard benefits [E1].",
        [
            build_evidence(
                text=(
                    "The policy grants 20 paid leave days.\n"
                    "- Employees receive standard benefits."
                ),
            ),
        ],
        ["doc-a"],
    )

    assert result["evidence_status"] == "unsupported"
    assert "low_lexical_support" in result["claims"][0]["issues"]


def test_verification_rejects_unknown_citation_and_abstains() -> None:
    result = verify_answer(
        "The policy grants 20 paid leave days [E99].",
        [build_evidence()],
        ["doc-a"],
    )

    assert result["answer"] == UNSUPPORTED_ANSWER
    assert result["evidence_status"] == "unsupported"
    assert result["evidence"] == []
    assert "low_lexical_support" in result["claims"][0]["issues"]
    assert "unknown_citation" in result["claims"][0]["issues"]


def test_verification_rejects_uncited_claims_and_unsupported_numbers() -> None:
    uncited = verify_answer(
        "The policy grants 20 paid leave days.",
        [build_evidence()],
        ["doc-a"],
    )
    unsupported_number = verify_answer(
        "The policy grants 99 paid leave days [E1].",
        [build_evidence(text="The policy grants paid leave days per employee.")],
        ["doc-a"],
    )

    assert uncited["evidence_status"] == "unsupported"
    assert "missing_citation" in uncited["claims"][0]["issues"]
    assert unsupported_number["evidence_status"] == "unsupported"
    assert "unsupported_number" in unsupported_number["claims"][0]["issues"]


def test_verification_rejects_answer_with_conflicting_negation() -> None:
    result = verify_answer(
        "The policy does not grant 20 paid leave days [E1].",
        [build_evidence()],
        ["doc-a"],
    )

    assert result["evidence_status"] == "contradictory"
    assert "negation_mismatch" in result["claims"][0]["issues"]


def test_verification_rejects_unsupported_predicates() -> None:
    result = verify_answer(
        "The policy prohibits unlimited leave [E1].",
        [build_evidence()],
        ["doc-a"],
    )

    assert result["evidence_status"] == "unsupported"
    assert "low_lexical_support" in result["claims"][0]["issues"]


def test_verification_detects_conflicting_numeric_units() -> None:
    result = verify_answer(
        "The policy grants 20 paid leave months [E1].",
        [build_evidence()],
        ["doc-a"],
    )

    assert result["evidence_status"] == "contradictory"
    assert "conflicting_evidence" in result["claims"][0]["issues"]


def test_verification_detects_conflicting_numbers_across_retrieved_sources() -> None:
    first = build_evidence()
    second = build_evidence(
        evidence_id="E2",
        document_id="doc-b",
        page_number=3,
        text="The policy grants 30 paid leave days per employee.",
    )

    result = verify_answer(
        "The policy grants 20 paid leave days per employee [E1].",
        [first, second],
        ["doc-a", "doc-b"],
    )

    assert result["answer"] == (
        "I found conflicting retrieved evidence and can't provide a reliable answer."
    )
    assert result["evidence_status"] == "contradictory"
    assert result["evidence"] == [first, second]
    assert result["claims"][0]["conflicting_evidence_ids"] == ["E2"]
    assert result["contradictory_claim_count"] == 1


def test_verification_detects_conflict_when_answer_paraphrases_a_threshold() -> None:
    first = build_evidence(
        text=(
            "Written manager pre-approval is required before a single business "
            "purchase greater than USD 750."
        ),
    )
    second = build_evidence(
        evidence_id="E2",
        document_id="doc-b",
        text=(
            "For this controlled regression test only, written manager "
            "pre-approval is required before a single business purchase "
            "greater than USD 900."
        ),
    )

    result = verify_answer(
        (
            "The written manager pre-approval threshold for one business "
            "purchase is USD 750 [E1]."
        ),
        [first, second],
        ["doc-a", "doc-b"],
    )

    assert result["evidence_status"] == "contradictory"
    assert result["claims"][0]["conflicting_evidence_ids"] == ["E2"]
    assert result["evidence"] == [first, second]


def test_verification_requires_one_passage_to_support_each_claim() -> None:
    first = build_evidence(text="The policy grants 20 days.")
    second = build_evidence(
        evidence_id="E2",
        text="Employees receive paid leave.",
    )
    result = verify_answer(
        "The policy grants 20 paid leave days per employee [E1] [E2].",
        [first, second],
        ["doc-a"],
    )

    assert result["evidence_status"] == "unsupported"
    assert "low_lexical_support" in result["claims"][0]["issues"]


def test_verification_withholds_answer_when_one_claim_is_unsupported() -> None:
    result = verify_answer(
        (
            "The policy grants 20 paid leave days [E1]. "
            "The policy also grants 50 bonus days [E1]."
        ),
        [build_evidence()],
        ["doc-a"],
    )

    assert result["answer"] == UNSUPPORTED_ANSWER
    assert result["evidence_status"] == "unsupported"
    assert [claim["status"] for claim in result["claims"]] == [
        "supported",
        "unsupported",
    ]
    assert result["unsupported_claim_count"] == 1


def test_verification_rejects_mismatched_page_and_unauthorized_document() -> None:
    wrong_page = verify_answer(
        "On page 5, the policy grants 20 paid leave days [E1].",
        [build_evidence()],
        ["doc-a"],
    )
    unauthorized = verify_answer(
        "The policy grants 20 paid leave days [E1].",
        [build_evidence(document_id="doc-other")],
        ["doc-a"],
    )

    assert wrong_page["evidence_status"] == "unsupported"
    assert "invalid_page_reference" in wrong_page["claims"][0]["issues"]
    assert unauthorized["evidence_status"] == "unsupported"
    assert unauthorized["evidence"] == []


def test_verification_returns_only_referenced_evidence() -> None:
    cited = build_evidence()
    uncited = build_evidence(
        evidence_id="E2",
        page_number=3,
        text="A different passage about company holidays.",
    )

    result = verify_answer(
        "The policy grants 20 paid leave days [E1].",
        [cited, uncited],
        ["doc-a"],
    )

    assert result["evidence_status"] == "supported"
    assert result["evidence"] == [cited]


def test_verification_rejects_empty_answers_and_malformed_evidence() -> None:
    empty_answer = verify_answer("", [build_evidence()], ["doc-a"])
    malformed_evidence = verify_answer(
        "The policy grants 20 paid leave days [E1].",
        [{"evidence_id": None}],
        ["doc-a"],
    )

    assert empty_answer["evidence_status"] == "unsupported"
    assert empty_answer["unsupported_claim_count"] == 1
    assert malformed_evidence["evidence_status"] == "unsupported"
    assert malformed_evidence["evidence"] == []
