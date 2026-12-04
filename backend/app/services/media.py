from __future__ import annotations

import ipaddress
import json
import re
import shutil
import socket
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from app.models import MediaAsset

ROOT_DIR = Path(__file__).resolve().parents[3]
WORKSPACE_DIR = ROOT_DIR / "workspace"
RAW_DIR = WORKSPACE_DIR / "raw"
CLIPS_DIR = WORKSPACE_DIR / "clips"
EXPORTS_DIR = WORKSPACE_DIR / "exports"
PROJECT_FILE = WORKSPACE_DIR / "project.json"


def ensure_workspace_dirs() -> None:
    for d in (WORKSPACE_DIR, RAW_DIR, CLIPS_DIR, EXPORTS_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _get_tool_version(cmd: list[str]) -> Optional[str]:
    if not shutil.which(cmd[0]):
        return None
    try:
        res = subprocess.run(
            cmd,
            shell=False,
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0:
            first_line = (res.stdout or res.stderr).strip().splitlines()[0]
            return first_line
    except Exception:
        return None
    return None


def _yt_dlp_bin() -> str:
    venv_bin = Path(sys.executable).parent / "yt-dlp"
    if venv_bin.exists():
        return str(venv_bin)
    return "yt-dlp"


def check_health() -> dict:
    tools = {
        "ffmpeg": _get_tool_version(["ffmpeg", "-version"]),
        "ffprobe": _get_tool_version(["ffprobe", "-version"]),
        "yt-dlp": _get_tool_version([_yt_dlp_bin(), "--version"]),
        "deno": _get_tool_version(["deno", "--version"]),
    }
    all_ok = all(v is not None for v in tools.values())
    return {
        "status": "ok" if all_ok else "degraded",
        "tools": tools,
    }


def probe_audio(file_path: Path) -> tuple[int, int, int]:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=sample_rate,channels",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        str(file_path),
    ]
    res = subprocess.run(cmd, shell=False, capture_output=True, text=True, check=True)
    data = json.loads(res.stdout)
    streams = data.get("streams") or []
    fmt = data.get("format") or {}

    duration_sec = float(fmt.get("duration") or 0.0)
    duration_ms = max(1, int(round(duration_sec * 1000)))
    sample_rate = int(streams[0].get("sample_rate", 44100)) if streams else 44100
    channels = int(streams[0].get("channels", 2)) if streams else 2
    return duration_ms, sample_rate, channels


def _sanitize_stem(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._-")
    return (cleaned or "audio")[:80]


def validate_public_url(url: str) -> str:
    """Reject non-HTTP(S) schemes and private/loopback/link-local/metadata IPs (SSRF protection)."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Only valid http:// or https:// URLs are allowed")

    host = parsed.hostname
    if host.lower() in ("localhost", "ip6-localhost"):
        raise ValueError("Localhost URLs are not allowed")

    try:
        addr_infos = socket.getaddrinfo(host, parsed.port or 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve hostname: {host}") from exc

    for info in addr_infos:
        ip_str = info[4][0]
        ip_obj = ipaddress.ip_address(ip_str)
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            raise ValueError(f"URL resolves to a restricted IP address ({ip_str})")

    return url.strip()


def ingest_url(url: str, label: Optional[str] = None, tag: str = "Song") -> MediaAsset:
    ensure_workspace_dirs()
    safe_url = validate_public_url(url)
    asset_id = f"asset_{uuid.uuid4().hex[:8]}"
    out_tmpl = str(RAW_DIR / f"{asset_id}_%(title).80s.%(ext)s")
    cmd = [
        _yt_dlp_bin(),
        "--no-playlist",
        "--proto",
        "https,http",
        "-x",
        "--audio-format",
        "mp3",
        "--audio-quality",
        "0",
        "-o",
        out_tmpl,
        safe_url,
    ]
    res = subprocess.run(cmd, shell=False, capture_output=True, text=True, timeout=300)
    if res.returncode != 0:
        err_msg = (res.stderr or res.stdout or "yt-dlp failed").strip()
        raise RuntimeError(f"yt-dlp error: {err_msg[-500:]}")

    matches = sorted(RAW_DIR.glob(f"{asset_id}_*.mp3"))
    if not matches:
        matches = sorted(RAW_DIR.glob(f"{asset_id}_*"))
    if not matches:
        raise RuntimeError("yt-dlp completed but output file was not found")

    out_file = matches[0]
    duration_ms, sample_rate, channels = probe_audio(out_file)

    raw_stem = out_file.stem
    prefix = f"{asset_id}_"
    inferred_title = raw_stem[len(prefix) :] if raw_stem.startswith(prefix) else raw_stem
    final_label = (label or "").strip() or inferred_title or "Fetched Track"

    return MediaAsset(
        asset_id=asset_id,
        label=final_label,
        file_path=str(out_file.relative_to(ROOT_DIR)),
        duration_ms=duration_ms,
        sample_rate=sample_rate,
        channels=channels,
        source_type="url",
        tag=tag,
    )


def ingest_upload(
    file_bytes: bytes,
    original_filename: str,
    label: Optional[str] = None,
    tag: str = "Song",
    source_type: str = "upload",
) -> MediaAsset:
    ensure_workspace_dirs()
    asset_id = f"asset_{uuid.uuid4().hex[:8]}"
    orig_path = Path(original_filename or "upload.wav")
    safe_stem = _sanitize_stem(orig_path.stem)
    suffix = orig_path.suffix.lower() or ".wav"

    temp_file = RAW_DIR / f"{asset_id}_tmp{suffix}"
    out_file = RAW_DIR / f"{asset_id}_{safe_stem}.mp3"

    temp_file.write_bytes(file_bytes)
    try:
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(temp_file),
            "-vn",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-codec:a",
            "libmp3lame",
            "-q:a",
            "0",
            str(out_file),
        ]
        res = subprocess.run(cmd, shell=False, capture_output=True, text=True, timeout=180)
        if res.returncode != 0:
            err_msg = (res.stderr or res.stdout or "ffmpeg transcode failed").strip()
            raise RuntimeError(f"ffmpeg error: {err_msg[-500:]}")
    finally:
        if temp_file.exists():
            temp_file.unlink()

    duration_ms, sample_rate, channels = probe_audio(out_file)
    final_label = (label or "").strip() or orig_path.stem or "Uploaded Track"

    return MediaAsset(
        asset_id=asset_id,
        label=final_label,
        file_path=str(out_file.relative_to(ROOT_DIR)),
        duration_ms=duration_ms,
        sample_rate=sample_rate,
        channels=channels,
        source_type=source_type if source_type in ("url", "upload", "recording") else "upload",
        tag=tag,
    )


def find_asset_file(asset_id: str) -> Optional[Path]:
    ensure_workspace_dirs()
    matches = sorted(RAW_DIR.glob(f"{asset_id}_*"))
    if matches:
        return matches[0]
    matches = sorted(RAW_DIR.glob(f"{asset_id}.*"))
    if matches:
        return matches[0]
    return None
