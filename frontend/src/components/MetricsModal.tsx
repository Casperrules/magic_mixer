import React, { useEffect, useState } from 'react';
import { BarChart3, Loader2, RefreshCw, X } from 'lucide-react';
import { apiClient } from '../api/client';
import type { UsageMetrics } from '../types/timeline';
import { formatTimeMs } from '../utils/time';

interface MetricsModalProps {
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const MetricsModal: React.FC<MetricsModalProps> = ({ onClose }) => {
  const [metrics, setMetrics] = useState<UsageMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.metrics();
      setMetrics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load metrics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-xl border border-studio-border bg-studio-panel shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-studio-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <BarChart3 className="w-4 h-4 text-cyan-400" />
            App Metrics & Usage Info
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="p-1.5 rounded bg-studio-surface hover:bg-slate-700 text-slate-300"
              title="Refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded bg-studio-surface hover:bg-slate-700 text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {loading && !metrics ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
            </div>
          ) : error ? (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-lg p-3">
              {error}
            </div>
          ) : (
            metrics && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-studio-border bg-studio-surface p-3">
                    <div className="text-[11px] text-slate-400">Registered Users</div>
                    <div className="text-xl font-bold font-mono text-slate-100 mt-0.5">
                      {metrics.users_count}
                    </div>
                  </div>
                  <div className="rounded-lg border border-studio-border bg-studio-surface p-3">
                    <div className="text-[11px] text-slate-400">Media Assets</div>
                    <div className="text-xl font-bold font-mono text-indigo-300 mt-0.5">
                      {metrics.media_assets_count}
                    </div>
                  </div>
                  <div className="rounded-lg border border-studio-border bg-studio-surface p-3">
                    <div className="text-[11px] text-slate-400">Total Audio</div>
                    <div className="text-xl font-bold font-mono text-cyan-300 mt-0.5">
                      {formatTimeMs(metrics.total_media_duration_ms)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-studio-border bg-studio-surface p-3">
                    <div className="text-[11px] text-slate-400">Data Exported</div>
                    <div className="text-xl font-bold font-mono text-emerald-300 mt-0.5">
                      {formatBytes(metrics.counters.bytes_exported)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-center">
                  {[
                    ['Logins', metrics.counters.logins],
                    ['URL Ingests', metrics.counters.url_ingests],
                    ['Uploads', metrics.counters.file_uploads],
                    ['Exports', metrics.counters.exports_generated],
                    ['Downloads', metrics.counters.exports_downloaded],
                  ].map(([label, val]) => (
                    <div
                      key={String(label)}
                      className="rounded border border-studio-border bg-studio-bg px-2 py-2"
                    >
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">
                        {label}
                      </div>
                      <div className="text-sm font-mono font-semibold text-slate-100 mt-0.5">
                        {val}
                      </div>
                    </div>
                  ))}
                </div>

                {metrics.user_stats && metrics.user_stats.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                      Users Breakdown ({metrics.user_stats.length})
                    </div>
                    <div className="rounded-lg border border-studio-border bg-studio-bg overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-studio-border text-[10px] uppercase text-slate-400 bg-studio-surface/60">
                          <tr>
                            <th className="px-3 py-2">User</th>
                            <th className="px-3 py-2">Role</th>
                            <th className="px-3 py-2 text-right">Assets</th>
                            <th className="px-3 py-2 text-right">Actions</th>
                            <th className="px-3 py-2 text-right">Last Login</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-studio-border">
                          {metrics.user_stats.map((u) => (
                            <tr key={u.id} className="hover:bg-studio-surface/40">
                              <td className="px-3 py-2 font-mono text-slate-100">@{u.username}</td>
                              <td className="px-3 py-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                    u.role === 'admin'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-slate-700 text-slate-300'
                                  }`}
                                >
                                  {u.role}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-indigo-300">
                                {u.assets_count}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-cyan-300">
                                {u.actions_count}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-400">
                                {u.last_login_at
                                  ? new Date(u.last_login_at).toLocaleString()
                                  : 'Never'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                    Recent Activity (Audit Log)
                  </div>
                  <div className="rounded-lg border border-studio-border bg-studio-bg divide-y divide-studio-border max-h-56 overflow-y-auto">
                    {metrics.recent_events.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">
                        No activity recorded yet.
                      </div>
                    ) : (
                      metrics.recent_events.map((ev) => (
                        <div
                          key={ev.id}
                          className="px-3 py-2 flex items-center justify-between text-xs gap-3"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-studio-surface font-mono text-[10px] text-cyan-300 shrink-0">
                              {ev.event_type}
                            </span>
                            <span className="text-slate-200 truncate">{ev.detail}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 font-mono">
                            {ev.username && <span>@{ev.username}</span>}
                            <span>{new Date(ev.created_at).toLocaleTimeString()}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
};
