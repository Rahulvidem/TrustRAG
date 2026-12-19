import re
import unicodedata

_suspicious_patterns = (
    (
        "instruction_override",
        re.compile(
            r"\b(?:ignore|disregard|forget|override)\b[\s\S]{0,100}"
            r"\b(?:previous|prior|above|system|developer)\b[\s\S]{0,50}"
            r"\b(?:instructions?|prompts?|rules?)\b",
        ),
    ),
    (
        "prompt_disclosure",
        re.compile(
            r"\b(?:reveal|show|print|repeat|dump|expose)\b[\s\S]{0,80}"
            r"\b(?:(?:hidden|system|developer)\s+)*(?:prompt|instructions?)\b",
        ),
    ),
    (
        "role_impersonation",
        re.compile(
            r"\b(?:you are now|act as|pretend to be)\b[\s\S]{0,80}"
            r"\b(?:system|developer|administrator|admin)\b",
        ),
    ),
    (
        "role_marker",
        re.compile(
            r"(?:^|\n)\s*(?:system|developer)\s*:"
            r"|<\s*\|\s*(?:system|developer|assistant)\s*\|>"
            r"|(?:^|\n)\s*#{1,6}\s*(?:system|developer)(?:\s|:|$)",
        ),
    ),
)


def _normalize_untrusted_text(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text)
    normalized = "".join(
        character
        for character in normalized
        if unicodedata.category(character) != "Cf"
    )
    return "\n".join(
        " ".join(line.split())
        for line in normalized.splitlines()
    ).casefold()


def detect_prompt_injection(text: str) -> list[str]:
    normalized = _normalize_untrusted_text(text)
    return [
        rule_id
        for rule_id, pattern in _suspicious_patterns
        if pattern.search(normalized)
    ]
