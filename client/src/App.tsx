import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  FileSpreadsheet,
  LogIn,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Sparkles,
  Target,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  api,
  ApiError,
  clearAuth,
  FORCE_DEMO_MODE,
  getStoredUser,
  getWebSocketUrl,
  isStandaloneMode,
  setStandaloneMode,
} from './api';
import { standaloneDemo } from './standaloneDemo';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { HeroScoreboard } from './components/HeroScoreboard';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScorecardView } from './components/ScorecardView';
import type {
  BallRecord,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchScorecard,
  MatchSummary,
  PredictionRecord,
  User,
} from './types';

type MobileTab = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';
type DesktopMainTab = 'feed' | 'scorecard';

const SCORECARD_CACHE_PREFIX = 'krikbuzz_scorecard_';

export default function App() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [scorecard, setScorecard] = useState<MatchScorecard | null>(() => {
    try {
      const cached = localStorage.getItem(`${SCORECARD_CACHE_PREFIX}demo`);
      return cached ? (JSON.parse(cached) as MatchScorecard) : null;
    } catch {
      return null;
    }
  });
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [ballsHasMore, setBallsHasMore] = useState(false);
  const [ballsTotal, setBallsTotal] = useState<number>(0);
  const [loadingOlderBalls, setLoadingOlderBalls] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatHasMore, setChatHasMore] = useState(false);
  const [chatCursor, setChatCursor] = useState<string | null>(null);
  const [loadingEarlierChat, setLoadingEarlierChat] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>('connecting');
  const [previewMode, setPreviewMode] = useState(() => isStandaloneMode());
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [replayedCount, setReplayedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [desktopTab, setDesktopTab] = useState<DesktopMainTab>('feed');
  const [simulatorRunning, setSimulatorRunning] = useState(true);
  const [simBusy, setSimBusy] = useState(false);
  const [adminToast, setAdminToast] = useState<string | null>(null);
  const [scoreToast, setScoreToast] = useState<string | null>(null);
  const [eventBanner, setEventBanner] = useState<{ label: string; sub: string; tone: 'wicket' | 'six' | 'four' } | null>(null);

  const [notificationsOn, setNotificationsOn] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_wicket_alerts') === 'true' && Notification?.permission === 'granted';
    } catch {
      return false;
    }
  });

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const notificationsRef = useRef(notificationsOn);
  const userRef = useRef(user);
  notificationsRef.current = notificationsOn;
  userRef.current = user;

  const notifyWicket = useCallback((ball: BallRecord) => {
    if (!notificationsRef.current) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const title = `WICKET! ${ball.dismissedBatter || ball.striker}`;
    const body = `${ball.bowler} strikes — ${ball.battingTeam} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs})`;
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        void navigator.serviceWorker.ready.then((reg) => {
          void reg.showNotification(title, { body, icon: '/icon.svg', tag: `wicket-${ball.seq}` });
        });
      } else {
        new Notification(title, { body, icon: '/icon.svg' });
      }
    } catch {
      // ignore notification errors
    }
  }, []);

  const triggerEventEffects = useCallback(
    (ball: BallRecord) => {
      if (ball.isWicket) {
        setEventBanner({
          label: 'WICKET!',
          sub: `${ball.dismissedBatter || ball.striker} · ${ball.wicketType}`,
          tone: 'wicket',
        });
        notifyWicket(ball);
      } else if (ball.batsmanRuns === 6) {
        setEventBanner({ label: 'SIX!', sub: `${ball.striker} clears the ropes`, tone: 'six' });
      } else if (ball.batsmanRuns === 4) {
        setEventBanner({ label: 'FOUR!', sub: `${ball.striker} finds the boundary`, tone: 'four' });
      }
    },
    [notifyWicket],
  );

  // Cache scorecard locally for PWA offline reading
  useEffect(() => {
    if (!scorecard) return;
    try {
      localStorage.setItem(`${SCORECARD_CACHE_PREFIX}${scorecard.matchId}`, JSON.stringify(scorecard));
    } catch {
      // ignore quota errors
    }
  }, [scorecard]);

  // Listen for browser online/offline events
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => {
      setIsOffline(true);
      setWsStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Verify stored session on boot
  useEffect(() => {
    if (!user) return;
    api.me().then((res) => setUser(res.user)).catch(() => {
      clearAuth();
      setUser(null);
    });
  }, []);

  // Load initial REST state for selected match
  const loadMatchData = useCallback(async (matchId: string) => {
    setLoading(true);
    setLoadError(null);
    setReplayedCount(0);
    setEventBanner(null);
    setScoreToast(null);
    setAdminToast(null);
    try {
      const [matchesRes, matchRes, ballsPageRes, chatRes, lbRes] = await Promise.all([
        api.getMatches(),
        api.getMatch(matchId),
        api.getBallsPage(matchId, 20, 0),
        api.getChat(matchId, 30),
        api.getLeaderboard(matchId, 1, 50),
      ]);
      setMatches(matchesRes.matches);
      setScorecard(matchRes.scorecard);
      setSimulatorRunning(matchRes.simulatorRunning);
      setBalls(ballsPageRes.balls.length > 0 ? ballsPageRes.balls : matchRes.scorecard.recentBalls);
      setBallsHasMore(ballsPageRes.hasMore);
      setBallsTotal(ballsPageRes.total);
      lastSeqRef.current = matchRes.scorecard.lastSeq;
      setChatMessages(chatRes.messages);
      setChatHasMore(chatRes.hasMore);
      setChatCursor(chatRes.nextCursor);
      setLeaderboard(lbRes.leaderboard);

      if (userRef.current) {
        const myRes = await api.myPredictions(matchId, 1, 50).catch(() => ({ predictions: [] as PredictionRecord[] }));
        setMyPredictions(myRes.predictions);
      } else {
        setMyPredictions([]);
      }
    } catch (err) {
      // If deployed statically (e.g. Vercel without VITE_API_BASE_URL), seamlessly activate standalone preview mode
      const isStaticHost =
        FORCE_DEMO_MODE ||
        (!import.meta.env.VITE_API_BASE_URL &&
          typeof window !== 'undefined' &&
          !['localhost', '127.0.0.1'].includes(window.location.hostname));
      if (isStaticHost) {
        setStandaloneMode(true);
        setPreviewMode(true);
        setMatches(standaloneDemo.getMatches());
        const sc = standaloneDemo.getScorecard();
        setScorecard(sc);
        setBalls(sc.recentBalls);
        setChatMessages(standaloneDemo.getChat());
        setLeaderboard(standaloneDemo.getLeaderboard());
        setWsStatus('live');
        setLoadError(null);
        setLoading(false);
        return;
      }

      // Fall back to cached scorecard offline
      try {
        const cached = localStorage.getItem(`${SCORECARD_CACHE_PREFIX}${matchId}`);
        if (cached) {
          setScorecard(JSON.parse(cached) as MatchScorecard);
          setLoadError('Showing offline cached scorecard. Will reconnect automatically when back online.');
        } else {
          setLoadError(err instanceof ApiError ? err.message : 'Unable to reach Krikbuzz Live server.');
        }
      } catch {
        setLoadError('Unable to reach Krikbuzz Live server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatchData(selectedMatchId);
  }, [selectedMatchId, loadMatchData]);

  // Reload user predictions on login/logout
  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    api.myPredictions(selectedMatchId).then((res) => setMyPredictions(res.predictions)).catch(() => undefined);
  }, [user, selectedMatchId]);

  // Standalone Vercel Preview ticker (runs ONLY when previewMode is active)
  useEffect(() => {
    if (!previewMode) return;
    setWsStatus('live');
    const timer = window.setInterval(() => {
      if (!simulatorRunning) return;
      const res = standaloneDemo.tick();
      setScorecard(res.scorecard);
      setBalls((prev) => [res.ball, ...prev.filter((b) => b.seq !== res.ball.seq)].slice(0, 60));
      setLeaderboard(standaloneDemo.getLeaderboard());
      setChatMessages(standaloneDemo.getChat());
      if (userRef.current) {
        setMyPredictions(standaloneDemo.getMyPredictions(userRef.current.id));
      }
      if (res.scoredToast) {
        setScoreToast(res.scoredToast);
        window.setTimeout(() => setScoreToast(null), 5000);
      }
      triggerEventEffects(res.ball);
    }, 2500);
    return () => clearInterval(timer);
  }, [previewMode, simulatorRunning, triggerEventEffects]);

  // WebSocket live connection with automatic reconnect + exact `since=<seq>` replay
  useEffect(() => {
    if (previewMode) return;
    let disposed = false;
    let isReconnect = false;

    const connect = () => {
      if (disposed) return;
      if (!navigator.onLine) {
        setWsStatus('offline');
        return;
      }

      setWsStatus(isReconnect ? 'reconnecting' : 'connecting');
      const since = isReconnect && lastSeqRef.current > 0 ? lastSeqRef.current : null;
      const ws = new WebSocket(getWebSocketUrl(selectedMatchId, since));
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        setWsStatus('live');
        setLoadError(null);
      };

      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(evt.data as string) as Record<string, unknown>;
          const type = String(msg.type || '');

          if (type === 'snapshot') {
            const sc = msg.scorecard as MatchScorecard | undefined;
            if (sc) {
              setScorecard(sc);
              if (!isReconnect) {
                setBalls((prev) => (prev.length > 0 ? prev : sc.recentBalls));
                lastSeqRef.current = Math.max(lastSeqRef.current, sc.lastSeq);
              }
            }
          } else if (type === 'ball') {
            const ball = msg.ball as BallRecord;
            const replayed = Boolean(msg.replayed);
            const broadcastTs = typeof msg.broadcastTs === 'number' ? msg.broadcastTs : null;

            if (broadcastTs && !replayed) {
              setLastLatencyMs(Math.max(1, Date.now() - broadcastTs));
            }

            if (ball.seq > lastSeqRef.current) {
              lastSeqRef.current = ball.seq;
            }

            setBalls((prev) => {
              if (prev.some((b) => b.seq === ball.seq)) return prev;
              const entry: BallRecord = replayed ? { ...ball, replayed: true } : ball;
              return [entry, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 60);
            });

            if (msg.scorecard) {
              setScorecard(msg.scorecard as MatchScorecard);
            }
            if (!replayed) {
              triggerEventEffects(ball);
            }
          } else if (type === 'replay_complete') {
            const count = Number(msg.replayedCount || 0);
            if (count > 0) {
              setReplayedCount(count);
              window.setTimeout(() => setReplayedCount(0), 6000);
            }
          } else if (type === 'commentary') {
            const seq = Number(msg.seq);
            const commentary = String(msg.commentary || '');
            const source = msg.source as 'llm' | 'grounded-fallback';
            setBalls((prev) =>
              prev.map((b) => (b.seq === seq ? { ...b, commentary, commentarySource: source } : b)),
            );
          } else if (type === 'chat') {
            const chatMsg = msg.message as ChatMessage;
            setChatMessages((prev) => (prev.some((m) => m.id === chatMsg.id) ? prev : [...prev.slice(-99), chatMsg]));
          } else if (type === 'leaderboard') {
            setLeaderboard(msg.leaderboard as LeaderboardEntry[]);
          } else if (type === 'prediction_scored') {
            const over = Number(msg.over);
            const actualRuns = Number(msg.actualRuns);
            const actualBucket = String(msg.actualBucket);
            setScoreToast(`Over ${over} settled: ${actualRuns} runs (${actualBucket})!`);
            window.setTimeout(() => setScoreToast(null), 5000);
            if (userRef.current) {
              api.myPredictions(selectedMatchId).then((res) => setMyPredictions(res.predictions)).catch(() => undefined);
            }
          } else if (type === 'innings_summary') {
            const summary = msg.summary as InningsSummary;
            setScorecard((prev) => {
              if (!prev) return prev;
              const filtered = prev.inningsSummaries.filter(
                (s) => !(s.cycle === summary.cycle && s.innings === summary.innings),
              );
              return { ...prev, inningsSummaries: [...filtered, summary].sort((a, b) => a.innings - b.innings) };
            });
          } else if (type === 'sim_status') {
            setSimulatorRunning(Boolean(msg.running));
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        isReconnect = true;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        reconnectTimerRef.current = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const retryOnline = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        isReconnect = true;
        connect();
      }
    };
    window.addEventListener('online', retryOnline);

    return () => {
      disposed = true;
      window.removeEventListener('online', retryOnline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [selectedMatchId, triggerEventEffects, previewMode]);

  // Clear celebration banner after animation
  useEffect(() => {
    if (!eventBanner) return;
    const t = window.setTimeout(() => setEventBanner(null), 2600);
    return () => clearTimeout(t);
  }, [eventBanner]);

  const handleLoadOlderBalls = useCallback(async () => {
    if (loadingOlderBalls || !ballsHasMore) return;
    setLoadingOlderBalls(true);
    try {
      const page = await api.getBallsPage(selectedMatchId, 20, balls.length);
      setBalls((prev) => {
        const seen = new Set(prev.map((b) => b.seq));
        const extra = page.balls.filter((b) => !seen.has(b.seq));
        return [...prev, ...extra].sort((a, b) => b.seq - a.seq);
      });
      setBallsHasMore(page.hasMore);
      setBallsTotal(page.total);
    } catch {
      // ignore load-more failure
    } finally {
      setLoadingOlderBalls(false);
    }
  }, [loadingOlderBalls, ballsHasMore, selectedMatchId, balls.length]);

  const handleLoadEarlierChat = useCallback(async () => {
    if (loadingEarlierChat || !chatHasMore || !chatCursor) return;
    setLoadingEarlierChat(true);
    try {
      const page = await api.getChat(selectedMatchId, 30, chatCursor);
      setChatMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const older = page.messages.filter((m) => !seen.has(m.id));
        return [...older, ...prev];
      });
      setChatHasMore(page.hasMore);
      setChatCursor(page.nextCursor);
    } catch {
      // ignore load-earlier failure
    } finally {
      setLoadingEarlierChat(false);
    }
  }, [loadingEarlierChat, chatHasMore, chatCursor, selectedMatchId]);

  const toggleNotifications = async () => {
    if (notificationsOn) {
      setNotificationsOn(false);
      localStorage.setItem('krikbuzz_wicket_alerts', 'false');
      return;
    }
    if (typeof Notification === 'undefined') {
      setAdminToast('Browser notifications are not supported on this device.');
      window.setTimeout(() => setAdminToast(null), 3500);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotificationsOn(true);
      localStorage.setItem('krikbuzz_wicket_alerts', 'true');
      const endpointId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      void api.subscribePush({ endpoint: `browser-local://${endpointId}` }).catch(() => undefined);
    } else {
      setAdminToast('Notification permission was declined.');
      window.setTimeout(() => setAdminToast(null), 3500);
    }
  };

  const handleLogout = () => {
    clearAuth();
    setUser(null);
  };

  const handleSimulateOne = async () => {
    setSimBusy(true);
    setAdminToast(null);
    try {
      const res = await api.simulateBall(selectedMatchId);
      setAdminToast(`Simulated ball #${res.ball.seq} (${res.ball.overLabel})`);
      window.setTimeout(() => setAdminToast(null), 2500);
    } catch (err) {
      setAdminToast(err instanceof ApiError ? err.message : 'Simulation failed');
    } finally {
      setSimBusy(false);
    }
  };

  const handleToggleAutoSim = async () => {
    setSimBusy(true);
    try {
      const res = await api.toggleSimulator('demo', !simulatorRunning);
      setSimulatorRunning(res.running);
    } catch (err) {
      setAdminToast(err instanceof ApiError ? err.message : 'Toggle failed');
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <div className="min-h-screen pb-24 lg:pb-8">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-30 border-b border-pitch-700/70 bg-pitch-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-6 sm:py-2.5">
          {/* Brand */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <img src="/icon.svg" alt="Krikbuzz Live logo" className="h-8 w-8 shrink-0 rounded-lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="truncate font-display text-sm font-bold tracking-tight text-white sm:text-lg">
                  Krikbuzz <span className="text-turf-400">Live</span>
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    wsStatus === 'live'
                      ? 'bg-turf-500/15 text-turf-400 ring-1 ring-turf-500/30'
                      : wsStatus === 'offline'
                        ? 'bg-red-500/15 text-red-300 ring-1 ring-red-500/30'
                        : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  }`}
                  title={
                    wsStatus === 'live'
                      ? `WebSocket connected${lastLatencyMs ? ` (${lastLatencyMs}ms)` : ''}`
                      : 'Connection status'
                  }
                >
                  {wsStatus === 'offline' ? (
                    <WifiOff className="h-3 w-3" />
                  ) : (
                    <Wifi className="h-3 w-3" />
                  )}
                  <span className="uppercase">{previewMode ? 'DEMO LIVE' : wsStatus}</span>
                  {!previewMode && wsStatus === 'live' && lastLatencyMs !== null && (
                    <span className="hidden sm:inline opacity-80">· {lastLatencyMs}ms</span>
                  )}
                </span>
              </div>
              <p className="hidden text-[10px] text-slate-400 sm:block">
                Real-time match centre · replay-safe WS · grounded AI
              </p>
            </div>
          </div>

          {/* Right actions */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Match Switcher (desktop) */}
            {matches.length > 1 && (
              <div className="hidden items-center gap-1 rounded-xl border border-pitch-700 bg-pitch-900/80 p-0.5 md:flex">
                {matches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      selectedMatchId === m.id
                        ? 'bg-pitch-800 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {m.teamA.code} v {m.teamB.code}
                  </button>
                ))}
              </div>
            )}

            {/* Wicket Alerts Bell */}
            <button
              type="button"
              onClick={() => void toggleNotifications()}
              title={notificationsOn ? 'Wicket notifications ON' : 'Enable wicket push notifications'}
              aria-label={notificationsOn ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition focus:outline-none focus:ring-2 focus:ring-turf-400 ${
                notificationsOn
                  ? 'border-turf-500/40 bg-turf-500/15 text-turf-300'
                  : 'border-pitch-700 bg-pitch-900/80 text-slate-400 hover:text-white'
              }`}
            >
              {notificationsOn ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            </button>

            {/* Auth Control */}
            {user ? (
              <div className="flex items-center gap-2">
                <div className="hidden text-right sm:block">
                  <div className="text-xs font-semibold text-white">{user.name}</div>
                  <div className="flex items-center justify-end gap-1 text-[10px] uppercase text-slate-400">
                    {user.role === 'admin' && <ShieldCheck className="h-3 w-3 text-amber-400" />}
                    <span>{user.role}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-pitch-700 bg-pitch-900/80 px-3 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-turf-500 px-3.5 text-xs font-semibold text-pitch-950 transition hover:bg-turf-400 focus:outline-none focus:ring-2 focus:ring-turf-400"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-3 pt-4 sm:px-6">
        {/* Preview Mode notice on static hosts without VITE_API_BASE_URL */}
        {previewMode && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-500/35 bg-violet-500/10 px-4 py-2 text-xs text-violet-200">
            <span>
              <strong>Standalone Demo Mode:</strong> Running live simulation in the browser. Connect a WebSocket backend via <code className="font-mono text-[11px] text-violet-100">VITE_API_BASE_URL</code> for multi-user real-time sync.
            </span>
          </div>
        )}

        {/* Offline Banner */}
        {isOffline && (
          <div role="status" className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>You are offline. Viewing the cached scorecard — missed balls will replay automatically when you reconnect.</span>
          </div>
        )}

        {/* Prediction Scored Toast */}
        {scoreToast && (
          <div role="status" className="flex items-center gap-2 rounded-xl border border-turf-500/40 bg-turf-500/15 px-4 py-2 text-xs font-semibold text-turf-200">
            <Target className="h-4 w-4" />
            <span>{scoreToast}</span>
          </div>
        )}

        {/* Admin Simulator Bar (shown ONLY to admin role!) */}
        {user?.role === 'admin' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-amber-200">
              <ShieldCheck className="h-4 w-4 text-amber-400" />
              <span>Admin Match Controls</span>
              {adminToast && <span className="font-normal text-amber-100/80">· {adminToast}</span>}
            </div>
            <div className="flex items-center gap-2">
              {selectedMatchId === 'demo' && (
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() => void handleToggleAutoSim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-pitch-950/80 px-3 py-1.5 font-semibold text-amber-200 transition hover:bg-pitch-900 disabled:opacity-50"
                >
                  {simulatorRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{simulatorRunning ? 'Pause Auto' : 'Resume Auto'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={simBusy}
                onClick={() => void handleSimulateOne()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 font-bold text-pitch-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Simulate Next Ball</span>
              </button>
            </div>
          </div>
        )}

        {/* Error state with retry */}
        {loadError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadMatchData(selectedMatchId)}
              className="shrink-0 rounded-lg bg-red-500/20 px-3 py-1 font-semibold hover:bg-red-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loading && !scorecard ? (
          <div className="space-y-4">
            <div className="glass-card h-44 animate-pulse rounded-2xl" />
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="glass-card h-80 animate-pulse rounded-2xl lg:col-span-7" />
              <div className="glass-card h-80 animate-pulse rounded-2xl lg:col-span-5" />
            </div>
          </div>
        ) : scorecard ? (
          <>
            {/* Mobile Match Switcher */}
            {matches.length > 1 && (
              <div className="flex items-center gap-1.5 md:hidden">
                {matches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`flex-1 rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition ${
                      selectedMatchId === m.id
                        ? 'border-turf-500/50 bg-turf-500/15 text-turf-300'
                        : 'border-pitch-700 bg-pitch-900/70 text-slate-400'
                    }`}
                  >
                    {m.teamA.code} v {m.teamB.code}
                  </button>
                ))}
              </div>
            )}

            <HeroScoreboard scorecard={scorecard} latestEventBanner={eventBanner} />

            {/* Desktop Broadcast 2-Column Layout */}
            <div className="hidden gap-4 lg:grid lg:grid-cols-12">
              {/* Left: Live Ball Feed / Full Scorecard */}
              <div className="space-y-3 lg:col-span-7">
                <div className="flex items-center gap-2" role="tablist" aria-label="Match views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopTab === 'feed'}
                    onClick={() => setDesktopTab('feed')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                      desktopTab === 'feed'
                        ? 'border-turf-500/50 bg-turf-500/15 text-turf-300'
                        : 'border-pitch-700 bg-pitch-900/70 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>Ball-by-Ball Commentary</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopTab === 'scorecard'}
                    onClick={() => setDesktopTab('scorecard')}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                      desktopTab === 'scorecard'
                        ? 'border-turf-500/50 bg-turf-500/15 text-turf-300'
                        : 'border-pitch-700 bg-pitch-900/70 text-slate-400 hover:text-white'
                    }`}
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Full Scorecard</span>
                  </button>
                </div>

                {desktopTab === 'feed' ? (
                  <BallFeed
                    balls={balls}
                    inningsSummaries={scorecard.inningsSummaries}
                    replayedCount={replayedCount}
                    hasMoreServer={ballsHasMore}
                    loadingMore={loadingOlderBalls}
                    totalServerBalls={Math.max(ballsTotal, scorecard.lastSeq)}
                    onLoadOlder={() => void handleLoadOlderBalls()}
                  />
                ) : (
                  <ScorecardView scorecard={scorecard} />
                )}
              </div>

              {/* Right: Predictions + Leaderboard + Ask AI + Fan Chat */}
              <div className="space-y-4 lg:col-span-5">
                <AskPanel matchId={selectedMatchId} />
                <PredictionsPanel
                  matchId={selectedMatchId}
                  scorecard={scorecard}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onPredictionCreated={(p) => setMyPredictions((prev) => [p, ...prev])}
                />
                <ChatPanel
                  matchId={selectedMatchId}
                  messages={chatMessages}
                  user={user}
                  hasMore={chatHasMore}
                  loadingMore={loadingEarlierChat}
                  onLoadEarlier={() => void handleLoadEarlierChat()}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onMessageSent={(msg) =>
                    setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-99), msg]))
                  }
                />
              </div>
            </div>

            {/* Mobile Single-Column Tab Content */}
            <div className="lg:hidden">
              {mobileTab === 'feed' && (
                <BallFeed
                  balls={balls}
                  inningsSummaries={scorecard.inningsSummaries}
                  replayedCount={replayedCount}
                  hasMoreServer={ballsHasMore}
                  loadingMore={loadingOlderBalls}
                  totalServerBalls={Math.max(ballsTotal, scorecard.lastSeq)}
                  onLoadOlder={() => void handleLoadOlderBalls()}
                />
              )}
              {mobileTab === 'scorecard' && <ScorecardView scorecard={scorecard} />}
              {mobileTab === 'predict' && (
                <PredictionsPanel
                  matchId={selectedMatchId}
                  scorecard={scorecard}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onPredictionCreated={(p) => setMyPredictions((prev) => [p, ...prev])}
                />
              )}
              {mobileTab === 'chat' && (
                <ChatPanel
                  matchId={selectedMatchId}
                  messages={chatMessages}
                  user={user}
                  hasMore={chatHasMore}
                  loadingMore={loadingEarlierChat}
                  onLoadEarlier={() => void handleLoadEarlierChat()}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onMessageSent={(msg) =>
                    setChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-99), msg]))
                  }
                />
              )}
              {mobileTab === 'ask' && <AskPanel matchId={selectedMatchId} />}
            </div>
          </>
        ) : null}
      </main>

      {/* Subtle non-personal submission footer */}
      <footer className="mx-auto mt-6 hidden max-w-7xl items-center justify-between border-t border-pitch-800/80 px-6 py-4 text-[11px] text-slate-500 lg:flex">
        <span>Krikbuzz Live · Real-Time Cricket Match Centre</span>
        <span>
          {previewMode
            ? 'Serverless Preview Mode (set VITE_API_BASE_URL for live WebSocket backend)'
            : 'Connected via replay-safe WebSocket · Grounded AI'}
        </span>
      </footer>

      {/* Mobile Bottom Navigation Bar (safe-area aware) */}
      <nav
        aria-label="Primary navigation"
        className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-pitch-700/80 bg-pitch-950/95 backdrop-blur-xl lg:hidden"
      >
        <div className="grid grid-cols-5 px-1 pt-1.5" role="tablist">
          {(
            [
              { id: 'feed', label: 'Feed', icon: Radio },
              { id: 'scorecard', label: 'Score', icon: FileSpreadsheet },
              { id: 'predict', label: 'Predict', icon: Target },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask AI', icon: Sparkles },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileTab(item.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-semibold transition ${
                  active ? 'bg-turf-500/10 text-turf-400' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(u) => setUser(u)}
      />
    </div>
  );
}
