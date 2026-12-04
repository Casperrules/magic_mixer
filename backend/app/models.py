from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


class MediaAsset(BaseModel):
    asset_id: str
    label: str
    file_path: str
    duration_ms: int
    sample_rate: int = 44100
    channels: int = 2
    source_type: Literal["url", "upload", "recording"] = "upload"
    tag: str = "Song"


class TimelineClip(BaseModel):
    clip_id: str
    asset_id: str
    lane: int = Field(ge=1, le=6, default=1)
    start_time_ms: int = Field(ge=0, default=0)
    trim_start_ms: int = Field(ge=0, default=0)
    trim_end_ms: int = Field(ge=0)
    fade_in_ms: int = Field(ge=0, default=0)
    fade_out_ms: int = Field(ge=0, default=0)
    fade_curve: Literal["linear", "qsin"] = "qsin"
    gain: float = Field(ge=0.0, le=2.0, default=1.0)


class TrackConfig(BaseModel):
    lane: int = Field(ge=1, le=6)
    name: str
    role: Literal["music", "dialogue"] = "music"
    gain: float = Field(ge=0.0, le=2.0, default=1.0)
    muted: bool = False
    solo: bool = False


class TimelineProject(BaseModel):
    project_id: str = "mixtape_01"
    title: str = Field(min_length=1, max_length=120, default="Custom Mixtape")
    export_format: Literal["mp3", "wav"] = "mp3"
    auto_duck_dialogues: bool = True
    media_bin: list[MediaAsset] = Field(default_factory=list)
    tracks: list[TrackConfig] = Field(
        default_factory=lambda: [
            TrackConfig(lane=1, name="Music A", role="music"),
            TrackConfig(lane=2, name="Music B (Crossfade)", role="music"),
            TrackConfig(lane=3, name="Dialogues & Voice Notes", role="dialogue"),
        ]
    )
    clips: list[TimelineClip] = Field(default_factory=list)


class UrlIngestRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    label: Optional[str] = Field(default=None, max_length=120)
    tag: str = Field(default="Song", max_length=40)


class ExportResponse(BaseModel):
    download_url: str
    filename: str
    duration_ms: int
    format: str
    audio_count: int = 0
    requires_payment: bool = False
    amount_cents: int = 0
    currency: str = "USD"


class AuthRegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=8, max_length=128)


class AuthLoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=1, max_length=128)


class AuthUserResponse(BaseModel):
    id: int
    username: str
    role: str
    created_at: str
    last_login_at: Optional[str] = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_seconds: int
    csrf_token: str
    user: AuthUserResponse
