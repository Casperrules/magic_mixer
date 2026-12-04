import React from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { getClipDurationMs, useProjectStore } from '../store/useProjectStore';
import { formatTimeMs } from '../utils/time';

export const SequenceDrawer: React.FC = () => {
  const open = useProjectStore((s) => s.sequenceDrawerOpen);
  const project = useProjectStore((s) => s.project);
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds);
  const setSequenceDrawerOpen = useProjectStore((s) => s.setSequenceDrawerOpen);
  const selectClip = useProjectStore((s) => s.selectClip);
  const reorderSequence = useProjectStore((s) => s.reorderSequence);

  if (!open) return null;

  const sorted = [...project.clips].sort((a, b) => a.start_time_ms - b.start_time_ms);
  const assetMap = new Map(project.media_bin.map((a) => [a.asset_id, a]));

  return (
    <div className="h-48 shrink-0 border-t border-studio-border bg-studio-panel flex flex-col">
      <div className="h-8 px-4 border-b border-studio-border flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Sequence Reorder Drawer ({sorted.length} clips)
        </span>
        <button
          type="button"
          onClick={() => setSequenceDrawerOpen(false)}
          className="text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {sorted.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-6">
            No clips on timeline yet.
          </div>
        ) : (
          sorted.map((clip, idx) => {
            const asset = assetMap.get(clip.asset_id);
            const durMs = getClipDurationMs(clip);
            const isSelected = selectedClipIds.includes(clip.clip_id);
            return (
              <div
                key={clip.clip_id}
                onClick={() => selectClip(clip.clip_id)}
                className={`flex items-center justify-between px-3 py-1.5 rounded border text-xs cursor-pointer transition ${
                  isSelected
                    ? 'bg-indigo-500/15 border-indigo-500/50 text-white'
                    : 'bg-studio-surface/60 border-studio-border text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono text-[11px] text-slate-500 w-5">#{idx + 1}</span>
                  <span className="px-1.5 py-0.5 rounded bg-studio-bg text-[10px] text-slate-400">
                    Lane {clip.lane}
                  </span>
                  <span className="truncate font-medium">{asset?.label ?? clip.asset_id}</span>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono text-[11px] text-slate-400">
                    {formatTimeMs(clip.start_time_ms, true)} ({formatTimeMs(durMs, true)})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        reorderSequence(idx, idx - 1);
                      }}
                      className="p-1 rounded bg-studio-bg hover:bg-slate-700 disabled:opacity-30"
                      title="Move Earlier"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sorted.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        reorderSequence(idx, idx + 1);
                      }}
                      className="p-1 rounded bg-studio-bg hover:bg-slate-700 disabled:opacity-30"
                      title="Move Later"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
