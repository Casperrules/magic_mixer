import { create } from 'zustand';
import type {
  ExportFormat,
  MediaAsset,
  TimelineClip,
  TimelineProject,
  TrackConfig,
} from '../types/timeline';

const DEFAULT_PROJECT: TimelineProject = {
  project_id: 'mixtape_01',
  title: 'Custom Mixtape',
  export_format: 'mp3',
  auto_duck_dialogues: true,
  media_bin: [],
  tracks: [
    { lane: 1, name: 'Music A', role: 'music', gain: 1.0, muted: false, solo: false },
    { lane: 2, name: 'Music B (Crossfade)', role: 'music', gain: 1.0, muted: false, solo: false },
    { lane: 3, name: 'Dialogues & Voice Notes', role: 'dialogue', gain: 1.0, muted: false, solo: false },
  ],
  clips: [],
};

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function getClipDurationMs(clip: TimelineClip): number {
  return Math.max(0, clip.trim_end_ms - clip.trim_start_ms);
}

export function getTimelineDurationMs(clips: TimelineClip[]): number {
  return clips.reduce((max, c) => Math.max(max, c.start_time_ms + getClipDurationMs(c)), 0);
}

interface ProjectState {
  project: TimelineProject;
  past: TimelineProject[];
  future: TimelineProject[];
  selectedClipIds: string[];
  playheadMs: number;
  isPlaying: boolean;
  zoomPxPerSec: number;
  snapEnabled: boolean;
  rippleDeleteEnabled: boolean;
  sequenceDrawerOpen: boolean;

