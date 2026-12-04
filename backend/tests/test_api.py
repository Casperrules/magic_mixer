from __future__ import annotations

import subprocess
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.media import EXPORTS_DIR, PROJECT_FILE, RAW_DIR


@pytest.fixture
def client():
    return TestClient(app)


def _make_sine_wav(path: Path, freq: int = 440, duration_s: float = 3.0) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency={freq}:duration={duration_s}",
        "-ar",
        "44100",
        "-ac",
        "2",
        str(path),
    ]
    subprocess.run(cmd, check=True, capture_output=True)


def _register_and_login(client: TestClient) -> tuple[dict[str, str], str]:
    uname = f"user_{uuid.uuid4().hex[:8]}"
    pw = "StrongPassword123!"
    r_reg = client.post("/api/auth/register", json={"username": uname, "password": pw})
    assert r_reg.status_code == 200, r_reg.text
    r_login = client.post("/api/auth/login", json={"username": uname, "password": pw})
    assert r_login.status_code == 200, r_login.text
    data = r_login.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["csrf_token"]


def test_health(client: TestClient):
    res = client.get("/api/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["database"] == "ok"
    for tool in ("ffmpeg", "ffprobe", "yt-dlp", "deno"):
        assert data["tools"][tool] is not None


def test_auth_jwt_refresh_csrf_and_download_protection(client: TestClient):
    # Protected endpoints must reject unauthenticated requests
    assert client.get("/api/metrics").status_code == 401
    assert client.get("/api/exports/mixtape.mp3").status_code == 401
    assert client.post("/api/ingest/url", json={"url": "https://example.com"}).status_code == 401

    headers, csrf = _register_and_login(client)
    assert client.get("/api/auth/me", headers=headers).status_code == 200

    # Refresh without CSRF header must fail with 403
    r_no_csrf = client.post("/api/auth/refresh")
    assert r_no_csrf.status_code == 403

    # Refresh with valid CSRF header succeeds and rotates token
    old_refresh_cookie = client.cookies.get("refresh_token")
    r_ref = client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert r_ref.status_code == 200, r_ref.text
    new_data = r_ref.json()
    assert new_data["access_token"]

    # Reusing the old rotated refresh token must fail
    if old_refresh_cookie:
        client.cookies.set("refresh_token", old_refresh_cookie)
        r_reuse = client.post("/api/auth/refresh", headers={"X-CSRF-Token": new_data["csrf_token"]})
        assert r_reuse.status_code == 401


def test_security_ssrf_and_asset_id_validation(client: TestClient):
    headers, _ = _register_and_login(client)
    for bad_url in (
        "file:///etc/passwd",
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1:8000/api/health",
        "http://localhost:5173/",
    ):
        res = client.post("/api/ingest/url", json={"url": bad_url}, headers=headers)
        assert res.status_code == 400, f"Expected 400 for {bad_url}, got {res.status_code}"

    r_bad_id = client.get("/api/media/not_a_valid_id", headers=headers)
    assert r_bad_id.status_code == 400


def test_upload_range_save_export_download_and_metrics(client: TestClient, tmp_path: Path):
    created_files: list[Path] = []
    orig_project = PROJECT_FILE.read_text() if PROJECT_FILE.exists() else None
    headers, _ = _register_and_login(client)
    try:
        wav1 = tmp_path / "song1.wav"
        wav2 = tmp_path / "voice1.wav"
        _make_sine_wav(wav1, freq=440, duration_s=4.0)
        _make_sine_wav(wav2, freq=880, duration_s=2.0)

        with wav1.open("rb") as f:
            r1 = client.post(
                "/api/ingest/upload",
                files={"file": ("song1.wav", f, "audio/wav")},
                data={"label": "Test Song 1", "tag": "Song"},
                headers=headers,
            )
        assert r1.status_code == 200, r1.text
        asset1 = r1.json()
        assert 3800 <= asset1["duration_ms"] <= 4200
        created_files.extend(RAW_DIR.glob(f"{asset1['asset_id']}*"))

        with wav2.open("rb") as f:
            r2 = client.post(
                "/api/ingest/upload",
                files={"file": ("voice1.wav", f, "audio/wav")},
                data={"label": "Test Voice", "tag": "Dialogue", "source_type": "recording"},
                headers=headers,
            )
        assert r2.status_code == 200, r2.text
        asset2 = r2.json()
        created_files.extend(RAW_DIR.glob(f"{asset2['asset_id']}*"))

        r_range = client.get(
            f"/api/media/{asset1['asset_id']}",
            headers={**headers, "Range": "bytes=0-1023"},
        )
        assert r_range.status_code == 206
        assert len(r_range.content) == 1024

        project_payload = {
            "project_id": "test_mix",
            "title": "Test Mixtape",
            "export_format": "mp3",
            "auto_duck_dialogues": True,
            "media_bin": [asset1, asset2],
            "tracks": [
                {"lane": 1, "name": "Music A", "role": "music", "gain": 1.0, "muted": False, "solo": False},
                {"lane": 2, "name": "Music B", "role": "music", "gain": 1.0, "muted": False, "solo": False},
                {"lane": 3, "name": "Dialogues", "role": "dialogue", "gain": 1.0, "muted": False, "solo": False},
            ],
            "clips": [
                {
                    "clip_id": "c1",
                    "asset_id": asset1["asset_id"],
                    "lane": 1,
                    "start_time_ms": 0,
                    "trim_start_ms": 0,
                    "trim_end_ms": 3000,
                    "fade_in_ms": 500,
                    "fade_out_ms": 1000,
                    "fade_curve": "qsin",
                    "gain": 1.0,
                },
                {
                    "clip_id": "c2",
                    "asset_id": asset1["asset_id"],
                    "lane": 2,
                    "start_time_ms": 2000,
                    "trim_start_ms": 500,
                    "trim_end_ms": 3500,
                    "fade_in_ms": 1000,
                    "fade_out_ms": 500,
                    "fade_curve": "linear",
                    "gain": 0.9,
                },
                {
                    "clip_id": "c3",
                    "asset_id": asset2["asset_id"],
                    "lane": 3,
                    "start_time_ms": 1000,
                    "trim_start_ms": 0,
                    "trim_end_ms": 1500,
                    "fade_in_ms": 100,
                    "fade_out_ms": 100,
                    "fade_curve": "qsin",
                    "gain": 1.1,
                },
            ],
        }

        r_save = client.post("/api/project/save", json=project_payload, headers=headers)
        assert r_save.status_code == 200
        r_load = client.get("/api/project", headers=headers)
        assert r_load.status_code == 200
        assert r_load.json()["title"] == "Test Mixtape"

        r_exp = client.post("/api/export", json=project_payload, headers=headers)
        assert r_exp.status_code == 200, r_exp.text
        exp_data = r_exp.json()
        export_file = EXPORTS_DIR / exp_data["filename"]
        created_files.append(export_file)
        assert export_file.exists() and export_file.stat().st_size > 1000

        # Unauthenticated download must be rejected
        assert client.get(exp_data["download_url"]).status_code == 401

        # Authenticated download succeeds
        r_dl = client.get(exp_data["download_url"], headers=headers)
        assert r_dl.status_code == 200
        assert len(r_dl.content) == export_file.stat().st_size

        # Metrics endpoint reflects usage
        r_metrics = client.get("/api/metrics", headers=headers)
        assert r_metrics.status_code == 200
        metrics = r_metrics.json()
        assert metrics["users_count"] >= 1
        assert metrics["counters"]["exports_generated"] >= 1
        assert metrics["counters"]["exports_downloaded"] >= 1
        assert len(metrics["recent_events"]) >= 1
    finally:
        for p in created_files:
            if p.exists():
                p.unlink()
        if orig_project is not None:
            PROJECT_FILE.write_text(orig_project)
        elif PROJECT_FILE.exists():
            PROJECT_FILE.unlink()
