# Product Requirements Document (PRD): Local Multi-Track Audio & Mixtape Studio

## 1. Project Overview & Scope
Build a **100% locally hosted, single-user web Digital Audio Workstation (DAW) and Mixtape Studio** designed to run on macOS (`localhost` only). The application enables ingesting audio tracks (via local YouTube URL extraction using user-installed local CLI tools or direct local audio file uploads/mic recordings), arranging snippets across a multi-track waveform timeline, cutting/splitting clips, reordering sequences, applying fade-in/fade-out transitions and volume ducking, and rendering a single high-quality `.mp3` or `.wav` mixdown using `FFmpeg`.

### Core Constraints
* **Local-Only Execution:** Bind backend services strictly to `127.0.0.1` (`localhost`). Do not configure external cloud hosting, public authentication, or multi-tenant storage.
* **Zero Real-Time Recording Bottlenecks:** Final audio export must be compiled offline on the local backend via an `FFmpeg` `filter_complex` pipeline rather than real-time browser `MediaRecorder` capture.

---

## 2. System Prerequisites & Tech Stack

### Local Host Prerequisites (macOS)
Before running the application, the host machine must have the following binaries available in `$PATH`:
* `python` (>= 3.11)
* `node` (>= 20) & `npm`
* `ffmpeg` (for audio transcoding, trimming, fading, and multi-track mixing)
* `yt-dlp` & `deno` (for local URL audio extraction)

### Architecture Stack
* **Backend:** Python **FastAPI** + `uvicorn` (bound to `127.0.0.1:8000`)
  * Manages local workspace directories (`./workspace/raw`, `./workspace/clips`, `./workspace/exports`).
  * Executes subprocess calls to `yt-dlp` and `ffmpeg` safely using parameterized argument arrays (`shell=False`).
  * Serves local audio assets with HTTP Range-request support (`StaticFiles` / `FileResponse`) for instant browser waveform scrubbing.
* **Frontend:** **React 18 + TypeScript + Vite + Tailwind CSS** (bound to `127.0.0.1:5173`)
  * **Audio & Waveform Engine:** `@waveform-playlist/browser` (or `wavesurfer-multitrack` + Web Audio API) for interactive multi-track waveform visualization, scrubbing, zoom, and real-time preview playback.
  * **State Management:** Zustand or React Context holding the canonical **Timeline Project JSON** (tracks, clips, offsets, trims, fade durations, and gain envelopes).

---

## 3. Core Functional Requirements

### 3.1 Audio Ingestion Module
1. **URL Audio Fetcher (Local CLI Wrapper):**
   * Input field accepting a media URL + optional label/tag (e.g., *Song* or *Dialogue*).
   * Backend invokes local `yt-dlp` via `subprocess.run`:
     ```python
     # IMPORTANT: Use %(ext)s in outtmpl so FFmpegExtractAudio does not create double extensions (.mp3.mp3)
     cmd = [
         "yt-dlp",
         "--no-playlist",
         "-x",
         "--audio-format", "mp3",
         "--audio-quality", "0",
         "-o", f"{RAW_DIR}/{job_id}_%(title).80s.%(ext)s",
         url
     ]
     ```
   * Probe the resulting file with `ffprobe` to extract exact `duration_ms`, `sample_rate`, and `channels`, then add the asset to the **Media Bin** sidebar.
2. **Local File Upload & Browser Microphone Voice Note:**
   * Drag-and-drop upload for local `.mp3`, `.wav`, `.m4a`, and `.ogg` files into `./workspace/raw`.
   * Built-in **Record Voice Note** button using `navigator.mediaDevices.getUserMedia` to record spoken intros/dedications, save as `.wav`/`.webm`, convert via `ffmpeg` to `.mp3`, and drop directly into the Media Bin.

### 3.2 Multi-Track Timeline & Sequence Editor
1. **Multi-Lane Canvas:**
   * Support multiple stacked horizontal lanes (e.g., **Track 1: Music A**, **Track 2: Music B (for crossfades)**, **Track 3: Dialogues & Voice Notes**).
   * Users can add any clip from the Media Bin onto any track lane or click **"Append to Sequence"** to place it at the end of the timeline.
