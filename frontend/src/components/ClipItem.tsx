import React, { useEffect, useRef, useState } from 'react';
import { getAssetPeaks } from '../audio/waveformCache';
import { getClipDurationMs, useProjectStore } from '../store/useProjectStore';
import type { MediaAsset, TimelineClip } from '../types/timeline';
import { formatTimeMs } from '../utils/time';

interface ClipItemProps {
  clip: TimelineClip;
  asset: MediaAsset | undefined;
  laneHeight: number;
  zoomPxPerSec: number;
  isSelected: boolean;
  laneRole: 'music' | 'dialogue';
  allClips: TimelineClip[];
  playheadMs: number;
  snapEnabled: boolean;
  trackTops: number[];
}

export const ClipItem: React.FC<ClipItemProps> = ({
  clip,
  asset,
  laneHeight,
  zoomPxPerSec,
  isSelected,
  laneRole,
  allClips,
  playheadMs,
  snapEnabled,
  trackTops,
}) => {
  const selectClip = useProjectStore((s) => s.selectClip);
  const updateClip = useProjectStore((s) => s.updateClip);
  const pushHistorySnapshot = useProjectStore((s) => s.pushHistorySnapshot);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);

  const durationMs = getClipDurationMs(clip);
  const leftPx = (clip.start_time_ms / 1000) * zoomPxPerSec;
  const widthPx = Math.max(24, (durationMs / 1000) * zoomPxPerSec);

  useEffect(() => {
    let cancelled = false;
    getAssetPeaks(clip.asset_id, 100)
      .then((p) => {
        if (!cancelled) setPeaks(p);
      })
      .catch(() => {
        // ignore decode errors during transient load
      });
    return () => {
      cancelled = true;
    };
  }, [clip.asset_id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(widthPx));
    const h = Math.max(1, laneHeight - 28);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const peaksPerSec = 100;
    const startIdx = Math.floor((clip.trim_start_ms / 1000) * peaksPerSec);
    const endIdx = Math.min(peaks.length, Math.ceil((clip.trim_end_ms / 1000) * peaksPerSec));
    const sliceLen = Math.max(1, endIdx - startIdx);

    ctx.fillStyle = laneRole === 'dialogue' ? 'rgba(251, 191, 36, 0.85)' : 'rgba(129, 140, 248, 0.85)';
    const midY = h / 2;

    for (let x = 0; x < w; x += 2) {
      const pStart = startIdx + Math.floor((x / w) * sliceLen);
      const pEnd = Math.min(endIdx, startIdx + Math.ceil(((x + 2) / w) * sliceLen));
      let peak = 0;
      for (let i = pStart; i < pEnd; i++) {
        if (peaks[i] > peak) peak = peaks[i];
      }
      const barH = Math.max(2, peak * (h - 6) * Math.min(1.5, clip.gain));
      ctx.fillRect(x, midY - barH / 2, 1.5, barH);
    }
  }, [peaks, widthPx, laneHeight, clip.trim_start_ms, clip.trim_end_ms, clip.gain, laneRole]);

  const computeSnappedStart = (rawStartMs: number, selfDurMs: number): number => {
    const clamped = Math.max(0, rawStartMs);
    if (!snapEnabled) return Math.round(clamped);

    const snapThresholdMs = Math.max(150, (10 / zoomPxPerSec) * 1000);
    const targets: number[] = [0, playheadMs];

    // 1-second grid snap
    const nearestSec = Math.round(clamped / 1000) * 1000;
    targets.push(nearestSec);

    // Other clip edges
    for (const other of allClips) {
      if (other.clip_id === clip.clip_id) continue;
      targets.push(other.start_time_ms);
      targets.push(other.start_time_ms + getClipDurationMs(other));
    }

    let best = clamped;
    let bestDist = snapThresholdMs;

    for (const t of targets) {
      const dStart = Math.abs(clamped - t);
      if (dStart < bestDist) {
        bestDist = dStart;
        best = t;
      }
      const dEnd = Math.abs(clamped + selfDurMs - t);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        best = Math.max(0, t - selfDurMs);
      }
    }
    return Math.round(best);
  };

  const handleMoveStart = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    selectClip(clip.clip_id, e.shiftKey);

    const startX = e.clientX;
    const startY = e.clientY;
    const origStartMs = clip.start_time_ms;
    const origLane = clip.lane;
    let historyPushed = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!historyPushed && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
        pushHistorySnapshot();
        historyPushed = true;
      }
      if (!historyPushed) return;

      const deltaMs = (dx / zoomPxPerSec) * 1000;
      const snappedStart = computeSnappedStart(origStartMs + deltaMs, durationMs);

      const laneDelta = Math.round(dy / (laneHeight + 8));
      const nextLane = Math.min(Math.max(1, origLane + laneDelta), trackTops.length || 3);

      updateClip(clip.clip_id, { start_time_ms: snappedStart, lane: nextLane }, false);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleTrimLeft = (e: React.MouseEvent) => {
    e.stopPropagation();
    pushHistorySnapshot();
    const startX = e.clientX;
    const origStart = clip.start_time_ms;
    const origTrimStart = clip.trim_start_ms;
    const origTrimEnd = clip.trim_end_ms;

    const onMove = (ev: MouseEvent) => {
      const deltaMs = ((ev.clientX - startX) / zoomPxPerSec) * 1000;
      const minDelta = -Math.min(origTrimStart, origStart);
      const maxDelta = origTrimEnd - origTrimStart - 200;
      const clampedDelta = Math.round(Math.max(minDelta, Math.min(maxDelta, deltaMs)));
      updateClip(
        clip.clip_id,
        {
          start_time_ms: origStart + clampedDelta,
          trim_start_ms: origTrimStart + clampedDelta,
        },
        false
      );
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleTrimRight = (e: React.MouseEvent) => {
    e.stopPropagation();
    pushHistorySnapshot();
    const startX = e.clientX;
    const origTrimEnd = clip.trim_end_ms;
    const maxEnd = asset?.duration_ms ?? origTrimEnd;

    const onMove = (ev: MouseEvent) => {
      const deltaMs = ((ev.clientX - startX) / zoomPxPerSec) * 1000;
      const nextEnd = Math.round(
        Math.max(clip.trim_start_ms + 200, Math.min(maxEnd, origTrimEnd + deltaMs))
      );
      updateClip(clip.clip_id, { trim_end_ms: nextEnd }, false);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleFadeDrag = (side: 'in' | 'out', e: React.MouseEvent) => {
    e.stopPropagation();
    pushHistorySnapshot();
    const startX = e.clientX;
    const origFade = side === 'in' ? clip.fade_in_ms : clip.fade_out_ms;

    const onMove = (ev: MouseEvent) => {
      const deltaMs = ((ev.clientX - startX) / zoomPxPerSec) * 1000;
      const nextFade =
        side === 'in'
          ? Math.round(Math.max(0, Math.min(durationMs, origFade + deltaMs)))
          : Math.round(Math.max(0, Math.min(durationMs, origFade - deltaMs)));
      updateClip(
        clip.clip_id,
        side === 'in' ? { fade_in_ms: nextFade } : { fade_out_ms: nextFade },
        false
      );
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const fadeInPx = Math.min(widthPx, (clip.fade_in_ms / 1000) * zoomPxPerSec);
  const fadeOutPx = Math.min(widthPx, (clip.fade_out_ms / 1000) * zoomPxPerSec);

  const baseColor =
    laneRole === 'dialogue'
      ? 'bg-amber-950/70 border-amber-500/60'
      : 'bg-indigo-950/70 border-indigo-500/60';

  return (
    <div
      onMouseDown={handleMoveStart}
      style={{
        left: `${leftPx}px`,
        width: `${widthPx}px`,
        height: `${laneHeight - 8}px`,
        top: '4px',
      }}
      className={`absolute rounded-md border select-none cursor-grab active:cursor-grabbing overflow-hidden group transition-shadow ${baseColor} ${
        isSelected ? 'ring-2 ring-cyan-400 border-cyan-400 shadow-lg shadow-cyan-500/10 z-10' : 'hover:border-slate-400'
      }`}
    >
      {/* Clip Header */}
      <div className="h-5 px-2 flex items-center justify-between text-[10px] font-medium bg-black/30 border-b border-white/10 pointer-events-none">
        <span className="truncate text-slate-100">{asset?.label ?? clip.asset_id}</span>
        <span className="font-mono text-slate-400 ml-1 shrink-0">{formatTimeMs(durationMs, true)}</span>
      </div>

      {/* Waveform Canvas */}
      <div className="relative w-full h-[calc(100%-20px)] pointer-events-none">
        <canvas ref={canvasRef} className="block" />

        {/* Fade-in wedge */}
        {fadeInPx > 1 && (
          <svg
            className="absolute top-0 left-0 h-full"
            width={fadeInPx}
            viewBox={`0 0 ${fadeInPx} 100`}
            preserveAspectRatio="none"
          >
            <polygon
              points={`0,0 ${fadeInPx},0 0,100`}
              fill="rgba(15, 23, 42, 0.55)"
            />
            <line
              x1="0"
              y1="100"
              x2={fadeInPx}
              y2="0"
              stroke="#22d3ee"
              strokeWidth="1.5"
            />
          </svg>
        )}

        {/* Fade-out wedge */}
        {fadeOutPx > 1 && (
          <svg
            className="absolute top-0 right-0 h-full"
            width={fadeOutPx}
            viewBox={`0 0 ${fadeOutPx} 100`}
            preserveAspectRatio="none"
          >
            <polygon
              points={`0,0 ${fadeOutPx},0 ${fadeOutPx},100`}
              fill="rgba(15, 23, 42, 0.55)"
            />
            <line
              x1="0"
              y1="0"
              x2={fadeOutPx}
              y2="100"
              stroke="#22d3ee"
              strokeWidth="1.5"
            />
          </svg>
        )}
      </div>

      {/* Left & Right Trim Handles */}
      <div
        onMouseDown={handleTrimLeft}
        title="Drag to trim start"
        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-cyan-400/70 transition"
      />
      <div
        onMouseDown={handleTrimRight}
        title="Drag to trim end"
        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-cyan-400/70 transition"
      />

      {/* Top-corner Fade Handles */}
      <div
        onMouseDown={(e) => handleFadeDrag('in', e)}
        style={{ left: `${Math.max(2, fadeInPx - 4)}px` }}
        title={`Fade In: ${clip.fade_in_ms}ms (drag to adjust)`}
        className="absolute top-5 w-2.5 h-2.5 rounded-full bg-cyan-400 border border-slate-900 cursor-ew-resize opacity-0 group-hover:opacity-100 transition z-20"
      />
      <div
        onMouseDown={(e) => handleFadeDrag('out', e)}
        style={{ right: `${Math.max(2, fadeOutPx - 4)}px` }}
        title={`Fade Out: ${clip.fade_out_ms}ms (drag to adjust)`}
        className="absolute top-5 w-2.5 h-2.5 rounded-full bg-cyan-400 border border-slate-900 cursor-ew-resize opacity-0 group-hover:opacity-100 transition z-20"
      />
    </div>
  );
};
