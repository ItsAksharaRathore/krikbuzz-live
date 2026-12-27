import { useState, type FormEvent } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { api, ApiError, storeAuth } from '../api';
import type { User } from '../types';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'signup';
  onClose: () => void;
  onSuccess: (user: User) => void;
}

export function AuthModal({ open, initialMode = 'login', onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signup(name, email, password)
          : await api.login(email, password);
      storeAuth(res.token, res.user);
      onSuccess(res.user);
      onClose();
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const fillAdminDemo = () => {
    setMode('login');
    setEmail('admin@krikbuzz.live');
    setPassword('admin123');
    setError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={onClose}
    >
      <div
        className="glass-card relative max-h-[92svh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-pitch-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-500"
          aria-label="Close sign in dialog"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 id="auth-modal-title" className="font-display text-xl font-bold text-white">
          {mode === 'login' ? 'Welcome back to Krikbuzz Live' : 'Create your fan account'}
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          {mode === 'login'
            ? 'Sign in to predict overs, climb the leaderboard, and join live chat.'
            : 'Join live match predictions and real-time banter with fellow fans.'}
        </p>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-pitch-950/90 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => { setMode('login'); setError(null); }}
            className={`rounded-lg py-2 text-sm font-medium transition ${
              mode === 'login'
                ? 'bg-turf-500 text-pitch-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Log in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => { setMode('signup'); setError(null); }}
            className={`rounded-lg py-2 text-sm font-medium transition ${
              mode === 'signup'
                ? 'bg-turf-500 text-pitch-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium uppercase tracking-wide text-slate-400">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Aarav"
                className="mt-1.5 w-full rounded-xl border border-pitch-700 bg-pitch-950 px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-500/30 sm:text-sm"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium uppercase tracking-wide text-slate-400">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="mt-1.5 w-full rounded-xl border border-pitch-700 bg-pitch-950 px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-500/30 sm:text-sm"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium uppercase tracking-wide text-slate-400">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
              className="mt-1.5 w-full rounded-xl border border-pitch-700 bg-pitch-950 px-3.5 py-2.5 text-base text-white placeholder-slate-500 focus:border-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-500/30 sm:text-sm"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full rounded-xl py-2.5 text-sm font-semibold text-pitch-950 focus:outline-none focus:ring-2 focus:ring-turf-400 focus:ring-offset-2 focus:ring-offset-pitch-900 disabled:opacity-60"
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between gap-2 rounded-xl border border-pitch-700/70 bg-pitch-950/70 px-3.5 py-2.5 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Public sign-ups create a <strong>fan</strong> role. Referee admin account available to log in.
            </span>
          </div>
          <button
            type="button"
            onClick={fillAdminDemo}
            className="shrink-0 font-semibold text-amber-400 hover:text-amber-300"
          >
            Autofill
          </button>
        </div>
      </div>
    </div>
  );
}