2. **Moving & Reordering Snippets:**
   * **Free Drag-and-Drop:** Drag any audio clip horizontally along a lane to adjust its `start_time_ms`, or drag vertically across lanes (e.g., staggering Song 1 on Track 1 and Song 2 on Track 2 to overlap by 8 seconds).
   * **Snap-to-Grid / Snap-to-Clip Toggle:** Magnetic snapping to the playhead, clip edges, or 1-second grid intervals, plus a **"Ripple Delete / Auto-Close Gap"** option to shift subsequent clips left when removing a middle section.
   * **Sequence Reorder Drawer:** A compact list view of clips sorted by `start_time_ms` allowing quick up/down reordering that automatically recalculates sequential start timestamps (preserving user-configured overlap/crossfade offsets).
3. **Cutting, Splitting & Trimming:**
   * **Split at Playhead (`S` shortcut):** Slices the selected clip at the current playhead timestamp into two independent clip objects (`Left Clip` with updated `trim_end_ms`, `Right Clip` with updated `trim_start_ms` and `start_time_ms`), allowing users to delete unwanted intros/outros or insert a dialogue in the middle of a song.
   * **Edge Trim Handles:** Drag the left or right boundary of any clip to non-destructively adjust `trim_start_ms` and `trim_end_ms`.

### 3.3 Transitions, Fades & Volume Automation
1. **Fade-In & Fade-Out Controls:**
   * Every clip exposes draggable top-corner fade handles and numeric inputs (`fade_in_ms`, `fade_out_ms`, default `0ms`, quick presets for `2s`, `5s`, `8s`) with selectable curve shapes (`linear`, `exponential` / `qsin` equal-power crossfade).
   * **One-Click Crossfade Helper:** Selecting two overlapping clips on adjacent tracks and clicking **"Auto-Crossfade Overlap"** sets Song 1's `fade_out_ms` and Song 2's `fade_in_ms` equal to their exact overlap duration using equal-power (`qsin`) curves.
2. **Track Gain & Dialogue Ducking:**
   * Per-clip and per-track gain sliders (`0%` to `150%` / `-24 dB` to `+6 dB`) plus Mute (`M`) and Solo (`S`) toggles.
   * **Auto-Duck Music Under Dialogues (Optional Toggle):** Automatically lowers music track gain by `-10 dB` (with a `400ms` ramp) whenever a clip on the *Dialogues & Voice Notes* lane is active.

### 3.4 Real-Time Preview & Offline FFmpeg Export
1. **Browser Web Audio Preview:**
   * Play, Pause (`Space`), Scrub, and Loop selection directly in the browser using Web Audio API `GainNode` scheduling so fades, overlaps, and volume dips sound identical to the final export.
2. **High-Speed FFmpeg Mixdown Export (`POST /api/export`):**
   * Frontend serializes the Timeline Project JSON and sends it to FastAPI.
   * Backend dynamically constructs an `FFmpeg` `filter_complex` graph:
     * Trims each clip (`atrim=start=...:end=...`, `asetpts=PTS-STARTPTS`).
     * Applies fade-in and fade-out (`afade=t=in:st=0:d=...:curve=qsin`, `afade=t=out:st=...:d=...:curve=qsin`).
     * Adjusts clip volume (`volume=...`) and positions each clip on the master timeline using millisecond delays (`adelay=DELAY_MS|DELAY_MS`).
     * Mixes all active streams together (`amix=inputs=N:duration=longest:normalize=0`) followed by a gentle peak limiter (`alimiter=limit=0.95`) to prevent clipping during crossfades.
   * Outputs `mixtape_export.mp3` (`320 kbps` CBR or VBR `-q:a 0`) and triggers an immediate browser download.

---

## 4. Canonical Data Schema (Timeline Project JSON)

```json
{
  "project_id": "mixtape_01",
  "title": "Custom Mixtape",
  "export_format": "mp3",
  "auto_duck_dialogues": true,
  "media_bin": [
    {
      "asset_id": "asset_01",
      "label": "Track 1 - Intro Song",
      "file_path": "workspace/raw/asset_01.mp3",
      "duration_ms": 214500
    }
  ],
  "clips": [
    {
      "clip_id": "clip_01",
      "asset_id": "asset_01",
      "lane": 1,
      "start_time_ms": 0,
      "trim_start_ms": 5000,
      "trim_end_ms": 185000,
      "fade_in_ms": 2000,
      "fade_out_ms": 6000,
      "fade_curve": "qsin",
      "gain": 1.0
    },
    {
      "clip_id": "clip_02",
      "asset_id": "asset_02",
      "lane": 2,
      "start_time_ms": 174000,
      "trim_start_ms": 0,
      "trim_end_ms": 195000,
      "fade_in_ms": 6000,
      "fade_out_ms": 3000,
      "fade_curve": "qsin",
      "gain": 1.0
    }
  ]
}
```

