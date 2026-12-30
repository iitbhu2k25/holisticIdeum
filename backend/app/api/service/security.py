"""API security helpers: trusted origins / CSRF guard, optional IP & country restriction,
Redis-backed rate limiting (with in-memory fallback), concurrency caps for heavy GIS requests,
security headers, and client metadata extraction for audit logs.
"""
from __future__ import annotations

from collections import deque
from contextlib import asynccontextmanager
import ipaddress
import re
import threading
import time
import uuid
from urllib.parse import urlparse

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.api.exception.exceptions import JsonError
from app.conf.logging import logger
from app.conf.settings import Settings

UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Built-in base origins (always allowed); extra origins come from Settings.DOMAIN / CORS_ALLOWED_ORIGINS.
_DEFAULT_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3002",
    "http://127.0.0.1:3002",
    "http://172.168.32.60:3000",
    "https://holistic-ideum.vercel.app",
    "https://holistic.slcrdss.in",
)

# Wildcard regex for official slcrdss.in subdomains.
_SLCR_ORIGIN_RE = re.compile(r"^https://([a-z0-9-]+\.)*slcrdss\.in$", re.IGNORECASE)
# Dev/preview wildcards (only active outside production or when explicitly enabled).
_DEV_ORIGIN_RE = re.compile(r"^https://([a-z0-9-]+\.)*(trycloudflare\.com|vercel\.app)$", re.IGNORECASE)

