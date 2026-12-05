from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Optional

from app.models import TimelineProject
from app.services.media import WORKSPACE_DIR, ensure_workspace_dirs

DB_PATH = WORKSPACE_DIR / "studio.db"


def _connect() -> sqlite3.Connection:
    ensure_workspace_dirs()
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                created_at TEXT NOT NULL,
                last_login_at TEXT
            );

            CREATE TABLE IF NOT EXISTS refresh_tokens (
                jti TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                token_hash TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                revoked INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS projects (
                project_id TEXT PRIMARY KEY,
                user_id INTEGER,
                title TEXT NOT NULL,
                data_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS media_assets (
                asset_id TEXT PRIMARY KEY,
                user_id INTEGER,
                label TEXT NOT NULL,
                file_path TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                source_type TEXT NOT NULL,
                tag TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                event_type TEXT NOT NULL,
                detail TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS usage_counters (
                metric_key TEXT PRIMARY KEY,
                metric_value INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS exports (
                filename TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                audio_count INTEGER NOT NULL DEFAULT 0,
                requires_payment INTEGER NOT NULL DEFAULT 0,
                paid INTEGER NOT NULL DEFAULT 0,
                amount_cents INTEGER NOT NULL DEFAULT 0,
                currency TEXT NOT NULL DEFAULT 'USD',
                payment_ref TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );
            """
        )
        for tbl in ("projects", "media_assets", "audit_logs"):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
            if "user_id" not in cols:
                conn.execute(f"ALTER TABLE {tbl} ADD COLUMN user_id INTEGER")


def check_db_health() -> str:
    try:
        with _connect() as conn:
            conn.execute("SELECT 1").fetchone()
        return "ok"
    except Exception:
        return "error"


def increment_metric(key: str, amount: int = 1) -> None:
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO usage_counters (metric_key, metric_value)
            VALUES (?, ?)
            ON CONFLICT(metric_key) DO UPDATE SET
                metric_value = usage_counters.metric_value + excluded.metric_value
            """,
            (key, amount),
        )


def log_event(event_type: str, detail: str, user_id: Optional[int] = None) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute(
            "INSERT INTO audit_logs (user_id, event_type, detail, created_at) VALUES (?, ?, ?, ?)",
            (user_id, event_type, detail[:500], now),
        )


# --- User & Refresh Token Operations ---

def create_user(username: str, password_hash: str, role: str = "user") -> dict:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
            (username, password_hash, role, now),
        )
        user_id = cur.lastrowid
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row)


def get_user_by_username(username: str) -> Optional[dict]:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        return dict(row) if row else None


def get_user_by_id(user_id: int) -> Optional[dict]:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None


def update_user_last_login(user_id: int) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (now, user_id))


def store_refresh_token(jti: str, user_id: int, token_hash: str, expires_at: str) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO refresh_tokens (jti, user_id, token_hash, expires_at, revoked, created_at)
            VALUES (?, ?, ?, ?, 0, ?)
            """,
            (jti, user_id, token_hash, expires_at, now),
        )


def get_refresh_token(jti: str) -> Optional[dict]:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM refresh_tokens WHERE jti = ?", (jti,)).fetchone()
        return dict(row) if row else None


def revoke_refresh_token(jti: str) -> None:
    with _connect() as conn:
        conn.execute("UPDATE refresh_tokens SET revoked = 1 WHERE jti = ?", (jti,))


def revoke_all_user_refresh_tokens(user_id: int) -> None:
    with _connect() as conn:
        conn.execute("UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?", (user_id,))


# --- Project & Media Operations ---

def upsert_media_asset(
    asset_id: str,
    label: str,
    file_path: str,
    duration_ms: int,
    source_type: str,
    tag: str,
    user_id: Optional[int] = None,
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO media_assets (asset_id, user_id, label, file_path, duration_ms, source_type, tag, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(asset_id) DO UPDATE SET
                label=excluded.label,
                file_path=excluded.file_path,
                duration_ms=excluded.duration_ms
            """,
            (asset_id, user_id, label, file_path, duration_ms, source_type, tag, now),
        )