---

## 5. REST API Specification (FastAPI Backend)

| Method & Endpoint | Request Payload / Params | Behavior & Response |
|---|---|---|
| `GET /api/health` | None | Verifies `ffmpeg`, `ffprobe`, `yt-dlp`, and `deno` exist in `$PATH`. Returns version info. |
| `POST /api/ingest/url` | `{ "url": string, "label"?: string }` | Runs `yt-dlp` locally, probes audio metadata, saves to `workspace/raw/`, returns `MediaAsset` JSON. |
| `POST /api/ingest/upload` | `multipart/form-data` (`file`, `label`) | Saves uploaded audio or voice note to `workspace/raw/`, converts to normalized stereo `44.1kHz` `.mp3`/`.wav`, returns `MediaAsset` JSON. |
| `GET /api/media/{asset_id}` | Path param `asset_id` | Streams audio file with HTTP `206 Partial Content` range headers for smooth waveform scrubbing. |
| `POST /api/project/save` | Full `TimelineProject` JSON | Persists project state to `workspace/project.json` for reload safety. |
| `POST /api/export` | Full `TimelineProject` JSON | Builds and runs the `FFmpeg` `filter_complex` command, writes to `workspace/exports/`, and returns `{ "download_url": "/api/exports/..." }`. |

---

## 6. UI Layout & Keyboard Shortcuts

### Screen Regions
1. **Top Bar:** Project Title, **Save Project**, **Auto-Crossfade Selected**, **Auto-Duck Toggle**, and primary **Export Mixtape (.mp3)** button.
2. **Left Sidebar (Media Bin & Ingestion):**
   * URL input + **Fetch Audio** button (with loading spinner & error toast).
   * **Upload Audio** dropzone + **Record Voice Note** button.
   * List of ingested assets with duration badges and **"+ Add to Timeline"** button.
3. **Center Stage (Multi-Track Waveform Timeline):**
   * Time ruler (`00:00` to total duration) with draggable playhead.
   * 3–4 stacked lanes (`Music Lane 1`, `Music Lane 2`, `Dialogues & Voice Notes`) displaying rendered audio waveforms, shaded fade-in/fade-out wedges, and drag handles.
   * Transport bar at bottom: `Play/Pause`, `Stop`, `Split at Playhead`, `Delete Clip`, `Zoom In/Out`, and `Snap Toggle`.
4. **Right Inspector Panel (Selected Clip Properties):**
   * Precise numeric sliders/inputs for `Start Time`, `Trim Start`, `Trim End`, `Fade In (ms)`, `Fade Out (ms)`, `Fade Curve` (`Linear` vs. `Equal Power`), and `Volume Gain`.

### Essential Keyboard Shortcuts
* `Space`: Play / Pause timeline preview
* `S`: Split selected clip at current playhead position
* `Backspace` / `Delete`: Remove selected clip (hold `Shift` for Ripple Delete)
* `Cmd + Z` / `Cmd + Shift + Z`: Undo / Redo timeline edits

---

## 7. Implementation Milestones for Antigravity
1. **Milestone 1 (Backend Scaffolding & Ingestion):** Initialize FastAPI app on `127.0.0.1:8000`, implement `/api/health`, `/api/ingest/url`, `/api/ingest/upload`, and range-enabled media streaming.
2. **Milestone 2 (Timeline State & Waveform UI):** Scaffold Vite + React + TypeScript frontend, build the Media Bin sidebar, and render multi-lane interactive waveforms with drag-to-move, edge trimming, and playhead splitting (`S`).
3. **Milestone 3 (Transitions & Web Audio Playback):** Implement visual fade handles, equal-power crossfade math, dialogue ducking, and synchronized multi-track Web Audio API preview playback.
4. **Milestone 4 (FFmpeg Mixdown Pipeline):** Implement the dynamic `FFmpeg` `filter_complex` builder on `/api/export`, verify sample-accurate alignment against browser preview, and add one-click `.mp3` download.