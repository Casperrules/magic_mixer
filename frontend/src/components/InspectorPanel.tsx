import React from 'react';
import { Sliders } from 'lucide-react';
import { getClipDurationMs, useProjectStore } from '../store/useProjectStore';
import type { FadeCurve } from '../types/timeline';
import { formatTimeMs } from '../utils/time';

const FADE_PRESETS_MS = [0, 2000, 5000, 8000];

export const InspectorPanel: React.FC = () => {
  const project = useProjectStore((s) => s.project);
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds);
  const updateClip = useProjectStore((s) => s.updateClip);

  const selectedClip = project.clips.find((c) => c.clip_id === selectedClipIds[0]);
  const asset = selectedClip
    ? project.media_bin.find((a) => a.asset_id === selectedClip.asset_id)
    : undefined;

  if (!selectedClip) {
    return (
      <aside className="w-full lg:w-72 flex-1 lg:flex-none shrink-0 lg:border-l border-studio-border bg-studio-panel p-4 flex flex-col justify-between overflow-y-auto">
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Sliders className="w-3.5 h-3.5" />
            Clip Inspector
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Click any clip on the timeline to inspect and fine-tune its start offset, trim points,
            fade-in/fade-out curves, and gain.
          </p>
        </div>

        <div className="rounded-lg border border-studio-border bg-studio-surface/50 p-3 space-y-1.5 text-[11px] text-slate-400">
          <div className="font-semibold text-slate-300 mb-1">Shortcuts</div>
          <div className="flex justify-between">
            <span>Play / Pause</span>
            <kbd className="px-1.5 py-0.5 bg-studio-bg rounded border border-studio-border font-mono">
              Space
            </kbd>
          </div>
          <div className="flex justify-between">
            <span>Split at Playhead</span>
            <kbd className="px-1.5 py-0.5 bg-studio-bg rounded border border-studio-border font-mono">
              S
            </kbd>
          </div>
          <div className="flex justify-between">
            <span>Delete (Shift: Ripple)</span>
            <kbd className="px-1.5 py-0.5 bg-studio-bg rounded border border-studio-border font-mono">
              Del
            </kbd>
          </div>
          <div className="flex justify-between">
            <span>Undo / Redo</span>
            <kbd className="px-1.5 py-0.5 bg-studio-bg rounded border border-studio-border font-mono">
              ⌘Z / ⌘⇧Z
            </kbd>
          </div>
        </div>
      </aside>
    );
  }

  const clipDurMs = getClipDurationMs(selectedClip);
  const maxAssetMs = asset?.duration_ms ?? selectedClip.trim_end_ms;

  return (
    <aside className="w-full lg:w-72 flex-1 lg:flex-none shrink-0 lg:border-l border-studio-border bg-studio-panel p-4 overflow-y-auto space-y-5">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
          <Sliders className="w-3.5 h-3.5" />
          Clip Inspector
        </div>
        <div className="text-sm font-semibold text-slate-100 truncate" title={asset?.label}>
          {asset?.label ?? selectedClip.asset_id}
        </div>
        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
          Duration: {formatTimeMs(clipDurMs, true)} · Lane {selectedClip.lane}
        </div>
      </div>

      {/* Lane & Start Time */}
      <div className="space-y-3 border-t border-studio-border pt-3">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Track Lane</label>
          <select
            value={selectedClip.lane}
            onChange={(e) =>
              updateClip(selectedClip.clip_id, { lane: Number(e.target.value) }, true)
            }
            className="w-full bg-studio-surface border border-studio-border rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
          >
            {project.tracks.map((t) => (
              <option key={t.lane} value={t.lane}>
                Lane {t.lane}: {t.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Start Time (ms)</label>
          <input
            type="number"
            min={0}
            step={100}
            value={selectedClip.start_time_ms}
            onChange={(e) =>
              updateClip(
                selectedClip.clip_id,
                { start_time_ms: Math.max(0, Number(e.target.value) || 0) },
                true
              )
            }
            className="w-full bg-studio-surface border border-studio-border rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Trim Start (ms)</label>
            <input
              type="number"
              min={0}
              max={selectedClip.trim_end_ms - 100}
              step={100}
              value={selectedClip.trim_start_ms}
              onChange={(e) =>
                updateClip(
                  selectedClip.clip_id,
                  {
                    trim_start_ms: Math.max(
                      0,
                      Math.min(selectedClip.trim_end_ms - 100, Number(e.target.value) || 0)
                    ),
                  },
                  true
                )
              }
              className="w-full bg-studio-surface border border-studio-border rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Trim End (ms)</label>
            <input
              type="number"
              min={selectedClip.trim_start_ms + 100}
              max={maxAssetMs}
              step={100}
              value={selectedClip.trim_end_ms}
              onChange={(e) =>
                updateClip(
                  selectedClip.clip_id,
                  {
                    trim_end_ms: Math.min(
                      maxAssetMs,
                      Math.max(selectedClip.trim_start_ms + 100, Number(e.target.value) || 0)
                    ),
                  },
                  true
                )
              }
              className="w-full bg-studio-surface border border-studio-border rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>
      </div>

      {/* Fades */}
      <div className="space-y-3 border-t border-studio-border pt-3">
        <div>
          <div className="flex justify-between text-[11px] text-slate-400 mb-1">
            <span>Fade In (ms)</span>
            <span className="font-mono text-cyan-300">{selectedClip.fade_in_ms} ms</span>
          </div>
          <input
            type="range"
            min={0}
            max={clipDurMs}
            step={100}
            value={selectedClip.fade_in_ms}
            onChange={(e) =>
              updateClip(selectedClip.clip_id, { fade_in_ms: Number(e.target.value) }, false)
            }
            className="w-full h-1.5"
          />
          <div className="grid grid-cols-4 gap-1 mt-1.5">
            {FADE_PRESETS_MS.map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => updateClip(selectedClip.clip_id, { fade_in_ms: ms }, true)}
                className={`py-0.5 rounded text-[10px] font-mono border ${
                  selectedClip.fade_in_ms === ms
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                    : 'bg-studio-surface border-studio-border text-slate-400 hover:text-white'
                }`}
              >
                {ms / 1000}s
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex justify-between text-[11px] text-slate-400 mb-1">
            <span>Fade Out (ms)</span>
            <span className="font-mono text-cyan-300">{selectedClip.fade_out_ms} ms</span>
          </div>
          <input
            type="range"
            min={0}
            max={clipDurMs}
            step={100}
            value={selectedClip.fade_out_ms}
            onChange={(e) =>
              updateClip(selectedClip.clip_id, { fade_out_ms: Number(e.target.value) }, false)
            }
            className="w-full h-1.5"
          />
          <div className="grid grid-cols-4 gap-1 mt-1.5">
            {FADE_PRESETS_MS.map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => updateClip(selectedClip.clip_id, { fade_out_ms: ms }, true)}
                className={`py-0.5 rounded text-[10px] font-mono border ${
                  selectedClip.fade_out_ms === ms
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                    : 'bg-studio-surface border-studio-border text-slate-400 hover:text-white'
                }`}
              >
                {ms / 1000}s
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Fade Curve</label>
          <select
            value={selectedClip.fade_curve}
            onChange={(e) =>
              updateClip(selectedClip.clip_id, { fade_curve: e.target.value as FadeCurve }, true)
            }
            className="w-full bg-studio-surface border border-studio-border rounded px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
          >
            <option value="qsin">Equal Power (qsin)</option>
            <option value="linear">Linear</option>
          </select>
        </div>
      </div>

      {/* Volume Gain */}
      <div className="space-y-2 border-t border-studio-border pt-3">
        <div className="flex justify-between text-[11px] text-slate-400">
          <span>Clip Volume Gain</span>
          <span className="font-mono text-indigo-300">{Math.round(selectedClip.gain * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.05}
          value={selectedClip.gain}
          onChange={(e) =>
            updateClip(selectedClip.clip_id, { gain: parseFloat(e.target.value) }, false)
          }
          className="w-full h-1.5"
        />
      </div>
    </aside>
  );
};
