import React, { useState } from 'react';
import {
  BarChart3,
  Download,
  Loader2,
  LogOut,
  Redo2,
  Save,
  Sparkles,
  Undo2,
  Volume2,
  Waves,
} from 'lucide-react';
import { apiClient, PaymentRequiredError } from '../api/client';
import { useProjectStore } from '../store/useProjectStore';
import type { AuthUser, HealthResponse } from '../types/timeline';

interface TopBarProps {
  health: HealthResponse | null;
  currentUser: AuthUser | null;
  onOpenMetrics: () => void;
  onPaywall: (info: { message: string; amountCents: number; currency: string; filename: string }) => void;
  onLogout: () => void;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  health,
  currentUser,
  onOpenMetrics,
  onPaywall,
  onLogout,
  onNotify,
}) => {
  const project = useProjectStore((s) => s.project);
  const pastCount = useProjectStore((s) => s.past.length);
  const futureCount = useProjectStore((s) => s.future.length);
  const setTitle = useProjectStore((s) => s.setTitle);
  const setExportFormat = useProjectStore((s) => s.setExportFormat);
  const setAutoDuck = useProjectStore((s) => s.setAutoDuck);
  const autoCrossfadeOverlap = useProjectStore((s) => s.autoCrossfadeOverlap);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiClient.saveProject(project);
      onNotify('Project saved to workspace/project.json');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await apiClient.exportMixtape(project);
      onNotify(`Exported ${res.filename} — attempting download...`);
      await apiClient.downloadExport(res.download_url, res.filename);
    } catch (err) {
      if (err instanceof PaymentRequiredError) {
        onPaywall({
          message: err.message,
          amountCents: err.amountCents,
          currency: err.currency,
          filename: err.filename,
        });
      } else {
        onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
      }
    } finally {
      setExporting(false);
    }
  };

  const handleAutoCrossfade = () => {
    const result = autoCrossfadeOverlap();
    onNotify(result.message, result.ok ? 'info' : 'error');
  };

  const healthOk = health?.status === 'ok';

  return (
    <header className="min-h-14 shrink-0 border-b border-studio-border bg-studio-panel px-3 md:px-4 py-2 md:py-0 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 md:gap-3 min-w-0">
        <div className="flex items-center gap-1.5 text-indigo-400 font-semibold tracking-tight shrink-0">
          <Waves className="w-5 h-5" />
          <span className="hidden sm:inline text-sm">Mixtape Studio</span>
        </div>

        <div className="h-5 w-px bg-studio-border hidden sm:block" />

        <input
          type="text"
          value={project.title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Project Title"
          className="bg-studio-surface/70 border border-studio-border rounded px-2 py-1 text-xs md:text-sm font-medium text-slate-100 focus:outline-none focus:border-indigo-500 w-32 sm:w-48 md:w-56 truncate"
        />

        <div
          title={
            health
              ? Object.entries(health.tools)
                  .map(([k, v]) => `${k}: ${v ?? 'MISSING'}`)
                  .join('\n')
              : 'Checking local binaries...'
          }
          className={`hidden md:flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full border ${
            healthOk
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              healthOk ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          {health ? (healthOk ? 'Local Tools Ready' : 'Missing Binary') : 'Connecting...'}
        </div>
      </div>

      <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
        <div className="hidden sm:flex items-center border border-studio-border rounded bg-studio-surface">
          <button
            type="button"
            onClick={undo}
            disabled={pastCount === 0}
            title="Undo (Cmd+Z)"
            className="p-1.5 text-slate-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-studio-border" />
          <button
            type="button"
            onClick={redo}
            disabled={futureCount === 0}
            title="Redo (Cmd+Shift+Z)"
            className="p-1.5 text-slate-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleAutoCrossfade}
          title="Set equal-power crossfade on two overlapping clips"
          className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-slate-700/70 border border-studio-border text-cyan-300 transition"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Auto-Crossfade
        </button>

        <button
          type="button"
          onClick={() => setAutoDuck(!project.auto_duck_dialogues)}
          title="Automatically lower music by -10 dB when dialogue plays"
          className={`flex items-center gap-1 px-2 py-1.5 rounded text-xs font-medium border transition ${
            project.auto_duck_dialogues
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              : 'bg-studio-surface border-studio-border text-slate-400 hover:text-slate-200'
          }`}
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Auto-Duck</span>
        </button>

        {currentUser?.role === 'admin' && (
          <button
            type="button"
            onClick={onOpenMetrics}
            title="View Admin Metrics & Usage"
            className="flex items-center gap-1.5 px-2 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-slate-700/70 border border-studio-border text-slate-200 transition"
          >
            <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden xl:inline">Metrics</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-1 px-2 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-slate-700/70 border border-studio-border text-slate-200 transition disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">Save</span>
        </button>

        <div className="flex items-center rounded overflow-hidden border border-indigo-500/50">
          <select
            aria-label="Export Format"
            value={project.export_format}
            onChange={(e) => setExportFormat(e.target.value as 'mp3' | 'wav')}
            className="bg-studio-surface text-xs font-medium text-slate-200 px-1.5 md:px-2 py-1.5 focus:outline-none border-r border-indigo-500/30"
          >
            <option value="mp3">.mp3</option>
            <option value="wav">.wav</option>
          </select>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || project.clips.length === 0}
            className="flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Export Mixtape</span>
            <span className="sm:hidden">Export</span>
          </button>
        </div>

        {currentUser && (
          <div className="flex items-center gap-1.5 pl-1 border-l border-studio-border">
            <span className="hidden lg:inline text-xs font-mono text-slate-300">
              @{currentUser.username}
            </span>
            {currentUser.role === 'admin' && (
              <span className="hidden lg:inline text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Admin
              </span>
            )}
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              className="p-1.5 rounded bg-studio-surface hover:bg-rose-500/20 border border-studio-border text-slate-300 hover:text-rose-300 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
