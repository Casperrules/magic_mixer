import React, { useRef } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { getTimelineDurationMs, useProjectStore } from '../store/useProjectStore';
import { formatTimeMs } from '../utils/time';
import { ClipItem } from './ClipItem';

const LANE_HEIGHT = 96;

export const TimelineCanvas: React.FC = () => {
  const project = useProjectStore((s) => s.project);
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds);
  const playheadMs = useProjectStore((s) => s.playheadMs);
  const zoomPxPerSec = useProjectStore((s) => s.zoomPxPerSec);
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const setPlayheadMs = useProjectStore((s) => s.setPlayheadMs);
  const selectClip = useProjectStore((s) => s.selectClip);
  const updateTrack = useProjectStore((s) => s.updateTrack);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const totalClipsMs = getTimelineDurationMs(project.clips);
  const totalDisplaySec = Math.max(60, Math.ceil(totalClipsMs / 1000) + 30);
  const canvasWidthPx = totalDisplaySec * zoomPxPerSec;

  const assetMap = new Map(project.media_bin.map((a) => [a.asset_id, a]));
  const trackTops = project.tracks.map((_, idx) => idx * LANE_HEIGHT);

  const handleScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const updateFromClientX = (clientX: number) => {
      const x = Math.max(0, clientX - rect.left);
      const ms = (x / zoomPxPerSec) * 1000;
      setPlayheadMs(ms);
    };
    updateFromClientX(e.clientX);

    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Determine ruler tick interval based on zoom
  const tickStepSec = zoomPxPerSec >= 40 ? 2 : zoomPxPerSec >= 15 ? 5 : 10;
  const ticks: number[] = [];
  for (let s = 0; s <= totalDisplaySec; s += tickStepSec) {
    ticks.push(s);
  }

  const playheadX = (playheadMs / 1000) * zoomPxPerSec;

  return (
    <div className="flex-1 flex overflow-hidden bg-studio-bg relative">
      {/* Left Track Headers */}
      <div className="w-36 lg:w-52 shrink-0 border-r border-studio-border bg-studio-panel flex flex-col z-20">
        <div className="h-8 border-b border-studio-border px-3 flex items-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Tracks
        </div>
        <div className="flex-1 overflow-hidden">
          {project.tracks.map((track) => (
            <div
              key={track.lane}
              style={{ height: `${LANE_HEIGHT}px` }}
              className="border-b border-studio-border p-2.5 flex flex-col justify-between bg-studio-panel"
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-xs font-semibold truncate ${
                    track.role === 'dialogue' ? 'text-amber-300' : 'text-indigo-300'
                  }`}
                >
                  {track.lane}. {track.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => updateTrack(track.lane, { muted: !track.muted })}
                    title="Mute Track (M)"
                    className={`w-6 h-5 rounded text-[10px] font-bold border transition ${
                      track.muted
                        ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                        : 'bg-studio-surface border-studio-border text-slate-400 hover:text-white'
                    }`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    onClick={() => updateTrack(track.lane, { solo: !track.solo })}
                    title="Solo Track"
                    className={`w-6 h-5 rounded text-[10px] font-bold border transition ${
                      track.solo
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-studio-surface border-studio-border text-slate-400 hover:text-white'
                    }`}
                  >
                    S
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {track.muted ? (
                  <VolumeX className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={track.gain}
                  onChange={(e) => updateTrack(track.lane, { gain: parseFloat(e.target.value) })}
                  className="w-full h-1.5"
                />
                <span className="text-[10px] font-mono text-slate-400 w-9 text-right">
                  {Math.round(track.gain * 100)}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Scrollable Timeline Ruler + Lanes */}
      <div ref={scrollContainerRef} className="flex-1 overflow-auto relative">
        <div style={{ width: `${canvasWidthPx}px` }} className="relative min-h-full">
          {/* Time Ruler */}
          <div
            onPointerDown={handleScrub}
            className="h-8 sticky top-0 z-20 bg-studio-surface border-b border-studio-border cursor-pointer select-none touch-none"
          >
            {ticks.map((sec) => (
              <div
                key={sec}
                style={{ left: `${sec * zoomPxPerSec}px` }}
                className="absolute top-0 bottom-0 border-l border-slate-600/60 pl-1 text-[10px] font-mono text-slate-400 flex items-center"
              >
                {formatTimeMs(sec * 1000)}
              </div>
            ))}
          </div>

          {/* Track Lanes */}
          <div
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                selectClip(null);
              }
            }}
            className="relative"
          >
            {project.tracks.map((track) => {
              const laneClips = project.clips.filter((c) => c.lane === track.lane);
              return (
                <div
                  key={track.lane}
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget) {
                      selectClip(null);
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ms = ((e.clientX - rect.left) / zoomPxPerSec) * 1000;
                      setPlayheadMs(ms);
                    }
                  }}
                  style={{ height: `${LANE_HEIGHT}px` }}
                  className={`relative border-b border-studio-border ${
                    track.lane % 2 === 0 ? 'bg-studio-bg' : 'bg-studio-panel/40'
                  }`}
                >
                  {/* Subtle 1s grid lines when zoomed in */}
                  {laneClips.map((clip) => (
                    <ClipItem
                      key={clip.clip_id}
                      clip={clip}
                      asset={assetMap.get(clip.asset_id)}
                      laneHeight={LANE_HEIGHT}
                      zoomPxPerSec={zoomPxPerSec}
                      isSelected={selectedClipIds.includes(clip.clip_id)}
                      laneRole={track.role}
                      allClips={project.clips}
                      playheadMs={playheadMs}
                      snapEnabled={snapEnabled}
                      trackTops={trackTops}
                    />
                  ))}
                </div>
              );
            })}
          </div>

          {/* Playhead Line */}
          <div
            style={{ left: `${playheadX}px` }}
            className="absolute top-0 bottom-0 w-px bg-rose-500 pointer-events-none z-30"
          >
            <div className="w-3 h-3 -ml-1.5 bg-rose-500 rotate-45 -mt-1 rounded-xs" />
          </div>
        </div>
      </div>
    </div>
  );
};
