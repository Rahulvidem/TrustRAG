import re

MINIMUM_LEXICAL_SUPPORT = 0.8
UNSUPPORTED_ANSWER = "I couldn't verify a supported answer from the retrieved evidence."
CONTRADICTORY_ANSWER = (
    "I found conflicting retrieved evidence and can't provide a reliable answer."
)

_citation_pattern = re.compile(r"\[(E\d+)\]")
_citation_like_pattern = re.compile(r"\[E[^\]]*\]", re.IGNORECASE)
_page_reference_pattern = re.compile(
    r"\bpages?\s+\d+(?:\s*(?:,|and|to|-)\s*\d+)*",
    re.IGNORECASE,
)
_negation_pattern = re.compile(
    r"\b(?:no|not|never|none|neither|cannot|can't|won't|don't|doesn't|"
    r"isn't|aren't|wasn't|weren't|without)\b",
    re.IGNORECASE,
)
_number_pattern = re.compile(r"(?<!\w)\d+(?:[.,]\d+)?")
_unit_pattern = re.compile(
    r"(?<!\w)(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|"
    r"percent(?:age)?|dollars?|euros?|pounds?|USD|EUR|GBP)(?!\w)|[$€£%]",
    re.IGNORECASE,
)
_token_pattern = re.compile(r"[^\W_]+(?:['’][^\W_]+)?", re.UNICODE)
_sentence_pattern = re.compile(r"(?<=[.!?])\s+|\n+")
_list_prefix_pattern = re.compile(r"^\s*(?:[-*•]\s+|\d+[.)]\s+)")

_stop_words = {
    "a", "about", "above", "after", "again", "all", "also", "am", "an", "and",
    "any", "are", "as", "at", "be", "because", "been", "before", "being", "below",
    "between", "both", "but", "by", "can", "could", "did", "do", "does", "during",
    "each", "for", "from", "further", "had", "has", "have", "he", "her", "here",
    "hers", "him", "his", "how", "i", "if", "in", "into", "is", "it", "its",
    "itself", "just", "me", "more", "most", "my", "no", "nor", "not", "of", "off",
    "on", "once", "only", "or", "other", "our", "ours", "out", "over", "own",
    "same", "she", "should", "so", "some", "such", "than", "that", "the", "their",
    "theirs", "them", "then", "there", "these", "they", "this", "those", "through",
    "to", "too", "under", "until", "up", "very", "was", "we", "were", "what",
    "when", "where", "which", "while", "who", "whom", "why", "will", "with", "would",
    "you", "your", "yours", "according", "document", "documents", "evidence",
    "indicates", "passage", "passages", "says", "shows", "source", "sources",
    "states",
}
_negation_words = {
    "no", "not", "never", "none", "neither", "cannot", "can't", "won't",
    "don't", "doesn't", "isn't", "aren't", "wasn't", "weren't", "without",
}
_conflict_filler_words = {"amount", "limit", "one", "threshold"}
_unit_aliases = {
    "day": "day",
    "days": "day",
    "week": "week",
    "weeks": "week",
    "month": "month",
    "months": "month",
    "year": "year",
    "years": "year",
    "hour": "hour",
    "hours": "hour",
    "minute": "minute",
    "minutes": "minute",
    "second": "second",
    "seconds": "second",
    "percent": "percent",
    "percentage": "percent",
    "%": "percent",
    "$": "usd",
    "dollar": "usd",
    "dollars": "usd",
    "usd": "usd",
    "€": "eur",
    "euro": "eur",
    "euros": "eur",
    "eur": "eur",
    "£": "gbp",
    "pound": "gbp",
    "pounds": "gbp",
    "gbp": "gbp",
}


def _sentence_claims(answer: str) -> list[str]:
    claims = []
    for segment in _sentence_pattern.split(answer):
        claim = _list_prefix_pattern.sub("", segment).strip()
        if claim:
            claims.append(claim)
    return claims


def _evidence_sentences(text: str) -> list[str]:
    sentences = []
    for paragraph in re.split(r"\n\s*\n+", text):
        lines = []
        for line in paragraph.splitlines():
            normalized_line = line.strip()
            if not normalized_line:
                continue
            if lines and _list_prefix_pattern.match(normalized_line):
                sentences.extend(_sentence_claims(" ".join(lines)))
                lines = []
            lines.append(normalized_line)
        if lines:
            sentences.extend(_sentence_claims(" ".join(lines)))
    return sentences


def _content_tokens(text: str) -> set[str]:
    return {
        token.casefold()
        for token in _token_pattern.findall(text)
        if token.casefold() not in _stop_words
    }


