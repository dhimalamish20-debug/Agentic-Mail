"""
Invite-Only Team Authentication & Security Layer (Zero External Crypto Dependencies).
- PBKDF2-HMAC-SHA256 password hashing (260,000 iterations + 16-byte cryptographic salt).
- HMAC-SHA256 signed JWT-style Bearer session tokens with configurable TTL.
- Short-lived signed CV download tokens so private resumes are never publicly exposed.
- Webhook secret verification guard for /webhooks/inbound/*.
"""

from __future__ import annotations

import base64
import collections
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Any

from fastapi import Depends, HTTPException, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

import models
from config import settings
from database import SessionLocal


PBKDF2_ITERATIONS = 260_000
security_scheme = HTTPBearer(auto_error=False)

# Simple thread-safe sliding-window rate limiter for auth endpoints (anti brute-force)
_AUTH_RATE_LOCK = threading.Lock()
_AUTH_ATTEMPTS: dict[str, collections.deque[float]] = collections.defaultdict(collections.deque)
AUTH_RATE_LIMIT_MAX = 15
AUTH_RATE_LIMIT_WINDOW_SECONDS = 60


def check_auth_rate_limit(request: Request) -> None:
    forwarded = request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
    client_ip = forwarded or (request.client.host if request.client else "unknown")
    now = time.monotonic()
    with _AUTH_RATE_LOCK:
        bucket = _AUTH_ATTEMPTS[client_ip]
        while bucket and (now - bucket[0]) > AUTH_RATE_LIMIT_WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= AUTH_RATE_LIMIT_MAX:
            raise HTTPException(
                status_code=429,
                detail="Too many authentication attempts. Please wait a minute and try again.",
            )
        bucket.append(now)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


# ==========================================
# PASSWORD HASHING (PBKDF2-HMAC-SHA256)
# ==========================================

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${_b64url_encode(salt)}${_b64url_encode(dk)}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_s, salt_b64, dk_b64 = stored_hash.split("$")
        if algo != "pbkdf2_sha256":
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(dk_b64)
        computed = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iter_s))
        return hmac.compare_digest(computed, expected)
    except Exception:
        return False


# ==========================================
# SIGNED SESSION TOKENS (JWT-STYLE HS256)
# ==========================================

def create_access_token(user: models.User) -> str:
    now = int(time.time())
    exp = now + settings.AUTH_TOKEN_TTL_HOURS * 3600
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": str(user.id),
                "email": user.email,
                "name": user.full_name,
                "role": user.role,
                "iat": now,
                "exp": exp,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(settings.APP_SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> dict[str, Any] | None:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(settings.APP_SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


# ==========================================
# SHORT-LIVED SIGNED CV DOWNLOAD TOKENS
# ==========================================

def create_cv_download_token(application_id: int, ttl_seconds: int = 300) -> str:
    exp = int(time.time()) + ttl_seconds
    raw = f"cv:{application_id}:{exp}"
    sig = hmac.new(settings.APP_SECRET_KEY.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"{application_id}.{exp}.{sig}"


def verify_cv_download_token(token: str, application_id: int) -> bool:
    try:
        app_id_s, exp_s, sig = token.split(".")
        if int(app_id_s) != application_id:
            return False
        if int(exp_s) < int(time.time()):
            return False
        raw = f"cv:{app_id_s}:{exp_s}"
        expected = hmac.new(settings.APP_SECRET_KEY.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()[:32]
        return hmac.compare_digest(sig, expected)
    except Exception:
        return False


# ==========================================
# FASTAPI DEPENDENCIES
# ==========================================

def _get_auth_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def require_auth(
    credentials: HTTPAuthorizationCredentials | None = Depends(security_scheme),
    db: Session = Depends(_get_auth_db),
) -> models.User:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Authentication required. Please sign in.")
    payload = decode_access_token(credentials.credentials)
    if not payload or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Session expired or invalid. Please sign in again.")
    user = db.query(models.User).filter(models.User.id == int(payload["sub"])).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Account is disabled or not found.")
    return user


def require_admin(current_user: models.User = Depends(require_auth)) -> models.User:
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin permissions required for this action.")
    return current_user


def verify_webhook_secret(
    request: Request,
    secret: str | None = Query(default=None),
) -> None:
    """Protects /webhooks/inbound/* from spoofed internet requests when WEBHOOK_SECRET is configured."""
    expected = settings.WEBHOOK_SECRET
    if not expected:
        return
    provided = (
        request.headers.get("X-Webhook-Secret")
        or request.headers.get("X-Agentic-Secret")
        or secret
        or ""
    ).strip()
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Invalid or missing webhook secret.")
