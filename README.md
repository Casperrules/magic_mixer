# Mixtape Studio

A **100% locally hosted, multi-track web Digital Audio Workstation (DAW) and Mixtape Studio** built with **FastAPI**, **React 18**, **Web Audio API**, and **FFmpeg**.

Ingest songs from URLs, local audio files, or your microphone, arrange and crossfade them on a multi-lane waveform timeline, automatically duck music under voiceovers, preview everything in real time, and render a studio-quality `.mp3` or `.wav` mixdown offline.

---

## Why Mixtape Studio?

- **Local-Only & Private:** Services bind strictly to `127.0.0.1`. All audio assets, project state, and exports stay on your machine under `workspace/`.
- **Zero Real-Time Export Bottlenecks:** In-browser playback uses the Web Audio API for instant scrubbing and preview, while final exports compile offline on the backend using a sample-accurate `FFmpeg` `filter_complex` pipeline—faster than real time and free of browser `MediaRecorder` dropouts.
- **Built for Mixtapes & Mashups:** Dedicated lanes for alternating music tracks (`Music A`, `Music B`) and spoken intros (`Dialogues & Voice Notes`) make overlapping crossfades and voiceover ducking effortless.

---

## Features

### 1. Audio Ingestion
- **Batch URL Fetcher:** Paste one or multiple media URLs (click **`+ Add`** to queue more), tag them as `Song` or `Dialogue`, and extract high-quality `.mp3` audio locally via `yt-dlp` + `deno`.
- **Drag-and-Drop Uploads:** Drop `.mp3`, `.wav`, `.m4a`, or `.ogg` files; the backend normalizes them to `44.1 kHz` stereo and probes exact metadata via `ffprobe`.
- **Browser Voice Notes:** Record spoken intros or dedications straight from your microphone using `MediaRecorder`, automatically transcoded and added to the Media Bin.

### 2. Multi-Track Waveform Timeline
- **Interactive Canvas:** Real-time peak-cached waveforms rendered per clip—trimming or splitting updates the waveform immediately.
- **Free Drag & Drop:** Move clips horizontally along a lane or vertically across lanes (`Music A`, `Music B`, `Dialogues & Voice Notes`).
- **Precision Editing:**
  - **Split at Playhead (`S`):** Slice any clip into two independent clips.
  - **Edge Trim Handles:** Non-destructively adjust `trim_start_ms` and `trim_end_ms`.
  - **Magnetic Snap & Ripple Delete:** Snap to 1-second grids, playhead, or adjacent clip edges; optionally shift subsequent clips left when deleting.
  - **Sequence Reorder Drawer:** Reorder clips in a compact list view while preserving crossfade overlap offsets.
  - **50-Step Undo / Redo:** Full project history (`Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z`).

### 3. Transitions, Fades & Ducking
- **Visual Fade Wedges:** Drag top-corner fade handles directly on clips or use quick presets (`0s`, `2s`, `5s`, `8s`) with **Linear** or **Equal-Power (`qsin`)** curves.
- **One-Click Auto-Crossfade:** Select two overlapping clips (or let it detect overlapping music clips) to set matching equal-power fade-out / fade-in curves across the exact overlap window.
- **Auto-Duck Music Under Dialogues:** Automatically dips music tracks by `-10 dB` (with a `400 ms` ramp) whenever a clip on the `Dialogues & Voice Notes` lane plays—matched identically in both Web Audio preview and FFmpeg export.
- **Track Controls:** Per-track **Mute (`M`)**, **Solo (`S`)**, and **Gain** sliders, plus per-clip gain in the right-hand Inspector.

### 4. Synchronized Preview & Offline FFmpeg Export
- **Web Audio Engine:** Schedules `AudioBufferSourceNode` and `GainNode` curves sample-accurately for instant Play/Pause/Scrubbing.
- **FFmpeg Mixdown (`POST /api/export`):** Builds a dynamic `filter_complex` graph (`atrim`, `afade`, `volume`, `adelay`, `amix`, `alimiter=limit=0.95`) and exports `320 kbps` `.mp3` or `16-bit PCM` `.wav` with immediate download.

---

## Tech Stack & Project Structure

| Layer | Technology |
|---|---|
| **Backend** | Python 3.11+, FastAPI, Uvicorn (`127.0.0.1:8000`), Pydantic |
| **Audio Processing** | `ffmpeg`, `ffprobe`, `yt-dlp`, `deno` |
| **Frontend** | React 18, TypeScript, Vite (`127.0.0.1:5173`), Tailwind CSS, Zustand, Web Audio API |

```text
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI routes & HTTP 206 Range media streaming
│   │   ├── models.py            # Canonical TimelineProject Pydantic schema
│   │   └── services/
│   │       ├── media.py         # yt-dlp, ffprobe, upload transcoding
│   │       └── exporter.py      # Dynamic FFmpeg filter_complex mixdown builder
│   ├── tests/test_api.py        # End-to-end API & FFmpeg export test suite
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── audio/               # Web Audio playback engine & waveform peak cache
│       ├── components/          # TopBar, MediaBinSidebar, TimelineCanvas, ClipItem, Inspector
│       └── store/               # Zustand store with Undo/Redo & timeline operations
├── start.sh                     # macOS/Linux one-command launcher
├── start.bat                    # Windows one-command launcher (installs deps + runs)
└── workspace/                   # Local runtime storage (raw/, clips/, exports/, project.json)
```

---

## Quick Start

### Prerequisites
Ensure these binaries are available in your `$PATH`:
- **Python** `>= 3.11`
- **Node.js** `>= 20` & **npm**
- **FFmpeg** (includes `ffprobe`)
- **Deno** (for `yt-dlp` YouTube extraction)

**macOS (Homebrew):**
```bash
brew install python node ffmpeg deno
```

**Windows (`winget`):**
```powershell
winget install Python.Python.3.12 OpenJS.NodeJS.LTS Gyan.FFmpeg DenoLand.Deno
```

### Run Locally

**macOS / Linux:**
```bash
# First time: install backend & frontend dependencies
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
(cd frontend && npm install)

# Start both servers
./start.sh
```

**Windows:**
Double-click `start.bat` (or run `start.bat` in Command Prompt). It automatically creates `backend\.venv`, installs Python & npm dependencies on first run, and opens the app.

Open **http://127.0.0.1:5173** in your browser.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Space` | Play / Pause timeline preview |
| `S` | Split selected clip at playhead |
| `Delete` / `Backspace` | Delete selected clip (`Shift` for Ripple Delete) |
| `Cmd + Z` / `Ctrl + Z` | Undo |
| `Cmd + Shift + Z` / `Ctrl + Shift + Z` | Redo |

---

## REST API Overview

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Verifies `ffmpeg`, `ffprobe`, `yt-dlp`, and `deno` availability |
| `POST /api/ingest/url` | Downloads audio from a URL via `yt-dlp` and probes metadata |
| `POST /api/ingest/upload` | Uploads & normalizes local audio files or mic recordings |
| `GET /api/media/{asset_id}` | Streams audio with `206 Partial Content` HTTP Range support |
| `GET /api/project` / `POST /api/project/save` | Loads or persists `workspace/project.json` |
| `POST /api/export` | Compiles multi-track mixdown via FFmpeg and returns download URL |

---

## Running Backend Tests

```bash
backend/.venv/bin/pytest -c backend/pytest.ini backend/tests/test_api.py -v
```
