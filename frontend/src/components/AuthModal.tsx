import React, { useState } from 'react';
import { Loader2, Lock, UserPlus, Waves } from 'lucide-react';
import { apiClient } from '../api/client';
import type { AuthUser } from '../types/timeline';

interface AuthModalProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await apiClient.login(username.trim(), password)
          : await apiClient.register(username.trim(), password);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-studio-bg/95 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-studio-border bg-studio-panel p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-2.5 text-indigo-400">
          <Waves className="w-6 h-6" />
          <div>
            <h1 className="text-base font-bold text-slate-100">Mixtape Studio</h1>
            <p className="text-xs text-slate-400">
              {mode === 'login'
                ? 'Sign in to access studio & downloads'
                : 'Create an account (min 8-char password)'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Username</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={40}
              pattern="[A-Za-z0-9_.-]+"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. dj_adarsh"
              autoComplete="username"
              className="w-full bg-studio-surface border border-studio-border rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Password</label>
            <input
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className="w-full bg-studio-surface border border-studio-border rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {error && (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : mode === 'login' ? (
              <Lock className="w-4 h-4" />
            ) : (
              <UserPlus className="w-4 h-4" />
            )}
            <span>{mode === 'login' ? 'Sign In' : 'Create Account'}</span>
          </button>
        </form>

        <div className="pt-2 border-t border-studio-border text-center">
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
            className="text-xs text-indigo-400 hover:text-indigo-300"
          >
            {mode === 'login'
              ? 'Need an account? Register here'
              : 'Already have an account? Sign in'}
          </button>
        </div>
      </div>
    </div>
  );
};
