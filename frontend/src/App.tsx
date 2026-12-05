import { useCallback, useEffect, useState } from 'react';
import { Music, Sliders, Waves } from 'lucide-react';
import { apiClient, setAuthExpiredHandler } from './api/client';
import { audioEngine } from './audio/audioEngine';
import { AuthModal } from './components/AuthModal';
import { InspectorPanel } from './components/InspectorPanel';
import { MediaBinSidebar } from './components/MediaBinSidebar';
import { MetricsModal } from './components/MetricsModal';
import { PaywallModal } from './components/PaywallModal';
import { SequenceDrawer } from './components/SequenceDrawer';
import { TimelineCanvas } from './components/TimelineCanvas';
import { TopBar } from './components/TopBar';
import { TransportBar } from './components/TransportBar';
import { useProjectStore } from './store/useProjectStore';
import type { AuthUser, HealthResponse } from './types/timeline';

interface ToastState {
  message: string;
  type: 'info' | 'error';
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'media' | 'timeline' | 'inspector'>('timeline');
  const mediaCount = useProjectStore((s) => s.project.media_bin.length);
  const selectedCount = useProjectStore((s) => s.selectedClipIds.length);
  const [paywallInfo, setPaywallInfo] = useState<{
    message: string;
    amountCents: number;
    currency: string;
    filename: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const setProject = useProjectStore((s) => s.setProject);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const setPlayheadMs = useProjectStore((s) => s.setPlayheadMs);
  const splitClipAtPlayhead = useProjectStore((s) => s.splitClipAtPlayhead);
  const deleteSelectedClips = useProjectStore((s) => s.deleteSelectedClips);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  const notify = useCallback((message: string, type: 'info' | 'error' = 'info') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      setCurrentUser(null);
      notify('Session expired — please sign in again', 'error');
    });

    apiClient
      .health()
      .then(setHealth)
      .catch(() => {
        notify('Backend not reachable on 127.0.0.1:8000', 'error');
      });

    apiClient
      .refreshSession()
      .then((session) => {
        if (session) setCurrentUser(session.user);
      })
      .finally(() => setAuthChecked(true));
  }, [notify]);

  useEffect(() => {
    if (!currentUser) return;
    apiClient
      .loadProject()
      .then((proj) => {
        if (proj.media_bin.length > 0 || proj.clips.length > 0) {
          setProject(proj);
        }
      })
      .catch(() => {
        // ignore initial load error
      });
  }, [currentUser, setProject]);

  const handleLogout = useCallback(async () => {
    audioEngine.stop();
    setIsPlaying(false);
    await apiClient.logout();
    setCurrentUser(null);
    setMetricsOpen(false);
  }, [setIsPlaying]);

  const handleTogglePlay = useCallback(async () => {
    const state = useProjectStore.getState();
    if (state.isPlaying) {
      audioEngine.stop();
      setIsPlaying(false);
      return;
    }

    if (state.project.clips.length === 0) {
      notify('Add at least one clip to the timeline to play', 'error');
      return;
    }

    setIsPlaying(true);
    try {
      await audioEngine.play(
        state.project,
        state.playheadMs,
        (ms) => setPlayheadMs(ms),
        () => setIsPlaying(false)
      );
    } catch (err) {
      setIsPlaying(false);
      notify(err instanceof Error ? err.message : 'Playback error', 'error');
    }
  }, [notify, setIsPlaying, setPlayheadMs]);

  const handleStop = useCallback(() => {
    audioEngine.stop();
    setIsPlaying(false);
    setPlayheadMs(0);
  }, [setIsPlaying, setPlayheadMs]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 's' || e.key === 'S') {
        if (!e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          const ok = splitClipAtPlayhead();
          if (!ok) notify('Move playhead inside a clip to split it', 'error');
        }
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        deleteSelectedClips(e.shiftKey);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, splitClipAtPlayhead, deleteSelectedClips, undo, redo, notify]);

  useEffect(() => {
    return () => audioEngine.stop();
  }, []);

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-studio-bg text-slate-100 overflow-hidden">
      <TopBar
        health={health}
        currentUser={currentUser}
        onOpenMetrics={() => setMetricsOpen(true)}
        onPaywall={(info) => setPaywallInfo(info)}
        onLogout={handleLogout}
        onNotify={notify}
      />

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div
          className={`${
            mobileTab === 'media' ? 'flex flex-1 min-h-0 overflow-hidden' : 'hidden'
          } lg:flex lg:flex-none`}
        >
          <MediaBinSidebar currentUser={currentUser} health={health} onNotify={notify} />
        </div>

        <main
          className={`${
            mobileTab === 'timeline' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-h-0 flex-col overflow-hidden`}
        >
          <TimelineCanvas />
          <SequenceDrawer />
          <TransportBar
            onTogglePlay={handleTogglePlay}
            onStop={handleStop}
            onNotify={notify}
          />
        </main>

        <div
          className={`${
            mobileTab === 'inspector' ? 'flex flex-1 min-h-0 overflow-hidden' : 'hidden'
          } lg:flex lg:flex-none`}
        >
          <InspectorPanel />
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar (Portrait & Landscape phones < 1024px) */}
      <nav className="lg:hidden h-14 shrink-0 border-t border-studio-border bg-studio-panel grid grid-cols-3">
        <button
          type="button"
          onClick={() => setMobileTab('media')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
            mobileTab === 'media' ? 'text-indigo-400 bg-indigo-500/10' : 'text-slate-400'
          }`}
        >
          <div className="relative">
            <Music className="w-4 h-4" />
            {mediaCount > 0 && (
              <span className="absolute -top-1.5 -right-2.5 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-mono">
                {mediaCount}
              </span>
            )}
          </div>
          <span>Media</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('timeline')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
            mobileTab === 'timeline' ? 'text-cyan-400 bg-cyan-500/10' : 'text-slate-400'
          }`}
        >
          <Waves className="w-4 h-4" />
          <span>Timeline</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('inspector')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition ${
            mobileTab === 'inspector' ? 'text-amber-400 bg-amber-500/10' : 'text-slate-400'
          }`}
        >
          <div className="relative">
            <Sliders className="w-4 h-4" />
            {selectedCount > 0 && (
              <span className="absolute -top-1 -right-2 w-2 h-2 rounded-full bg-amber-400" />
            )}
          </div>
          <span>Inspector</span>
        </button>
      </nav>

      {authChecked && !currentUser && (
        <AuthModal onAuthenticated={(user) => setCurrentUser(user)} />
      )}

      {metricsOpen && currentUser?.role === 'admin' && (
        <MetricsModal onClose={() => setMetricsOpen(false)} />
      )}

      {paywallInfo && (
        <PaywallModal
          message={paywallInfo.message}
          amountCents={paywallInfo.amountCents}
          currency={paywallInfo.currency}
          filename={paywallInfo.filename}
          onClose={() => setPaywallInfo(null)}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-16 right-6 z-50 px-4 py-2.5 rounded-lg border shadow-xl text-xs font-medium transition ${
            toast.type === 'error'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-200'
              : 'bg-slate-900/95 border-indigo-500/50 text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default App;