  setProject: (project: TimelineProject) => void;
  setTitle: (title: string) => void;
  setExportFormat: (format: ExportFormat) => void;
  setAutoDuck: (enabled: boolean) => void;
  setPlayheadMs: (ms: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setZoomPxPerSec: (px: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setRippleDeleteEnabled: (enabled: boolean) => void;
  setSequenceDrawerOpen: (open: boolean) => void;

  selectClip: (clipId: string | null, additive?: boolean) => void;
  addMediaAsset: (asset: MediaAsset) => void;
  removeMediaAsset: (assetId: string) => void;

  addClipToTimeline: (assetId: string, lane?: number, startTimeMs?: number) => void;
  appendAssetToSequence: (assetId: string, lane?: number) => void;
  pushHistorySnapshot: () => void;
  updateClip: (clipId: string, patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  splitClipAtPlayhead: (clipId?: string) => boolean;
  deleteSelectedClips: (forceRipple?: boolean) => void;
  autoCrossfadeOverlap: () => { ok: boolean; message: string };
  reorderSequence: (fromIndex: number, toIndex: number) => void;
  updateTrack: (lane: number, patch: Partial<TrackConfig>) => void;

  undo: () => void;
  redo: () => void;
}

const MAX_HISTORY = 50;

export const useProjectStore = create<ProjectState>((set, get) => ({
  project: DEFAULT_PROJECT,
  past: [],
  future: [],
  selectedClipIds: [],
  playheadMs: 0,
  isPlaying: false,
  zoomPxPerSec: 20,
  snapEnabled: true,
  rippleDeleteEnabled: false,
  sequenceDrawerOpen: false,

  setProject: (project) =>
    set({
      project: {
        ...DEFAULT_PROJECT,
        ...project,
        tracks: project.tracks?.length ? project.tracks : DEFAULT_PROJECT.tracks,
      },
      past: [],
      future: [],
      selectedClipIds: [],
      playheadMs: 0,
    }),

  pushHistorySnapshot: () => {
    const { project, past } = get();
    const snapshot = structuredClone(project);
    set({
      past: [...past.slice(-(MAX_HISTORY - 1)), snapshot],
      future: [],
    });
  },

  setTitle: (title) =>
    set((s) => ({
      project: { ...s.project, title },
    })),

  setExportFormat: (export_format) =>
    set((s) => ({
      project: { ...s.project, export_format },
    })),

  setAutoDuck: (auto_duck_dialogues) => {
    get().pushHistorySnapshot();
    set((s) => ({
      project: { ...s.project, auto_duck_dialogues },
    }));
  },

  setPlayheadMs: (playheadMs) => set({ playheadMs: Math.max(0, Math.round(playheadMs)) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setZoomPxPerSec: (zoomPxPerSec) =>
    set({ zoomPxPerSec: Math.min(140, Math.max(4, zoomPxPerSec)) }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setRippleDeleteEnabled: (rippleDeleteEnabled) => set({ rippleDeleteEnabled }),
  setSequenceDrawerOpen: (sequenceDrawerOpen) => set({ sequenceDrawerOpen }),

  selectClip: (clipId, additive = false) => {
    if (!clipId) {
      set({ selectedClipIds: [] });
      return;
    }
    const { selectedClipIds } = get();
    if (additive) {
      const exists = selectedClipIds.includes(clipId);
      set({
        selectedClipIds: exists
          ? selectedClipIds.filter((id) => id !== clipId)
          : [...selectedClipIds, clipId],
      });
    } else {
      set({ selectedClipIds: [clipId] });
    }
  },

  addMediaAsset: (asset) => {
    get().pushHistorySnapshot();
    set((s) => ({
      project: {
        ...s.project,
        media_bin: [...s.project.media_bin, asset],
      },
    }));
  },

  removeMediaAsset: (assetId) => {
    get().pushHistorySnapshot();
    set((s) => ({
      project: {
        ...s.project,
        media_bin: s.project.media_bin.filter((a) => a.asset_id !== assetId),
        clips: s.project.clips.filter((c) => c.asset_id !== assetId),
      },
      selectedClipIds: s.selectedClipIds.filter((id) =>
        s.project.clips.some((c) => c.clip_id === id && c.asset_id !== assetId)
      ),
    }));
  },

  addClipToTimeline: (assetId, lane, startTimeMs) => {
    const { project, playheadMs } = get();
    const asset = project.media_bin.find((a) => a.asset_id === assetId);
    if (!asset) return;

    get().pushHistorySnapshot();
    const targetLane =
      lane ?? (asset.tag.toLowerCase().includes('dialogue') || asset.source_type === 'recording' ? 3 : 1);
    const clip: TimelineClip = {
      clip_id: uid('clip'),
      asset_id: asset.asset_id,
      lane: targetLane,
      start_time_ms: startTimeMs ?? playheadMs,
      trim_start_ms: 0,
      trim_end_ms: asset.duration_ms,
      fade_in_ms: 0,
      fade_out_ms: 0,
      fade_curve: 'qsin',
      gain: 1.0,
    };
    set((s) => ({
      project: { ...s.project, clips: [...s.project.clips, clip] },
      selectedClipIds: [clip.clip_id],
    }));
  },

  appendAssetToSequence: (assetId, lane) => {
    const { project } = get();
    const asset = project.media_bin.find((a) => a.asset_id === assetId);
    if (!asset) return;

    get().pushHistorySnapshot();
    const endMs = getTimelineDurationMs(project.clips);
    const targetLane =
      lane ?? (asset.tag.toLowerCase().includes('dialogue') || asset.source_type === 'recording' ? 3 : 1);
    const clip: TimelineClip = {
      clip_id: uid('clip'),
      asset_id: asset.asset_id,
      lane: targetLane,
      start_time_ms: endMs,
      trim_start_ms: 0,
      trim_end_ms: asset.duration_ms,
      fade_in_ms: 0,
      fade_out_ms: 0,
      fade_curve: 'qsin',
      gain: 1.0,
    };
    set((s) => ({
      project: { ...s.project, clips: [...s.project.clips, clip] },
      selectedClipIds: [clip.clip_id],
    }));
  },

  updateClip: (clipId, patch, recordHistory = false) => {
    if (recordHistory) get().pushHistorySnapshot();
    set((s) => ({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => {
          if (c.clip_id !== clipId) return c;
          const next = { ...c, ...patch };
          const dur = Math.max(50, next.trim_end_ms - next.trim_start_ms);
          next.fade_in_ms = Math.max(0, Math.min(dur, next.fade_in_ms));
          next.fade_out_ms = Math.max(0, Math.min(dur, next.fade_out_ms));
          next.start_time_ms = Math.max(0, Math.round(next.start_time_ms));
          return next;
        }),
      },
    }));
  },

  splitClipAtPlayhead: (clipId) => {
    const { project, selectedClipIds, playheadMs } = get();
    const targetId = clipId ?? selectedClipIds[0];
    let target = project.clips.find((c) => c.clip_id === targetId);
    if (!target) {
      target = project.clips.find((c) => {
        const dur = getClipDurationMs(c);
        return playheadMs > c.start_time_ms + 50 && playheadMs < c.start_time_ms + dur - 50;
      });
    }
    if (!target) return false;

    const dur = getClipDurationMs(target);
    const offsetInClip = playheadMs - target.start_time_ms;
    if (offsetInClip <= 50 || offsetInClip >= dur - 50) return false;

    get().pushHistorySnapshot();
    const splitPointInAsset = target.trim_start_ms + offsetInClip;

    const leftClip: TimelineClip = {
      ...target,
      trim_end_ms: splitPointInAsset,
      fade_out_ms: Math.min(target.fade_out_ms, offsetInClip),
      fade_in_ms: Math.min(target.fade_in_ms, offsetInClip),
    };
    const rightDur = target.trim_end_ms - splitPointInAsset;
    const rightClip: TimelineClip = {
      ...target,
      clip_id: uid('clip'),
      start_time_ms: playheadMs,
      trim_start_ms: splitPointInAsset,
      fade_in_ms: Math.min(target.fade_in_ms, rightDur),
      fade_out_ms: Math.min(target.fade_out_ms, rightDur),
    };

    set((s) => ({
      project: {
        ...s.project,
        clips: s.project.clips.flatMap((c) =>
          c.clip_id === target!.clip_id ? [leftClip, rightClip] : [c]
        ),
      },
      selectedClipIds: [rightClip.clip_id],
    }));
    return true;
  },

  deleteSelectedClips: (forceRipple = false) => {
    const { selectedClipIds, project, rippleDeleteEnabled } = get();
    if (selectedClipIds.length === 0) return;

    get().pushHistorySnapshot();
    const useRipple = forceRipple || rippleDeleteEnabled;
    let nextClips = project.clips.filter((c) => !selectedClipIds.includes(c.clip_id));

    if (useRipple) {
      const removed = project.clips
        .filter((c) => selectedClipIds.includes(c.clip_id))
        .sort((a, b) => a.start_time_ms - b.start_time_ms);

      for (const rem of removed) {
        const gapMs = getClipDurationMs(rem);
        nextClips = nextClips.map((c) =>
          c.lane === rem.lane && c.start_time_ms > rem.start_time_ms
            ? { ...c, start_time_ms: Math.max(0, c.start_time_ms - gapMs) }
            : c
        );
      }
    }

    set((s) => ({
      project: { ...s.project, clips: nextClips },
      selectedClipIds: [],
    }));
  },

  autoCrossfadeOverlap: () => {
    const { project, selectedClipIds } = get();
    let candidates = project.clips.filter((c) => selectedClipIds.includes(c.clip_id));
    if (candidates.length < 2) {
      // Find first pair of overlapping clips on music tracks
      const musicClips = [...project.clips]
        .filter((c) => c.lane === 1 || c.lane === 2)
        .sort((a, b) => a.start_time_ms - b.start_time_ms);
      for (let i = 0; i < musicClips.length - 1; i++) {
        const a = musicClips[i];
        const b = musicClips[i + 1];
        const aEnd = a.start_time_ms + getClipDurationMs(a);
        if (aEnd > b.start_time_ms) {
          candidates = [a, b];
          break;
        }
      }
    }

    if (candidates.length < 2) {
      return {
        ok: false,
        message: 'Select two overlapping clips (Shift+Click) or overlap two music clips first.',
      };
    }

    const sorted = [...candidates].sort((a, b) => a.start_time_ms - b.start_time_ms);
    const first = sorted[0];
    const second = sorted[1];
    const firstEnd = first.start_time_ms + getClipDurationMs(first);
    const overlapMs = firstEnd - second.start_time_ms;

    if (overlapMs <= 0) {
      return { ok: false, message: 'Selected clips do not overlap.' };
    }

    get().pushHistorySnapshot();
    const fadeMs = Math.min(overlapMs, getClipDurationMs(first), getClipDurationMs(second));

    set((s) => ({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => {
          if (c.clip_id === first.clip_id) {
            return { ...c, fade_out_ms: fadeMs, fade_curve: 'qsin' };
          }
          if (c.clip_id === second.clip_id) {
            return { ...c, fade_in_ms: fadeMs, fade_curve: 'qsin' };
          }
          return c;
        }),
      },
    }));
    return {
      ok: true,
      message: `Applied ${(fadeMs / 1000).toFixed(1)}s equal-power crossfade.`,
    };
  },

  reorderSequence: (fromIndex, toIndex) => {
    const { project } = get();
    const sorted = [...project.clips].sort((a, b) => a.start_time_ms - b.start_time_ms);
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= sorted.length ||
      toIndex >= sorted.length ||
      fromIndex === toIndex
    ) {
      return;
    }

    // Preserve inter-clip gap/overlap offsets from original sequence
    const originalOffsets: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = sorted[i - 1].start_time_ms + getClipDurationMs(sorted[i - 1]);
      originalOffsets.push(sorted[i].start_time_ms - prevEnd);
    }

    get().pushHistorySnapshot();
    const reordered = [...sorted];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);

    let cursorMs = sorted[0]?.start_time_ms ?? 0;
    const updatedMap = new Map<string, number>();
    for (let i = 0; i < reordered.length; i++) {
      const clip = reordered[i];
      if (i > 0) {
        const prev = reordered[i - 1];
        const prevStart = updatedMap.get(prev.clip_id) ?? 0;
        const prevEnd = prevStart + getClipDurationMs(prev);
        const offset = originalOffsets[i - 1] ?? 0;
        cursorMs = Math.max(0, prevEnd + offset);
      }
      updatedMap.set(clip.clip_id, Math.round(cursorMs));
    }

    set((s) => ({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => ({
          ...c,
          start_time_ms: updatedMap.get(c.clip_id) ?? c.start_time_ms,
        })),
      },
    }));
  },

  updateTrack: (lane, patch) => {
    set((s) => ({
      project: {
        ...s.project,
        tracks: s.project.tracks.map((t) => (t.lane === lane ? { ...t, ...patch } : t)),
      },
    }));
  },

  undo: () => {
    const { past, future, project } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    set({
      project: previous,
      past: past.slice(0, -1),
      future: [structuredClone(project), ...future.slice(0, MAX_HISTORY - 1)],
    });
  },

  redo: () => {
    const { past, future, project } = get();
    if (future.length === 0) return;
    const next = future[0];
    set({
      project: next,
      past: [...past, structuredClone(project)],
      future: future.slice(1),
    });
  },
}));
