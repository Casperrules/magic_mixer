from __future__ import annotations

import json
import mimetypes
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from app.models import (
    AuthLoginRequest,
    AuthRegisterRequest,
    AuthUserResponse,
    ExportResponse,
    MediaAsset,
    TimelineProject,
    TokenResponse,
    UrlIngestRequest,
)
from app.services.auth import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    FREE_AUDIO_LIMIT,
    REFRESH_TOKEN_EXPIRE_DAYS,
    create_access_token,
    create_refresh_token,
    ensure_admin_user,
    generate_csrf_token,
    get_current_user,
    get_fixed_download_price,
    hash_password,
    is_payment_gateway_configured,
    verify_and_rotate_refresh_token,
    verify_csrf_double_submit,
    verify_password,
)
from app.services.db import (
    check_db_health,
    create_user,
    get_export_record,
    get_usage_metrics,
    get_user_by_username,
    increment_metric,
    init_db,
    load_project_db,
    log_event,
    record_export,
    revoke_refresh_token,
    save_project_db,
    update_user_last_login,
    upsert_media_asset,
)
from app.services.exporter import export_mixtape
from app.services.media import (
    EXPORTS_DIR,
    PROJECT_FILE,
    check_health,
    ensure_workspace_dirs,
    find_asset_file,
    ingest_upload,
    ingest_url,
)

MAX_UPLOAD_BYTES = 200 * 1024 * 1024  # 200 MB
ASSET_ID_RE = re.compile(r"^asset_[a-f0-9]{8}$")
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "false").lower() == "true"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_workspace_dirs()
    init_db()
    ensure_admin_user()
    yield


app = FastAPI(
    title="Local Multi-Track Audio & Mixtape Studio",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "Range"],
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; "
        "media-src 'self' blob:; "
        "connect-src 'self'; "
        "frame-ancestors 'none';"
    )
    return response


def _set_auth_cookies(response: Response, refresh_token: str, csrf_token: str) -> None:
    max_age = REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="strict",
        max_age=max_age,
        path="/api/auth",
    )
    response.set_cookie(
        key="csrf_token",
        value=csrf_token,
        httponly=False,
        secure=COOKIE_SECURE,
        samesite="strict",
        max_age=max_age,
        path="/api/auth",
    )


def _issue_session(response: Response, user: dict) -> TokenResponse:
    access_token = create_access_token(user["id"], user["username"], user["role"])
    refresh_token, _, _ = create_refresh_token(user["id"])
    csrf_token = generate_csrf_token()
    _set_auth_cookies(response, refresh_token, csrf_token)
    return TokenResponse(
        access_token=access_token,
        expires_in_seconds=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        csrf_token=csrf_token,
        user=AuthUserResponse(
            id=user["id"],
            username=user["username"],
            role=user["role"],
            created_at=user["created_at"],
            last_login_at=user.get("last_login_at"),
        ),
    )


@app.get("/api/health")
def api_health() -> dict:
    health = check_health()
    db_status = check_db_health()
    health["database"] = db_status
    health["free_audio_limit"] = FREE_AUDIO_LIMIT
    health["payment_gateway_configured"] = is_payment_gateway_configured()
    cents, currency = get_fixed_download_price()
    health["fixed_download_price_cents"] = cents
    health["fixed_download_currency"] = currency
    if db_status != "ok":
        health["status"] = "degraded"
    return health


# --- Auth Endpoints ---

@app.post("/api/auth/register", response_model=TokenResponse)
def api_register(payload: AuthRegisterRequest, response: Response) -> TokenResponse:
    existing = get_user_by_username(payload.username)
    if existing:
        raise HTTPException(status_code=409, detail="Username already exists")

    user = create_user(payload.username, hash_password(payload.password))
    update_user_last_login(user["id"])
    user["last_login_at"] = user.get("last_login_at") or user["created_at"]
    increment_metric("logins")
    log_event("auth_register", payload.username, user_id=user["id"])
    return _issue_session(response, user)


@app.post("/api/auth/login", response_model=TokenResponse)
def api_login(payload: AuthLoginRequest, response: Response) -> TokenResponse:
    user = get_user_by_username(payload.username)
    if not user or not verify_password(payload.password, user["password_hash"]):
        log_event("auth_login_failed", payload.username)
        raise HTTPException(status_code=401, detail="Invalid username or password")

    update_user_last_login(user["id"])
    increment_metric("logins")
    log_event("auth_login", payload.username, user_id=user["id"])
    return _issue_session(response, user)


