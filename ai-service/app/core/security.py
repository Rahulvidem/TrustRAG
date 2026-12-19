import secrets

from app.core.config import get_settings


def validate_internal_service_key(supplied_key: str | None) -> tuple[int, str] | None:
    expected_key = get_settings().internal_api_key
    if len(expected_key.encode("utf-8")) < 32:
        return 503, "Internal service authentication is not configured."

    if supplied_key is None or not secrets.compare_digest(supplied_key, expected_key):
        return 401, "Internal service authentication failed."

    return None
