import React from 'react';
import {
  ListOrdered,
  Magnet,
  Pause,
  Play,
  Scissors,
  Square,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getTimelineDurationMs, useProjectStore } from '../store/useProjectStore';
import { formatTimeMs } from '../utils/time';

interface TransportBarProps {
  onTogglePlay: () => void;
  onStop: () => void;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  onTogglePlay,
  onStop,
  onNotify,
}) => {
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const playheadMs = useProjectStore((s) => s.playheadMs);
  const clips = useProjectStore((s) => s.project.clips);
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds);
  const zoomPxPerSec = useProjectStore((s) => s.zoomPxPerSec);
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const rippleDeleteEnabled = useProjectStore((s) => s.rippleDeleteEnabled);
  const sequenceDrawerOpen = useProjectStore((s) => s.sequenceDrawerOpen);

  const setZoomPxPerSec = useProjectStore((s) => s.setZoomPxPerSec);
  const setSnapEnabled = useProjectStore((s) => s.setSnapEnabled);
  const setRippleDeleteEnabled = useProjectStore((s) => s.setRippleDeleteEnabled);
  const setSequenceDrawerOpen = useProjectStore((s) => s.setSequenceDrawerOpen);
  const splitClipAtPlayhead = useProjectStore((s) => s.splitClipAtPlayhead);
  const deleteSelectedClips = useProjectStore((s) => s.deleteSelectedClips);

  const totalMs = getTimelineDurationMs(clips);

  const handleSplit = () => {
    const ok = splitClipAtPlayhead();
    if (!ok) {
      onNotify('Move playhead inside a clip to split it (S)', 'error');
    }
  };

  return (
    <div className="min-h-12 shrink-0 border-t border-studio-border bg-studio-panel px-2.5 md:px-4 py-1.5 md:py-0 flex flex-wrap items-center justify-between gap-2">
      {/* Left: Transport Controls */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          title="Play / Pause (Space)"
          className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center transition"
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>
        <button
          type="button"
          onClick={onStop}
          title="Stop & Rewind"
          className="w-8 h-8 rounded bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-200 flex items-center justify-center transition"
        >
          <Square className="w-3.5 h-3.5" />
        </button>

        <div className="ml-2 font-mono text-xs bg-studio-bg border border-studio-border rounded px-2.5 py-1 text-slate-200">
          <span className="text-cyan-400">{formatTimeMs(playheadMs, true)}</span>
          <span className="text-slate-500 mx-1">/</span>
          <span className="text-slate-400">{formatTimeMs(totalMs, true)}</span>
        </div>
      </div>

      {/* Center: Editing Tools */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleSplit}
          title="Split Clip at Playhead (S)"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-200 transition"
        >
          <Scissors className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Split</span>
        </button>

        <button
          type="button"
          onClick={() => deleteSelectedClips(false)}
          disabled={selectedClipIds.length === 0}
          title="Delete Selected Clip (Del / Shift+Del for Ripple)"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-rose-500/20 hover:border-rose-500/50 hover:text-rose-300 border border-studio-border text-slate-200 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Delete</span>
        </button>

        <button
          type="button"
          onClick={() => setRippleDeleteEnabled(!rippleDeleteEnabled)}
          title="Ripple Delete: shift subsequent clips left when deleting"
          className={`px-2.5 py-1.5 rounded text-xs font-medium border transition ${
            rippleDeleteEnabled
              ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
              : 'bg-studio-surface border-studio-border text-slate-400 hover:text-slate-200'
          }`}
        >
          Ripple
        </button>

        <button
          type="button"
          onClick={() => setSnapEnabled(!snapEnabled)}
          title="Toggle Magnetic Snap"
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border transition ${
            snapEnabled
              ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
              : 'bg-studio-surface border-studio-border text-slate-400 hover:text-slate-200'
          }`}
        >
          <Magnet className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Snap</span>
        </button>

        <button
          type="button"
          onClick={() => setSequenceDrawerOpen(!sequenceDrawerOpen)}
          title="Open Sequence Reorder Drawer"
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border transition ${
            sequenceDrawerOpen
              ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
              : 'bg-studio-surface border-studio-border text-slate-300 hover:text-white'
          }`}
        >
          <ListOrdered className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Sequence</span>
        </button>
      </div>

      {/* Right: Zoom */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setZoomPxPerSec(zoomPxPerSec - 6)}
          title="Zoom Out"
          className="p-1.5 rounded bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-300"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <input
          type="range"
          min={4}
          max={140}
          value={zoomPxPerSec}
          onChange={(e) => setZoomPxPerSec(Number(e.target.value))}
          className="w-20 h-1.5 hidden sm:block"
        />
        <button
          type="button"
          onClick={() => setZoomPxPerSec(zoomPxPerSec + 6)}
          title="Zoom In"
          className="p-1.5 rounded bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-300"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