@app.post("/api/auth/refresh", response_model=TokenResponse)
def api_refresh(request: Request, response: Response) -> TokenResponse:
    verify_csrf_double_submit(request)
    refresh_token = request.cookies.get("refresh_token")
    if not refresh_token:
        raise HTTPException(status_code=401, detail="Missing refresh token cookie")

    user, new_refresh = verify_and_rotate_refresh_token(refresh_token)
    access_token = create_access_token(user["id"], user["username"], user["role"])
    csrf_token = generate_csrf_token()
    _set_auth_cookies(response, new_refresh, csrf_token)
    return TokenResponse(
        access_token=access_token,
        expires_in_seconds=ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        csrf_token=csrf_token,
        user=AuthUserResponse(
            id=user["id"],
            username=user["username"],
            role=user["role"],
            created_at=user["created_at"],
            last_login_at=user.get("last_login_at"),
        ),
    )


@app.post("/api/auth/logout")
def api_logout(request: Request, response: Response) -> dict:
    verify_csrf_double_submit(request)
    refresh_token = request.cookies.get("refresh_token")
    if refresh_token:
        try:
            import jwt as pyjwt
            from app.services.auth import JWT_ALGORITHM, _get_jwt_secret

            payload = pyjwt.decode(refresh_token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])
            if payload.get("jti"):
                revoke_refresh_token(str(payload["jti"]))
        except Exception:
            pass
    response.delete_cookie("refresh_token", path="/api/auth")
    response.delete_cookie("csrf_token", path="/api/auth")
    return {"status": "logged_out"}


@app.get("/api/auth/me", response_model=AuthUserResponse)
def api_me(user: dict = Depends(get_current_user)) -> AuthUserResponse:
    return AuthUserResponse(
        id=user["id"],
        username=user["username"],
        role=user["role"],
        created_at=user["created_at"],
        last_login_at=user.get("last_login_at"),
    )


# --- Metrics & Usage Endpoint ---

@app.get("/api/metrics")
def api_metrics(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return get_usage_metrics()


# --- Ingestion & Media Endpoints ---

@app.post("/api/ingest/url", response_model=MediaAsset)
def api_ingest_url(
    payload: UrlIngestRequest,
    user: dict = Depends(get_current_user),
) -> MediaAsset:
    url = payload.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="URL is required")
    try:
        asset = ingest_url(url=url, label=payload.label, tag=payload.tag)
        upsert_media_asset(
            asset.asset_id,
            asset.label,
            asset.file_path,
            asset.duration_ms,
            asset.source_type,
            asset.tag,
            user_id=user["id"],
        )
        increment_metric("url_ingests")
        log_event("ingest_url", asset.asset_id, user_id=user["id"])
        return asset
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/ingest/upload", response_model=MediaAsset)
async def api_ingest_upload(
    file: UploadFile = File(...),
    label: Optional[str] = Form(default=None),
    tag: str = Form(default="Song"),
    source_type: str = Form(default="upload"),
    user: dict = Depends(get_current_user),
) -> MediaAsset:
    try:
        data = await file.read()
        if not data:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Uploaded file exceeds 200 MB limit")
        asset = ingest_upload(
            file_bytes=data,
            original_filename=file.filename or "audio.wav",
            label=label,
            tag=tag,
            source_type=source_type,
        )
        upsert_media_asset(
            asset.asset_id,
            asset.label,
            asset.file_path,
            asset.duration_ms,
            asset.source_type,
            asset.tag,
            user_id=user["id"],
        )
        increment_metric("file_uploads")
        log_event("ingest_upload", asset.asset_id, user_id=user["id"])
        return asset
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _range_file_iterator(file_path: Path, start: int, end: int, chunk_size: int = 64 * 1024):
    with file_path.open("rb") as f:
        f.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = f.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