def _topic_tokens(text: str) -> set[str]:
    return {
        token
        for token in _content_tokens(text)
        if (
            not token.isnumeric()
            and token not in _negation_words
            and token not in _conflict_filler_words
        )
    }


def _factual_numbers(text: str) -> set[str]:
    return set(_number_pattern.findall(_page_reference_pattern.sub("", text)))


def _factual_units(text: str) -> set[str]:
    return {
        _unit_aliases[unit.casefold()]
        for unit in _unit_pattern.findall(_page_reference_pattern.sub("", text))
        if unit.casefold() in _unit_aliases
    }


def _valid_evidence(
    evidence: list[dict[str, object]],
    authorized_document_ids: set[str],
) -> tuple[dict[str, dict[str, object]], int]:
    evidence_by_id: dict[str, dict[str, object]] = {}
    invalid_count = 0
    for item in evidence:
        if not isinstance(item, dict):
            invalid_count += 1
            continue
        evidence_id = item.get("evidence_id")
        document_id = item.get("document_id")
        page_number = item.get("page_number")
        chunk_index = item.get("chunk_index")
        text = item.get("text")
        valid = (
            isinstance(evidence_id, str)
            and re.fullmatch(r"E[1-9]\d*", evidence_id) is not None
            and evidence_id not in evidence_by_id
            and isinstance(document_id, str)
            and document_id in authorized_document_ids
            and (
                page_number is None
                or (
                    isinstance(page_number, int)
                    and not isinstance(page_number, bool)
                    and page_number >= 1
                )
            )
            and isinstance(chunk_index, int)
            and not isinstance(chunk_index, bool)
            and chunk_index >= 0
            and isinstance(text, str)
            and bool(text.strip())
            and len(text) <= 12_000
        )
        if not valid:
            invalid_count += 1
            continue
        evidence_by_id[evidence_id] = item
    return evidence_by_id, invalid_count


def _claim_is_supported(
    claim: str,
    cited_evidence: list[dict[str, object]],
) -> tuple[bool, float, list[str]]:
    citations = _citation_pattern.findall(claim)
    citation_like = _citation_like_pattern.findall(claim)
    issues: list[str] = []
    if not citations:
        issues.append("missing_citation")
    if len(citations) != len(citation_like):
        issues.append("malformed_citation")

    answer_without_references = _citation_like_pattern.sub("", claim)
    answer_without_page_refs = _page_reference_pattern.sub(
        "",
        answer_without_references,
    )
    claim_tokens = _content_tokens(answer_without_page_refs)
    claim_numbers = _factual_numbers(claim)
    claim_units = _factual_units(claim)
    support_by_passage = []
    number_supported = False
    unit_supported = not claim_units
    polarity_supported = False
    for evidence in cited_evidence:
        evidence_text = str(evidence["text"])
        for evidence_sentence in _evidence_sentences(evidence_text):
            evidence_tokens = _content_tokens(evidence_sentence)
            passage_support = (
                len(claim_tokens & evidence_tokens) / len(claim_tokens)
                if claim_tokens else 0.0
            )
            support_by_passage.append(passage_support)
            numbers_match = claim_numbers.issubset(
                _factual_numbers(evidence_sentence),
            )
            units_match = claim_units.issubset(_factual_units(evidence_sentence))
            if passage_support >= MINIMUM_LEXICAL_SUPPORT and numbers_match and units_match:
                number_supported = True
                unit_supported = True
                polarity_supported = (
                    bool(_negation_pattern.search(claim))
                    == bool(_negation_pattern.search(evidence_sentence))
                )
                if polarity_supported:
                    break
        if polarity_supported:
            break
    support = max(support_by_passage, default=0.0)
    if not claim_tokens or support < MINIMUM_LEXICAL_SUPPORT:
        issues.append("low_lexical_support")
    if claim_numbers and not number_supported:
        issues.append("unsupported_number")
    if claim_units and not unit_supported:
        issues.append("unsupported_unit")
    if number_supported and not polarity_supported:
        issues.append("negation_mismatch")

    page_references = [
        int(number)
        for match in _page_reference_pattern.findall(claim)
        for number in re.findall(r"\d+", match)
    ]
    cited_pages = {
        item["page_number"]
        for item in cited_evidence
        if isinstance(item.get("page_number"), int)
    }
    if any(page not in cited_pages for page in page_references):
        issues.append("invalid_page_reference")

    supported = (
        bool(cited_evidence)
        and support >= MINIMUM_LEXICAL_SUPPORT
        and number_supported
        and unit_supported
        and polarity_supported
        and not any(issue in issues for issue in (
            "missing_citation",
            "malformed_citation",
            "invalid_page_reference",
        ))
    )
    return supported, support, issues


