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

        # Metrics endpoint: non-admin rejected with 403, admin allowed with user_stats
        assert client.get("/api/metrics", headers=headers).status_code == 403
        r_admin = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "AdminMixtape123!"},
        )
        assert r_admin.status_code == 200
        admin_headers = {"Authorization": f"Bearer {r_admin.json()['access_token']}"}
        r_metrics = client.get("/api/metrics", headers=admin_headers)
        assert r_metrics.status_code == 200
        metrics = r_metrics.json()
        assert metrics["users_count"] >= 1
        assert metrics["counters"]["exports_generated"] >= 1
        assert metrics["counters"]["exports_downloaded"] >= 1
        assert len(metrics["user_stats"]) >= 1
        assert len(metrics["recent_events"]) >= 1
    finally:
        for p in created_files:
            if p.exists():
                p.unlink()
        if orig_project is not None:
            PROJECT_FILE.write_text(orig_project)
        elif PROJECT_FILE.exists():
            PROJECT_FILE.unlink()


def test_admin_and_free_limit_paywall(client: TestClient, tmp_path: Path, monkeypatch):
    created_files: list[Path] = []
    try:
        # Admin login always works
        r_admin = client.post(
            "/api/auth/login",
            json={"username": "admin", "password": "AdminMixtape123!"},
        )
        assert r_admin.status_code == 200, r_admin.text
        admin_data = r_admin.json()
        assert admin_data["user"]["role"] == "admin"
        admin_headers = {"Authorization": f"Bearer {admin_data['access_token']}"}

        # Regular user
        user_headers, _ = _register_and_login(client)

        wav = tmp_path / "tone.wav"
        _make_sine_wav(wav, freq=440, duration_s=2.0)

        assets = []
        for i in range(4):
            with wav.open("rb") as f:
                r = client.post(
                    "/api/ingest/upload",
                    files={"file": (f"tone_{i}.wav", f, "audio/wav")},
                    headers=user_headers,
                )
            assert r.status_code == 200
            a = r.json()
            assets.append(a)
            created_files.extend(RAW_DIR.glob(f"{a['asset_id']}*"))

        project_4 = {
            "project_id": "paywall_test",
            "title": "Four Audios",
            "export_format": "mp3",
            "auto_duck_dialogues": False,
            "media_bin": assets,
            "clips": [
                {
                    "clip_id": f"c_{i}",
                    "asset_id": a["asset_id"],
                    "lane": 1,
                    "start_time_ms": i * 1000,
                    "trim_start_ms": 0,
                    "trim_end_ms": 1000,
                    "fade_in_ms": 0,
                    "fade_out_ms": 0,
                    "fade_curve": "qsin",
                    "gain": 1.0,
                }
                for i, a in enumerate(assets)
            ],
        }

        # 1) When payment gateway env is empty -> paymentless download allowed
        monkeypatch.delenv("PAYMENT_GATEWAY_API_KEY", raising=False)
        monkeypatch.delenv("PAYMENT_GATEWAY_SECRET", raising=False)
        r_free = client.post("/api/export", json=project_4, headers=user_headers)
        assert r_free.status_code == 200
        free_exp = r_free.json()
        assert free_exp["requires_payment"] is False
        created_files.append(EXPORTS_DIR / free_exp["filename"])
        assert client.get(free_exp["download_url"], headers=user_headers).status_code == 200

        # 2) When payment gateway env is configured -> >3 audios blocked with 402 for regular user
        monkeypatch.setenv("PAYMENT_GATEWAY_API_KEY", "pk_test_123")
        r_paid = client.post("/api/export", json=project_4, headers=user_headers)
        assert r_paid.status_code == 200
        paid_exp = r_paid.json()
        assert paid_exp["requires_payment"] is True
        assert paid_exp["amount_cents"] == 199
        created_files.append(EXPORTS_DIR / paid_exp["filename"])
        assert client.get(paid_exp["download_url"], headers=user_headers).status_code == 402

        # 3) Admin bypasses paywall even when gateway env is configured
        r_admin_exp = client.post("/api/export", json=project_4, headers=admin_headers)
        assert r_admin_exp.status_code == 200
        admin_exp = r_admin_exp.json()
        assert admin_exp["requires_payment"] is False
        created_files.append(EXPORTS_DIR / admin_exp["filename"])
        assert client.get(admin_exp["download_url"], headers=admin_headers).status_code == 200
    finally:
        for p in created_files:
            if p.exists():
                p.unlink()