@app.get("/api/media/{asset_id}")
def api_get_media(
    asset_id: str,
    request: Request,
    user: dict = Depends(get_current_user),
):
    if not ASSET_ID_RE.match(asset_id):
        raise HTTPException(status_code=400, detail="Invalid asset_id format")
    file_path = find_asset_file(asset_id)
    if not file_path or not file_path.exists():
        raise HTTPException(status_code=404, detail="Media asset not found")

    file_size = file_path.stat().st_size
    content_type, _ = mimetypes.guess_type(str(file_path))
    media_type = content_type or "audio/mpeg"
    range_header = request.headers.get("range")

    if not range_header:
        return FileResponse(
            path=file_path,
            media_type=media_type,
            headers={"Accept-Ranges": "bytes"},
        )

    try:
        units, rng = range_header.strip().split("=", 1)
        if units != "bytes":
            raise ValueError("Unsupported range unit")
        start_str, end_str = rng.split("-", 1)
        start = int(start_str) if start_str else 0
        end = int(end_str) if end_str else file_size - 1
        if start < 0 or end >= file_size or start > end:
            return JSONResponse(
                status_code=416,
                content={"detail": "Requested Range Not Satisfiable"},
                headers={"Content-Range": f"bytes */{file_size}"},
            )
    except ValueError:
        raise HTTPException(status_code=416, detail="Invalid Range header")

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
    }
    return StreamingResponse(
        _range_file_iterator(file_path, start, end),
        status_code=206,
        media_type=media_type,
        headers=headers,
    )


# --- Project & Export Endpoints ---

@app.get("/api/project", response_model=TimelineProject)
def api_load_project(user: dict = Depends(get_current_user)) -> TimelineProject:
    ensure_workspace_dirs()
    init_db()
    db_proj = load_project_db()
    if db_proj is not None:
        return db_proj
    if not PROJECT_FILE.exists():
        return TimelineProject()
    try:
        raw = json.loads(PROJECT_FILE.read_text(encoding="utf-8"))
        return TimelineProject.model_validate(raw)
    except Exception:
        return TimelineProject()


@app.post("/api/project/save")
def api_save_project(
    project: TimelineProject,
    user: dict = Depends(get_current_user),
) -> dict:
    ensure_workspace_dirs()
    init_db()
    save_project_db(project, user_id=user["id"])
    PROJECT_FILE.write_text(project.model_dump_json(indent=2), encoding="utf-8")
    log_event("project_save", project.project_id, user_id=user["id"])
    return {"status": "saved", "path": str(PROJECT_FILE.name)}


@app.post("/api/export", response_model=ExportResponse)
def api_export(
    project: TimelineProject,
    user: dict = Depends(get_current_user),
) -> ExportResponse:
    try:
        out_path, total_duration_ms = export_mixtape(project)
        unique_audio_ids = {c.asset_id for c in project.clips if c.trim_end_ms > c.trim_start_ms}
        audio_count = max(len(unique_audio_ids), len(project.media_bin))

        is_admin = user.get("role") == "admin"
        gateway_active = is_payment_gateway_configured()
        requires_payment = (not is_admin) and (audio_count > FREE_AUDIO_LIMIT) and gateway_active
        cents, currency = get_fixed_download_price() if requires_payment else (0, "USD")

        record_export(
            filename=out_path.name,
            user_id=user["id"],
            audio_count=audio_count,
            requires_payment=requires_payment,
            amount_cents=cents,
            currency=currency,
        )
        increment_metric("exports_generated")
        increment_metric("bytes_exported", out_path.stat().st_size)
        log_event("export", out_path.name, user_id=user["id"])
        return ExportResponse(
            download_url=f"/api/exports/{out_path.name}",
            filename=out_path.name,
            duration_ms=total_duration_ms,
            format=project.export_format,
            audio_count=audio_count,
            requires_payment=requires_payment,
            amount_cents=cents,
            currency=currency,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/exports/{filename}")
def api_download_export(
    filename: str,
    user: dict = Depends(get_current_user),
):
    safe_name = Path(filename).name
    if not safe_name or safe_name != filename or ".." in safe_name:
        raise HTTPException(status_code=400, detail="Invalid filename")
    file_path = EXPORTS_DIR / safe_name
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Exported file not found")

    if user.get("role") != "admin":
        record = get_export_record(safe_name)
        if record and record.get("requires_payment") and not record.get("paid"):
            raise HTTPException(
                status_code=402,
                detail={
                    "message": (
                        f"Free limit of {FREE_AUDIO_LIMIT} audios exceeded "
                        f"({record.get('audio_count')} used). Payment required to download."
                    ),
                    "amount_cents": record.get("amount_cents", 199),
                    "currency": record.get("currency", "USD"),
                    "filename": safe_name,
                },
            )

    increment_metric("exports_downloaded")
    log_event("export_download", safe_name, user_id=user["id"])
    media_type = "audio/wav" if safe_name.endswith(".wav") else "audio/mpeg"
    return FileResponse(
        path=file_path,
        media_type=media_type,
        filename=safe_name,
    )