def _find_conflicting_evidence(
    claim: str,
    evidence_by_id: dict[str, dict[str, object]],
) -> list[str]:
    claim_without_references = _citation_like_pattern.sub("", claim)
    claim_topics = _topic_tokens(
        _page_reference_pattern.sub("", claim_without_references),
    )
    if not claim_topics:
        return []

    claim_numbers = _factual_numbers(claim)
    claim_units = _factual_units(claim)
    claim_is_negated = bool(_negation_pattern.search(claim))
    conflicts = []
    for evidence_id, evidence in evidence_by_id.items():
        evidence_text = str(evidence["text"])
        for evidence_sentence in _evidence_sentences(evidence_text):
            evidence_topics = _topic_tokens(evidence_sentence)
            topic_overlap = len(claim_topics & evidence_topics) / len(claim_topics)
            if topic_overlap < MINIMUM_LEXICAL_SUPPORT:
                continue

            evidence_numbers = _factual_numbers(evidence_sentence)
            evidence_units = _factual_units(evidence_sentence)
            numeric_conflict = (
                bool(claim_numbers)
                and bool(evidence_numbers)
                and not claim_numbers.issubset(evidence_numbers)
            )
            unit_conflict = (
                bool(claim_units)
                and bool(evidence_units)
                and not claim_units.issubset(evidence_units)
            )
            polarity_conflict = claim_is_negated != bool(
                _negation_pattern.search(evidence_sentence)
            )
            if numeric_conflict or unit_conflict or polarity_conflict:
                conflicts.append(evidence_id)
                break
    return conflicts


def verify_answer(
    answer: str,
    evidence: list[dict[str, object]],
    authorized_document_ids: list[str],
) -> dict[str, object]:
    authorized_ids = set(authorized_document_ids)
    evidence_by_id, invalid_evidence_count = _valid_evidence(evidence, authorized_ids)
    if not evidence_by_id:
        return {
            "answer": UNSUPPORTED_ANSWER,
            "evidence": [],
            "evidence_status": "unsupported",
            "claims": [],
            "unsupported_claim_count": 1,
        }

    claims = []
    referenced_ids: set[str] = set()
    conflicting_ids: set[str] = set()
    for claim in _sentence_claims(answer):
        citation_like = _citation_like_pattern.findall(claim)
        citation_ids = _citation_pattern.findall(claim)
        cited_evidence = [
            evidence_by_id[evidence_id]
            for evidence_id in citation_ids
            if evidence_id in evidence_by_id
        ]
        referenced_ids.update(
            evidence_id for evidence_id in citation_ids if evidence_id in evidence_by_id
        )
        supported, support_ratio, issues = _claim_is_supported(claim, cited_evidence)
        claim_conflicts = _find_conflicting_evidence(claim, evidence_by_id)
        conflicting_ids.update(claim_conflicts)
        if claim_conflicts:
            supported = False
            issues.append("conflicting_evidence")
        if len(citation_ids) != len(citation_like):
            supported = False
            if "malformed_citation" not in issues:
                issues.append("malformed_citation")
        if any(evidence_id not in evidence_by_id for evidence_id in citation_ids):
            supported = False
            issues.append("unknown_citation")
        status = (
            "contradictory" if claim_conflicts
            else "supported" if supported
            else "unsupported"
        )
        claims.append({
            "text": claim,
            "evidence_ids": citation_ids,
            "conflicting_evidence_ids": claim_conflicts,
            "status": status,
            "lexical_support": round(support_ratio, 3),
            "issues": issues,
        })

    contradictory_claim_count = sum(
        claim["status"] == "contradictory" for claim in claims
    )
    unsupported_claim_count = sum(
        claim["status"] == "unsupported" for claim in claims
    )
    if not claims:
        unsupported_claim_count = 1
    is_supported = (
        bool(claims)
        and unsupported_claim_count == 0
        and contradictory_claim_count == 0
        and invalid_evidence_count == 0
    )
    status = (
        "contradictory" if contradictory_claim_count
        else "supported" if is_supported
        else "unsupported"
    )
    verified_answer = (
        answer if status == "supported"
        else CONTRADICTORY_ANSWER if status == "contradictory"
        else UNSUPPORTED_ANSWER
    )
    evidence_to_return = referenced_ids | conflicting_ids
    cited_evidence = [
        item for evidence_id, item in evidence_by_id.items()
        if evidence_id in evidence_to_return
    ]
    return {
        "answer": verified_answer,
        "evidence": cited_evidence,
        "evidence_status": status,
        "claims": claims,
        "unsupported_claim_count": unsupported_claim_count + invalid_evidence_count,
        "contradictory_claim_count": contradictory_claim_count,
        "verification_method": "rule_based_lexical_overlap",
    }