def save_project_db(project: TimelineProject, user_id: Optional[int] = None) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO projects (project_id, user_id, title, data_json, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(project_id) DO UPDATE SET
                user_id=COALESCE(excluded.user_id, projects.user_id),
                title=excluded.title,
                data_json=excluded.data_json,
                updated_at=excluded.updated_at
            """,
            (project.project_id, user_id, project.title, project.model_dump_json(), now),
        )


def load_project_db(project_id: str = "mixtape_01") -> Optional[TimelineProject]:
    with _connect() as conn:
        row = conn.execute(
            "SELECT data_json FROM projects WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1",
            (project_id,),
        ).fetchone()
        if not row:
            row = conn.execute(
                "SELECT data_json FROM projects ORDER BY updated_at DESC LIMIT 1"
            ).fetchone()
        if not row:
            return None
        return TimelineProject.model_validate(json.loads(row["data_json"]))


def get_usage_metrics() -> dict:
    with _connect() as conn:
        users_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        projects_count = conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
        assets_count = conn.execute("SELECT COUNT(*) FROM media_assets").fetchone()[0]
        total_media_ms = conn.execute(
            "SELECT COALESCE(SUM(duration_ms), 0) FROM media_assets"
        ).fetchone()[0]

        counters_rows = conn.execute("SELECT metric_key, metric_value FROM usage_counters").fetchall()
        counters = {r["metric_key"]: r["metric_value"] for r in counters_rows}

        recent_rows = conn.execute(
            """
            SELECT a.id, a.event_type, a.detail, a.created_at, u.username
            FROM audit_logs a
            LEFT JOIN users u ON u.id = a.user_id
            ORDER BY a.id DESC
            LIMIT 25
            """
        ).fetchall()
        recent_events = [dict(r) for r in recent_rows]

        user_rows = conn.execute(
            """
            SELECT
                u.id,
                u.username,
                u.role,
                u.created_at,
                u.last_login_at,
                (SELECT COUNT(*) FROM audit_logs a WHERE a.user_id = u.id) AS actions_count,
                (SELECT COUNT(*) FROM media_assets m WHERE m.user_id = u.id) AS assets_count
            FROM users u
            ORDER BY u.id ASC
            """
        ).fetchall()
        user_stats = [dict(r) for r in user_rows]

    return {
        "users_count": users_count,
        "projects_count": projects_count,
        "media_assets_count": assets_count,
        "total_media_duration_ms": total_media_ms,
        "counters": {
            "url_ingests": counters.get("url_ingests", 0),
            "file_uploads": counters.get("file_uploads", 0),
            "exports_generated": counters.get("exports_generated", 0),
            "exports_downloaded": counters.get("exports_downloaded", 0),
            "bytes_exported": counters.get("bytes_exported", 0),
            "logins": counters.get("logins", 0),
        },
        "user_stats": user_stats,
        "recent_events": recent_events,
    }


def upsert_admin_user_db(username: str, password_hash: str) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        existing = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
        if existing:
            conn.execute(
                "UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?",
                (password_hash, existing["id"]),
            )
        else:
            conn.execute(
                "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)",
                (username, password_hash, now),
            )


def record_export(
    filename: str,
    user_id: int,
    audio_count: int,
    requires_payment: bool,
    amount_cents: int,
    currency: str,
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO exports (filename, user_id, audio_count, requires_payment, paid, amount_cents, currency, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(filename) DO UPDATE SET
                requires_payment=excluded.requires_payment,
                amount_cents=excluded.amount_cents
            """,
            (
                filename,
                user_id,
                audio_count,
                1 if requires_payment else 0,
                0 if requires_payment else 1,
                amount_cents,
                currency,
                now,
            ),
        )


def get_export_record(filename: str) -> Optional[dict]:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM exports WHERE filename = ?", (filename,)).fetchone()
        return dict(row) if row else None


def mark_export_paid(filename: str, payment_ref: str) -> None:
    with _connect() as conn:
        conn.execute(
            "UPDATE exports SET paid = 1, payment_ref = ? WHERE filename = ?",
            (payment_ref, filename),
        )
