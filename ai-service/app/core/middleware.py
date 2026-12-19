from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

from app.core.security import validate_internal_service_key


class InternalServiceAuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        if request.url.path.startswith("/internal/"):
            supplied_key = request.headers.get("X-Internal-Service-Key")
            auth_error = validate_internal_service_key(supplied_key)
            if auth_error:
                status_code, message = auth_error
                return JSONResponse(
                    status_code=status_code,
                    content={"detail": message},
                )

        return await call_next(request)
