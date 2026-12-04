from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.services.db import (
    get_refresh_token,
    get_user_by_id,
    revoke_all_user_refresh_tokens,
    revoke_refresh_token,
    store_refresh_token,
    upsert_admin_user_db,
)
from app.services.media import WORKSPACE_DIR, ensure_workspace_dirs

ACCESS_TOKEN_EXPIRE_MINUTES = 15
REFRESH_TOKEN_EXPIRE_DAYS = 7
JWT_ALGORITHM = "HS256"
SECRET_FILE = WORKSPACE_DIR / ".jwt_secret"

bearer_scheme = HTTPBearer(auto_error=False)


def _get_jwt_secret() -> str:
    env_secret = os.environ.get("JWT_SECRET", "").strip()
    if len(env_secret) >= 32:
        return env_secret
    ensure_workspace_dirs()
    if SECRET_FILE.exists():
        stored = SECRET_FILE.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored
    generated = secrets.token_hex(32)
    SECRET_FILE.write_text(generated, encoding="utf-8")
    try:
        os.chmod(SECRET_FILE, 0o600)
    except OSError:
        pass
    return generated


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000)
    return f"pbkdf2_sha256$200000${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt_hex, hash_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_access_token(user_id: int, username: str, role: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "username": username,
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)


def create_refresh_token(user_id: int) -> tuple[str, str, datetime]:
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    jti = secrets.token_hex(16)
    payload = {
        "sub": str(user_id),
        "jti": jti,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int(expires.timestamp()),
    }
    token = jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)
    store_refresh_token(jti, user_id, _hash_token(token), expires.isoformat())
    return token, jti, expires


def decode_access_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Access token expired") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid access token") from exc

    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid token type")
    return payload


def verify_and_rotate_refresh_token(token: str) -> tuple[dict, str]:
    try:
        payload = jwt.decode(token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Refresh token expired") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid refresh token") from exc

    if payload.get("type") != "refresh" or not payload.get("jti"):
        raise HTTPException(status_code=401, detail="Invalid refresh token")

    jti = str(payload["jti"])
    user_id = int(payload["sub"])
    record = get_refresh_token(jti)
    if not record:
        raise HTTPException(status_code=401, detail="Refresh token not found")

    if record["revoked"]:
        # Reuse of a revoked refresh token indicates possible theft: revoke all tokens for user
        revoke_all_user_refresh_tokens(user_id)
        raise HTTPException(status_code=401, detail="Refresh token has been revoked")

    if not hmac.compare_digest(record["token_hash"], _hash_token(token)):
        revoke_refresh_token(jti)
        raise HTTPException(status_code=401, detail="Refresh token mismatch")

    user = get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User no longer exists")

    # Rotate: revoke old refresh token and issue a fresh pair
    revoke_refresh_token(jti)
    new_refresh, _, _ = create_refresh_token(user_id)
    return user, new_refresh


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(24)


def verify_csrf_double_submit(request: Request) -> None:
    """Double-submit CSRF check for cookie-authenticated endpoints (/auth/refresh, /auth/logout)."""
    cookie_csrf = request.cookies.get("csrf_token", "")
    header_csrf = request.headers.get("x-csrf-token", "")
    if not cookie_csrf or not header_csrf or not hmac.compare_digest(cookie_csrf, header_csrf):
        raise HTTPException(status_code=403, detail="CSRF token validation failed")


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Authentication required")
    payload = decode_access_token(credentials.credentials)
    user = get_user_by_id(int(payload["sub"]))
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


FREE_AUDIO_LIMIT = 3


def ensure_admin_user() -> None:
    admin_user = os.environ.get("ADMIN_USERNAME", "admin").strip() or "admin"
    admin_pass = os.environ.get("ADMIN_PASSWORD", "AdminMixtape123!").strip() or "AdminMixtape123!"
    upsert_admin_user_db(admin_user, hash_password(admin_pass))


def is_payment_gateway_configured() -> bool:
    api_key = os.environ.get("PAYMENT_GATEWAY_API_KEY", "").strip()
    api_secret = os.environ.get("PAYMENT_GATEWAY_SECRET", "").strip()
    return bool(api_key or api_secret)


def get_fixed_download_price() -> tuple[int, str]:
    try:
        cents = int(os.environ.get("PAYMENT_AMOUNT_CENTS", "199"))
    except ValueError:
        cents = 199
    currency = (os.environ.get("PAYMENT_CURRENCY", "USD").strip() or "USD").upper()
    return max(50, cents), currency
