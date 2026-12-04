from __future__ import annotations

import re
import subprocess
import uuid
from pathlib import Path

from app.models import TimelineClip, TimelineProject, TrackConfig
from app.services.media import EXPORTS_DIR, ROOT_DIR, ensure_workspace_dirs, find_asset_file


def _merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if not intervals:
        return []
    sorted_iv = sorted(intervals, key=lambda x: x[0])
    merged: list[tuple[float, float]] = [sorted_iv[0]]
    for start, end in sorted_iv[1:]:
        prev_s, prev_e = merged[-1]
        if start <= prev_e + 0.1:
            merged[-1] = (prev_s, max(prev_e, end))
        else:
            merged.append((start, end))
    return merged


def _build_duck_expr(intervals_s: list[tuple[float, float]]) -> str:
    """Build an FFmpeg volume expression that ducks music by -10 dB (~0.3162) during dialogue."""
    if not intervals_s:
        return "1"
    # Duck depth: 1.0 - 0.316228 = 0.683772
    terms: list[str] = []
    for s, e in intervals_s:
        in_start = max(0.0, s - 0.2)
        in_end = s + 0.2
        out_start = e
        out_end = e + 0.4
        ramp_in = (
            f"clip((t-{in_start:.3f})/{max(0.05, in_end - in_start):.3f},0,1)"
        )
        ramp_out = (
            f"clip(({out_end:.3f}-t)/{max(0.05, out_end - out_start):.3f},0,1)"
        )
        terms.append(f"min({ramp_in},{ramp_out})")

    envelope = terms[0]
    for term in terms[1:]:
        envelope = f"max({envelope},{term})"
    return f"1-0.6838*({envelope})"


def _resolve_asset_path(project: TimelineProject, asset_id: str) -> Path:
    for asset in project.media_bin:
        if asset.asset_id == asset_id:
            candidate = ROOT_DIR / asset.file_path
            if candidate.exists():
                return candidate
    found = find_asset_file(asset_id)
    if found and found.exists():
        return found
    raise FileNotFoundError(f"Audio asset not found for asset_id={asset_id}")


def export_mixtape(project: TimelineProject) -> tuple[Path, int]:
    ensure_workspace_dirs()

    track_map: dict[int, TrackConfig] = {t.lane: t for t in project.tracks}
    any_solo = any(t.solo for t in project.tracks)

    active_clips: list[tuple[TimelineClip, TrackConfig, Path]] = []
    for clip in project.clips:
        if clip.trim_end_ms <= clip.trim_start_ms:
            continue
        track = track_map.get(
            clip.lane,
            TrackConfig(
                lane=clip.lane,
                name=f"Track {clip.lane}",
                role="dialogue" if clip.lane == 3 else "music",
            ),
        )
        if any_solo and not track.solo:
            continue
        if not any_solo and track.muted:
            continue
        asset_path = _resolve_asset_path(project, clip.asset_id)
        active_clips.append((clip, track, asset_path))

    if not active_clips:
        raise ValueError("No active clips to export (timeline is empty or all tracks muted).")

    input_args: list[str] = []
    filter_parts: list[str] = []
    music_labels: list[str] = []
    dialogue_labels: list[str] = []
    dialogue_intervals_s: list[tuple[float, float]] = []
    total_duration_ms = 0

    for idx, (clip, track, asset_path) in enumerate(active_clips):
        input_args.extend(["-i", str(asset_path)])

        trim_start_s = clip.trim_start_ms / 1000.0
        trim_end_s = clip.trim_end_ms / 1000.0
        clip_dur_ms = clip.trim_end_ms - clip.trim_start_ms
        clip_dur_s = clip_dur_ms / 1000.0
        total_duration_ms = max(total_duration_ms, clip.start_time_ms + clip_dur_ms)

        curve = "qsin" if clip.fade_curve == "qsin" else "tri"
        chain: list[str] = [
            f"aformat=sample_rates=44100:channel_layouts=stereo",
            f"atrim=start={trim_start_s:.4f}:end={trim_end_s:.4f}",
            "asetpts=PTS-STARTPTS",
        ]

        if clip.fade_in_ms > 0:
            fade_in_s = min(clip_dur_s, clip.fade_in_ms / 1000.0)
            chain.append(f"afade=t=in:st=0:d={fade_in_s:.4f}:curve={curve}")

        if clip.fade_out_ms > 0:
            fade_out_s = min(clip_dur_s, clip.fade_out_ms / 1000.0)
            fade_out_st = max(0.0, clip_dur_s - fade_out_s)
            chain.append(f"afade=t=out:st={fade_out_st:.4f}:d={fade_out_s:.4f}:curve={curve}")

        effective_gain = max(0.0, clip.gain * track.gain)
        if abs(effective_gain - 1.0) > 1e-4:
            chain.append(f"volume={effective_gain:.4f}")

        if clip.start_time_ms > 0:
            chain.append(f"adelay={clip.start_time_ms}|{clip.start_time_ms}")

        out_label = f"[c{idx}]"
        filter_parts.append(f"[{idx}:a]" + ",".join(chain) + out_label)

        if track.role == "dialogue":
            dialogue_labels.append(out_label)
            dialogue_intervals_s.append(
                (clip.start_time_ms / 1000.0, (clip.start_time_ms + clip_dur_ms) / 1000.0)
            )
        else:
            music_labels.append(out_label)

    should_duck = (
        project.auto_duck_dialogues and len(music_labels) > 0 and len(dialogue_intervals_s) > 0
    )

    if should_duck:
        merged_iv = _merge_intervals(dialogue_intervals_s)
        duck_expr = _build_duck_expr(merged_iv)
        if len(music_labels) == 1:
            filter_parts.append(
                f"{music_labels[0]}volume='{duck_expr}':eval=frame[music_ducked]"
            )
        else:
            joined_music = "".join(music_labels)
            filter_parts.append(
                f"{joined_music}amix=inputs={len(music_labels)}:duration=longest:normalize=0,"
                f"volume='{duck_expr}':eval=frame[music_ducked]"
            )
        final_inputs = ["[music_ducked]"] + dialogue_labels
    else:
        final_inputs = music_labels + dialogue_labels

    if len(final_inputs) == 1:
        filter_parts.append(f"{final_inputs[0]}alimiter=limit=0.95[outa]")
    else:
        joined = "".join(final_inputs)
        filter_parts.append(
            f"{joined}amix=inputs={len(final_inputs)}:duration=longest:normalize=0,"
            f"alimiter=limit=0.95[outa]"
        )

    filter_complex = ";".join(filter_parts)

    safe_title = re.sub(r"[^A-Za-z0-9._-]+", "_", project.title or "mixtape").strip("._-") or "mixtape"
    ext = "wav" if project.export_format == "wav" else "mp3"
    filename = f"{safe_title}_{uuid.uuid4().hex[:6]}.{ext}"
    out_path = EXPORTS_DIR / filename

    codec_args = (
        ["-codec:a", "pcm_s16le"]
        if ext == "wav"
        else ["-codec:a", "libmp3lame", "-b:a", "320k"]
    )

    cmd = [
        "ffmpeg",
        "-y",
        *input_args,
        "-filter_complex",
        filter_complex,
        "-map",
        "[outa]",
        "-ar",
        "44100",
        "-ac",
        "2",
        *codec_args,
        str(out_path),
    ]

    res = subprocess.run(cmd, shell=False, capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        err_msg = (res.stderr or res.stdout or "ffmpeg export failed").strip()
        raise RuntimeError(f"FFmpeg export error: {err_msg[-800:]}")

    return out_path, total_duration_ms
