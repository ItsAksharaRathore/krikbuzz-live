import { standaloneDemo } from './standaloneDemo';
import type {
  AskResponse,
  BallRecord,
  ChatMessage,
  LeaderboardEntry,
  MatchScorecard,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  SystemStats,
  User,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const EXPLICIT_WS_URL = (import.meta.env.VITE_WS_URL || '').replace(/\/+$/, '');
export const FORCE_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

let standaloneModeActive = FORCE_DEMO_MODE;
export function isStandaloneMode(): boolean {
  return standaloneModeActive;
}
export function setStandaloneMode(enabled: boolean): void {
  standaloneModeActive = enabled;
}

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function storeAuth(token: string, user: User): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

export function clearAuth(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  status: number;
  reason?: string;
  retryAfterMs?: number;

  constructor(message: string, status: number, extra?: { reason?: string; retryAfterMs?: number }) {
    super(message);
    this.status = status;
    this.reason = extra?.reason;
    this.retryAfterMs = extra?.retryAfterMs;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(`Unexpected response from server (${res.status})`, res.status);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (!res.ok) {
    throw new ApiError(
      String(data.error || `Request failed (${res.status})`),
      res.status,
      {
        reason: typeof data.reason === 'string' ? data.reason : undefined,
        retryAfterMs: typeof data.retryAfterMs === 'number' ? data.retryAfterMs : undefined,
      },
    );
  }
  return data as T;
}

export const api = {
  signup: async (name: string, email: string, password: string) => {
    if (standaloneModeActive) {
      const cleanEmail = email.trim().toLowerCase();
      const cleanName = name.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new ApiError('A valid email address is required.', 400);
      }
      if (password.length < 6) {
        throw new ApiError('Password must be at least 6 characters long.', 400);
      }
      if (cleanName.length < 2) {
        throw new ApiError('Name must be at least 2 characters.', 400);
      }
      if (cleanEmail === 'admin@krikbuzz.live') {
        throw new ApiError('An account with this email already exists.', 409);
      }
      // Security: public signup ALWAYS creates a 'fan' role (matches server M1 enforcement)
      const user: User = { id: `preview-${Date.now()}`, name: cleanName, email: cleanEmail, role: 'fan' };
      return { token: `preview-token-${user.id}`, user };
    }
    return request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
  },

  login: async (email: string, password: string) => {
    if (standaloneModeActive) {
      const lower = email.trim().toLowerCase();
      if (!lower || !password) {
        throw new ApiError('Email and password are required.', 400);
      }
      if (lower === 'admin@krikbuzz.live') {
        if (password !== 'admin123') {
          throw new ApiError('Invalid email or password.', 401);
        }
        const admin: User = {
          id: 'preview-admin',
          name: 'Match Referee',
          email: lower,
          role: 'admin',
        };
        return { token: 'preview-token-admin', user: admin };
      }
      if (password.length < 6) {
        throw new ApiError('Invalid email or password.', 401);
      }
      const user: User = {
        id: `preview-${Date.now()}`,
        name: lower.split('@')[0] || 'Fan',
        email: lower,
        role: 'fan',
      };
      return { token: `preview-token-${user.id}`, user };
    }
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  me: async () => {
    if (standaloneModeActive) {
      const stored = getStoredUser();
      if (!stored) throw new ApiError('Not signed in', 401);
      return { user: stored };
    }
    return request<{ user: User }>('/api/auth/me');
  },

  getMatches: async () => {
    if (standaloneModeActive) {
      return { matches: standaloneDemo.getMatches() };
    }
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },

  getMatch: async (matchId: string) => {
    if (standaloneModeActive) {
      const sc = standaloneDemo.getScorecard();
      return {
        match: { id: 'demo', title: sc.title, venue: sc.venue, format: sc.format, maxOvers: sc.maxOvers },
        scorecard: sc,
        simulatorRunning: true,
      };
    }
    return request<{ match: { id: string; title: string; venue: string; format: string; maxOvers: number }; scorecard: MatchScorecard; simulatorRunning: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}`,
    );
  },

  getBallsSince: (matchId: string, since: number) =>
    request<{ balls: BallRecord[]; lastSeq: number; cycle: number; total?: number; hasMore?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(since)}`,
    ),

  getBallsPage: async (matchId: string, limit = 20, offset = 0) => {
    if (standaloneModeActive) {
      const all = standaloneDemo.getScorecard().recentBalls;
      const sliced = all.slice(offset, offset + limit);
      return {
        balls: sliced,
        lastSeq: all[0]?.seq ?? 0,
        total: all.length,
        hasMore: offset + sliced.length < all.length,
        nextOffset: offset + sliced.length < all.length ? offset + sliced.length : null,
      };
    }
    return request<{
      balls: BallRecord[];
      lastSeq: number;
      total: number;
      hasMore: boolean;
      nextOffset: number | null;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}&order=desc`,
    );
  },

  predict: async (matchId: string, innings: 1 | 2, over: number, bucket: PredictionBucket) => {
    if (standaloneModeActive) {
      const user = getStoredUser();
      if (!user) throw new ApiError('Sign in required', 401);
      try {
        return { prediction: standaloneDemo.predict(user, innings, over, bucket) };
      } catch (err) {
        throw new ApiError((err as Error).message, 409);
      }
    }
    return request<{ prediction: PredictionRecord }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    });
  },

  myPredictions: async (matchId: string, page = 1, limit = 50) => {
    if (standaloneModeActive) {
      const user = getStoredUser();
      const sc = standaloneDemo.getScorecard();
      const all = user ? standaloneDemo.getMyPredictions(user.id) : [];
      const totalPages = Math.max(1, Math.ceil(all.length / limit));
      const safePage = Math.max(1, Math.min(totalPages, page));
      const start = (safePage - 1) * limit;
      return {
        predictions: all.slice(start, start + limit),
        cycle: sc.cycle,
        total: all.length,
        page: safePage,
        limit,
        totalPages,
        hasMore: safePage < totalPages,
      };
    }
    return request<{
      predictions: PredictionRecord[];
      cycle: number;
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      hasMore: boolean;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`,
    );
  },

  getLeaderboard: async (matchId: string, page = 1, limit = 50) => {
    if (standaloneModeActive) {
      const all = standaloneDemo.getLeaderboard();
      const totalPages = Math.max(1, Math.ceil(all.length / limit));
      const safePage = Math.max(1, Math.min(totalPages, page));
      const start = (safePage - 1) * limit;
      return {
        leaderboard: all.slice(start, start + limit),
        total: all.length,
        page: safePage,
        limit,
        totalPages,
        hasMore: safePage < totalPages,
      };
    }
    return request<{
      leaderboard: LeaderboardEntry[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      hasMore: boolean;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`,
    );
  },

  getChat: async (matchId: string, limit = 40, before?: string) => {
    if (standaloneModeActive) {
      const all = standaloneDemo.getChat();
      return { messages: all, hasMore: false, nextCursor: null as string | null };
    }
    const qs = new URLSearchParams({ limit: String(limit) });
    if (before) qs.set('before', before);
    return request<{ messages: ChatMessage[]; hasMore: boolean; nextCursor: string | null }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?${qs.toString()}`,
    );
  },

  sendChat: async (matchId: string, text: string) => {
    if (standaloneModeActive) {
      const user = getStoredUser();
      if (!user) throw new ApiError('Sign in required', 401);
      const res = standaloneDemo.sendChat(user, text);
      if (res.status !== 201 || !res.message) {
        throw new ApiError(res.error || 'Message blocked', res.status, { reason: res.error });
      }
      return { message: res.message, rateLimit: { remaining: res.remaining ?? 0, windowMs: 10_000 } };
    }
    return request<{ message: ChatMessage; rateLimit: { remaining: number; windowMs: number } }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
    );
  },

  askMatch: async (matchId: string, question: string) => {
    if (standaloneModeActive) {
      return standaloneDemo.ask(question);
    }
    return request<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },

  simulateBall: async (matchId: string) => {
    if (standaloneModeActive) {
      const res = standaloneDemo.tick();
      return { ball: res.ball, scorecard: res.scorecard };
    }
    return request<{ ball: BallRecord; scorecard: MatchScorecard }>(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: 'POST',
    });
  },

  toggleSimulator: async (matchId: string, running: boolean) => {
    if (standaloneModeActive) {
      return { running, intervalMs: 2500 };
    }
    return request<{ running: boolean; intervalMs: number }>(`/api/matches/${encodeURIComponent(matchId)}/simulator/toggle`, {
      method: 'POST',
      body: JSON.stringify({ running }),
    });
  },

  getStats: () => request<SystemStats>('/api/stats'),

  subscribePush: async (sub: { endpoint: string; keys?: { p256dh?: string; auth?: string } }) => {
    if (standaloneModeActive) return { subscribed: true };
    return request<{ subscribed: boolean }>('/api/notifications/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
  },
};

export function getWebSocketUrl(matchId: string, since?: number | null): string {
  const params = new URLSearchParams({ matchId });
  if (since !== null && since !== undefined && since >= 0) {
    params.set('since', String(since));
  }
  if (EXPLICIT_WS_URL) {
    return `${EXPLICIT_WS_URL}?${params.toString()}`;
  }
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/ws?${params.toString()}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}