# ---------------------------------------------------------------------------
# Client metadata helpers
# ---------------------------------------------------------------------------
def get_client_ip(request: Request) -> str:
    """Resolve client IP behind Cloudflare / reverse proxies without trusting arbitrary lists."""
    cf_ip = (request.headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip[:64]
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        return xff.split(",", 1)[0].strip()[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def get_client_country(request: Request) -> str | None:
    country = (request.headers.get("cf-ipcountry") or "").strip().upper()
    return country[:8] if country else None


def client_audit_meta(request: Request | None, **extra) -> dict:
    meta = dict(extra)
    if request is not None:
        meta["client_ip"] = get_client_ip(request)
        country = get_client_country(request)
        if country:
            meta["country"] = country
        ua = (request.headers.get("user-agent") or "").strip()
        if ua:
            meta["user_agent"] = ua[:200]
        origin = (request.headers.get("origin") or "").strip()
        if origin:
            meta["origin"] = origin[:200]
    return meta


# ---------------------------------------------------------------------------
# Trusted origins & CORS
# ---------------------------------------------------------------------------
def get_allowed_origins() -> list[str]:
    s = Settings()
    origins = list(_DEFAULT_ORIGINS)
    if s.DOMAIN:
        origins.append(s.DOMAIN.strip().rstrip("/"))
    if s.CORS_ALLOWED_ORIGINS:
        for item in s.CORS_ALLOWED_ORIGINS.split(","):
            clean = item.strip().rstrip("/")
            if clean:
                origins.append(clean)
    # Deduplicate while preserving order.
    seen, unique = set(), []
    for o in origins:
        low = o.lower()
        if low not in seen:
            seen.add(low)
            unique.append(o)
    return unique


def allow_dev_wildcards() -> bool:
    s = Settings()
    return bool(s.CORS_ALLOW_DEV_WILDCARDS and s.ENVIRONMENT.lower() != "production")


def get_cors_origin_regex() -> str:
    if allow_dev_wildcards():
        return r"^https://(([a-z0-9-]+\.)*slcrdss\.in|([a-z0-9-]+\.)*trycloudflare\.com|([a-z0-9-]+\.)*vercel\.app)$"
    return r"^https://([a-z0-9-]+\.)*slcrdss\.in$"


def is_trusted_origin(origin_or_referer: str) -> bool:
    """Check whether an Origin or Referer URL belongs to an explicitly trusted origin."""
    raw = origin_or_referer.strip()
    if not raw or raw.lower() == "null":
        return False
    parsed = urlparse(raw)
    if not parsed.scheme or not parsed.netloc:
        return False
    normalized = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
    allowed = {o.lower() for o in get_allowed_origins()}
    if normalized in allowed:
        return True
    if _SLCR_ORIGIN_RE.match(normalized):
        return True
    if allow_dev_wildcards() and _DEV_ORIGIN_RE.match(normalized):
        return True
    return False


# ---------------------------------------------------------------------------
# Optional IP / Country access policy for admin upload mutations
# ---------------------------------------------------------------------------
def enforce_admin_network_policy(request: Request) -> None:
    """When ADMIN_ALLOWED_IPS or ADMIN_ALLOWED_COUNTRIES is configured, reject requests outside it."""
    s = Settings()
    allowed_ips_raw = (s.ADMIN_ALLOWED_IPS or "").strip()
    if allowed_ips_raw:
        client_ip_str = get_client_ip(request)
        matched = False
        try:
            client_ip = ipaddress.ip_address(client_ip_str)
            for entry in allowed_ips_raw.split(","):
                token = entry.strip()
                if not token:
                    continue
                if "/" in token:
                    if client_ip in ipaddress.ip_network(token, strict=False):
                        matched = True
                        break
                elif client_ip == ipaddress.ip_address(token):
                    matched = True
                    break
        except ValueError:
            matched = False
        if not matched:
            logger.warning("Blocked admin request from disallowed IP %s on %s", client_ip_str, request.url.path)
            raise JsonError(403, detail="Access from this network address is not permitted.")

    allowed_countries_raw = (s.ADMIN_ALLOWED_COUNTRIES or "").strip()
    if allowed_countries_raw:
        allowed_codes = {c.strip().upper() for c in allowed_countries_raw.split(",") if c.strip()}
        country = get_client_country(request)
        if allowed_codes and country and country not in allowed_codes:
            logger.warning("Blocked admin request from disallowed country %s on %s", country, request.url.path)
            raise JsonError(403, detail="Access from this geographic region is not permitted.")


# ---------------------------------------------------------------------------
# Rate limiting & concurrency protection (Redis with in-memory fallback)
# ---------------------------------------------------------------------------
_mem_lock = threading.Lock()
_mem_windows: dict[str, deque[float]] = {}
_mem_inflight: dict[str, int] = {}


def reset_in_memory_limiters() -> None:
    """Test helper to clear in-memory rate-limit and concurrency counters."""
    with _mem_lock:
        _mem_windows.clear()
        _mem_inflight.clear()


def _check_redis_rate_limit(key: str, limit: int, window_seconds: int) -> tuple[bool, int] | None:
    try:
        from app.conf.redis.redis_manager import redis_manager
        client = redis_manager.client()
        now = time.time()
        window_start = now - window_seconds
        pipe = client.pipeline()
        pipe.zremrangebyscore(key, 0, window_start)
        pipe.zadd(key, {f"{now:.6f}:{uuid.uuid4().hex[:8]}": now})
        pipe.zcard(key)
        pipe.expire(key, window_seconds + 5)
        _, _, count, _ = pipe.execute()
        allowed = int(count) <= limit
        retry_after = max(1, window_seconds) if not allowed else 0
        return allowed, retry_after
    except Exception:
        return None


def _check_mem_rate_limit(key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
    now = time.monotonic()
    cutoff = now - window_seconds
    with _mem_lock:
        dq = _mem_windows.setdefault(key, deque())
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
            return False, retry_after
        dq.append(now)
        # Keep memory bounded if many distinct keys hit the server.
        if len(_mem_windows) > 5000:
            stale_keys = [k for k, v in _mem_windows.items() if not v or v[-1] <= cutoff]
            for k in stale_keys[:1000]:
                _mem_windows.pop(k, None)
        return True, 0


def enforce_rate_limit(
    request: Request,
    *,
    bucket: str,
    limit: int,
    window_seconds: int = 60,
    subject: str | None = None,
) -> None:
    """Apply a sliding-window rate limit per IP (or custom subject such as user id)."""
    if not Settings().RATE_LIMIT_ENABLED:
        return
    ident = subject if subject is not None else get_client_ip(request)
    key = f"rl:{bucket}:{ident}"
    res = _check_redis_rate_limit(key, limit, window_seconds)
    allowed, retry_after = res if res is not None else _check_mem_rate_limit(key, limit, window_seconds)
    if not allowed:
        logger.warning("Rate limit exceeded: bucket=%s ident=%s path=%s", bucket, ident, request.url.path)
        raise JsonError(
            429,
            detail=f"Too many requests. Please wait {retry_after}s and try again.",
            retry_after=retry_after,
        )


def acquire_inflight(bucket: str, max_concurrent: int) -> bool:
    with _mem_lock:
        cur = _mem_inflight.get(bucket, 0)
        if cur >= max_concurrent:
            return False
        _mem_inflight[bucket] = cur + 1
        return True


def release_inflight(bucket: str) -> None:
    with _mem_lock:
        cur = _mem_inflight.get(bucket, 0)
        if cur <= 1:
            _mem_inflight.pop(bucket, None)
        else:
            _mem_inflight[bucket] = cur - 1


class HeavyRequestGuard:
    """Sync context manager capping concurrent heavy GIS / export / upload operations."""

    def __init__(self, bucket: str, max_concurrent: int, detail: str = "Server is busy processing heavy requests; try again shortly."):
        self.bucket = f"inflight:{bucket}"
        self.max_concurrent = max_concurrent
        self.detail = detail
        self._acquired = False

    def __enter__(self):
        if not Settings().RATE_LIMIT_ENABLED:
            return self
        if not acquire_inflight(self.bucket, self.max_concurrent):
            raise JsonError(429, detail=self.detail, retry_after=5)
        self._acquired = True
        return self

    def __exit__(self, exc_type, exc, tb):
        if self._acquired:
            release_inflight(self.bucket)
        return False


# ---------------------------------------------------------------------------
# HTTP security middleware (headers, CSRF Origin check, body-size guard)
# ---------------------------------------------------------------------------
class SecurityMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        s = Settings()
        path = request.url.path

        # 1. Cross-site request forgery (Origin / Referer) check for state-changing API calls.
        if request.method in UNSAFE_METHODS and path.startswith("/api/"):
            origin = request.headers.get("origin")
            referer = request.headers.get("referer")
            if origin is not None:
                if not is_trusted_origin(origin):
                    logger.warning("CSRF guard blocked untrusted Origin=%s on %s %s", origin, request.method, path)
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Cross-origin request blocked: untrusted origin."},
                    )
            elif referer is not None and not is_trusted_origin(referer):
                logger.warning("CSRF guard blocked untrusted Referer=%s on %s %s", referer, request.method, path)
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Cross-origin request blocked: untrusted referer."},
                )

        # 2. Early Content-Length guard to block oversized single-request bodies before Starlette spools them.
        cl_header = request.headers.get("content-length")
        if cl_header and request.method in ("POST", "PUT", "PATCH"):
            try:
                content_length = int(cl_header)
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header"})

            if path == "/api/datasets/upload" and content_length > s.MAX_SINGLE_UPLOAD_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": (
                            f"Single-request upload exceeds {s.MAX_SINGLE_UPLOAD_BYTES // (1024 * 1024)} MB. "
                            "Use the chunked upload endpoints (/api/datasets/upload/init → chunk → complete) "
                            "for large files."
                        )
                    },
                )
            if "/upload/" in path and path.endswith("/chunk"):
                # Allow modest overhead above configured chunk size.
                max_chunk_body = s.UPLOAD_CHUNK_BYTES + (2 * 1024 * 1024)
                if content_length > max_chunk_body:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": f"Chunk exceeds maximum allowed size ({s.UPLOAD_CHUNK_BYTES // (1024 * 1024)} MB)."},
                    )
            elif path != "/api/datasets/upload" and content_length > 25 * 1024 * 1024:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request payload is too large."},
                )

        response = await call_next(request)

        # 3. Standard security headers.
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)")
        return response
