import React, { useRef, useState } from 'react';
import {
  Link2,
  Loader2,
  Mic,
  Music,
  Plus,
  Square,
  Trash2,
  Upload,
  ListPlus,
  MessageSquare,
  X,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { useProjectStore } from '../store/useProjectStore';
import type { AuthUser, HealthResponse } from '../types/timeline';
import { formatTimeMs } from '../utils/time';

interface MediaBinSidebarProps {
  currentUser: AuthUser | null;
  health: HealthResponse | null;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

interface UrlEntry {
  id: string;
  url: string;
  label: string;
  tag: 'Song' | 'Dialogue';
}

const createEmptyUrlEntry = (): UrlEntry => ({
  id: `url_${Math.random().toString(36).slice(2, 9)}`,
  url: '',
  label: '',
  tag: 'Song',
});

export const MediaBinSidebar: React.FC<MediaBinSidebarProps> = ({
  currentUser,
  health,
  onNotify,
}) => {
  const mediaBin = useProjectStore((s) => s.project.media_bin);
  const addMediaAsset = useProjectStore((s) => s.addMediaAsset);
  const removeMediaAsset = useProjectStore((s) => s.removeMediaAsset);
  const addClipToTimeline = useProjectStore((s) => s.addClipToTimeline);
  const appendAssetToSequence = useProjectStore((s) => s.appendAssetToSequence);

  const [urlEntries, setUrlEntries] = useState<UrlEntry[]>([createEmptyUrlEntry()]);
  const [fetchingProgress, setFetchingProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [limitWarningAcked, setLimitWarningAcked] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const freeLimit = health?.free_audio_limit ?? 3;
  const isAdmin = currentUser?.role === 'admin';

  const guardFreeLimit = (incomingCount: number, action: () => void) => {
    if (isAdmin || limitWarningAcked || mediaBin.length + incomingCount <= freeLimit) {
      action();
      return;
    }
    setPendingAction(() => action);
  };

  const updateUrlEntry = (id: string, patch: Partial<UrlEntry>) => {
    setUrlEntries((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const addUrlEntry = () => {
    setUrlEntries((prev) => [...prev, createEmptyUrlEntry()]);
  };

  const removeUrlEntry = (id: string) => {
    setUrlEntries((prev) => (prev.length > 1 ? prev.filter((e) => e.id !== id) : prev));
  };

  const executeFetchUrls = async (validEntries: UrlEntry[]) => {
    const failedEntries: UrlEntry[] = [];
    let successCount = 0;

    for (let i = 0; i < validEntries.length; i++) {
      const entry = validEntries[i];
      setFetchingProgress({ current: i + 1, total: validEntries.length });
      try {
        const asset = await apiClient.ingestUrl(
          entry.url.trim(),
          entry.label.trim() || undefined,
          entry.tag
        );
        addMediaAsset(asset);
        successCount++;
        onNotify(`Fetched "${asset.label}" (${formatTimeMs(asset.duration_ms)})`);
      } catch (err) {
        failedEntries.push(entry);
        onNotify(err instanceof Error ? err.message : `Failed to fetch ${entry.url}`, 'error');
      }
    }

    setFetchingProgress(null);
    if (failedEntries.length > 0) {
      setUrlEntries(failedEntries);
    } else if (successCount > 0) {
      setUrlEntries([createEmptyUrlEntry()]);
    }
  };

  const handleFetchUrls = (e: React.FormEvent) => {
    e.preventDefault();
    const validEntries = urlEntries.filter((entry) => entry.url.trim().length > 0);
    if (validEntries.length === 0) return;
    guardFreeLimit(validEntries.length, () => {
      void executeFetchUrls(validEntries);
    });
  };

  const executeFiles = async (fileList: File[]) => {
    setUploading(true);
    try {
      for (const file of fileList) {
        const asset = await apiClient.ingestUpload(file, file.name, undefined, 'Song', 'upload');
        addMediaAsset(asset);
        onNotify(`Uploaded "${asset.label}" (${formatTimeMs(asset.duration_ms)})`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileList = Array.from(files);
    guardFreeLimit(fileList.length, () => {
      void executeFiles(fileList);
    });
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify(
        'Microphone access requires HTTPS (or localhost). Open this app over https:// to record Voice Notes.',
        'error'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setUploading(true);
        try {
          const timestamp = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
          const asset = await apiClient.ingestUpload(
            blob,
            'voice_note.webm',
            `Voice Note (${timestamp})`,
            'Dialogue',
            'recording'
          );
          addMediaAsset(asset);
          onNotify(`Recorded "${asset.label}"`);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Recording upload failed', 'error');
        } finally {
          setUploading(false);
          setRecordSeconds(0);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Microphone permission denied',
        'error'
      );
    }
  };

  return (
    <aside className="w-full md:w-72 flex-1 md:flex-none shrink-0 md:border-r border-studio-border bg-studio-panel flex flex-col overflow-hidden">
      <div className="p-3 border-b border-studio-border space-y-3">
        <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
          <span>Audio Ingestion</span>
          {!isAdmin && (
            <span
              className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                mediaBin.length > freeLimit
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-studio-surface text-slate-400'
              }`}
            >
              {mediaBin.length}/{freeLimit} Free
            </span>
          )}
        </div>

        {/* URL Fetcher */}
        <form onSubmit={handleFetchUrls} className="space-y-2">
          <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
            {urlEntries.map((entry, idx) => (
              <div
                key={entry.id}
                className="space-y-1.5 p-2 rounded border border-studio-border bg-studio-surface/40"
              >
                <div className="flex gap-1 items-center">
                  <input
                    type="url"
                    value={entry.url}
                    onChange={(e) => updateUrlEntry(entry.id, { url: e.target.value })}
                    placeholder={
                      urlEntries.length > 1
                        ? `Link #${idx + 1} (YouTube / media URL)...`
                        : 'Paste YouTube / media URL...'
                    }
                    className="flex-1 min-w-0 bg-studio-surface border border-studio-border rounded px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  {urlEntries.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeUrlEntry(entry.id)}
                      title="Remove link"
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={entry.label}
                    onChange={(e) => updateUrlEntry(entry.id, { label: e.target.value })}
                    placeholder="Optional label"
                    className="flex-1 min-w-0 bg-studio-surface border border-studio-border rounded px-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  <select
                    value={entry.tag}
                    onChange={(e) =>
                      updateUrlEntry(entry.id, { tag: e.target.value as 'Song' | 'Dialogue' })
                    }
                    className="bg-studio-surface border border-studio-border rounded px-1.5 py-1 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="Song">Song</option>
                    <option value="Dialogue">Dialogue</option>
                  </select>
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={addUrlEntry}
              disabled={fetchingProgress !== null}
              title="Add another link input"
              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-studio-surface hover:bg-slate-700/70 border border-studio-border text-slate-200 transition disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
            <button
              type="submit"
              disabled={
                fetchingProgress !== null ||
                urlEntries.every((entry) => entry.url.trim().length === 0)
              }
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {fetchingProgress ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Fetching {fetchingProgress.current}/{fetchingProgress.total}...
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5" />
                  {urlEntries.filter((e) => e.url.trim()).length > 1
                    ? `Fetch ${urlEntries.filter((e) => e.url.trim()).length} Links`
                    : 'Fetch Audio'}
                </>
              )}
            </button>
          </div>
        </form>

        {/* Upload Dropzone & Mic Voice Note */}
        <div className="grid grid-cols-2 gap-2">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded border border-dashed p-2 text-center transition flex flex-col items-center justify-center gap-1 ${
              dragOver
                ? 'border-indigo-400 bg-indigo-500/10 text-indigo-300'
                : 'border-studio-border bg-studio-surface/50 hover:border-slate-500 text-slate-300'
            }`}
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
            ) : (
              <Upload className="w-4 h-4 text-slate-400" />
            )}
            <span className="text-[11px] font-medium">Upload File</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              if (recording) {
                void toggleRecording();
              } else {
                guardFreeLimit(1, () => {
                  void toggleRecording();
                });
              }
            }}
            className={`rounded border p-2 flex flex-col items-center justify-center gap-1 transition ${
              recording
                ? 'border-rose-500 bg-rose-500/20 text-rose-300 animate-pulse'
                : 'border-studio-border bg-studio-surface/50 hover:border-slate-500 text-slate-300'
            }`}
          >
            {recording ? (
              <>
                <Square className="w-4 h-4 fill-rose-400 text-rose-400" />
                <span className="text-[11px] font-semibold">Stop ({recordSeconds}s)</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4 text-amber-400" />
                <span className="text-[11px] font-medium">Voice Note</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Media Bin List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
          <span>Media Bin</span>
          <span className="text-[11px] font-mono text-slate-500">{mediaBin.length}</span>
        </div>

        {mediaBin.length === 0 ? (
          <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-studio-border rounded-lg px-3">
            Paste a URL, drop an `.mp3`/`.wav`/`.m4a`/`.ogg` file, or record a voice note to begin.
          </div>
        ) : (
          mediaBin.map((asset) => {
            const isDialogue =
              asset.tag.toLowerCase().includes('dialogue') || asset.source_type === 'recording';
            return (
              <div
                key={asset.asset_id}
                className="rounded-lg border border-studio-border bg-studio-surface/80 p-2.5 space-y-2 hover:border-slate-600 transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isDialogue ? (
                      <MessageSquare className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Music className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    )}
                    <span className="text-xs font-medium text-slate-100 truncate" title={asset.label}>
                      {asset.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeMediaAsset(asset.asset_id)}
                    title="Remove from Media Bin"
                    className="text-slate-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span className="px-1.5 py-0.5 rounded bg-studio-bg text-slate-300">
                    {formatTimeMs(asset.duration_ms)}
                  </span>
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">
                    {asset.tag}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => addClipToTimeline(asset.asset_id)}
                    className="flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-300 border border-indigo-500/30 transition"
                  >
                    <Plus className="w-3 h-3" />
                    At Playhead
                  </button>
                  <button
                    type="button"
                    onClick={() => appendAssetToSequence(asset.asset_id)}
                    className="flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium bg-studio-bg hover:bg-slate-700/60 text-slate-200 border border-studio-border transition"
                  >
                    <ListPlus className="w-3 h-3" />
                    Append
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {pendingAction && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-xl border border-amber-500/40 bg-studio-panel p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-amber-300">
              Free Limit ({freeLimit} Audios) Exceeded
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              You are adding more than {freeLimit} audios. You can continue adding and editing
              freely, but downloading the final mixtape may become paid since the free limit is
              exceeded.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-studio-surface hover:bg-slate-700 border border-studio-border text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingAction;
                  setLimitWarningAcked(true);
                  setPendingAction(null);
                  act();
                }}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white"
              >
                OK, Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
