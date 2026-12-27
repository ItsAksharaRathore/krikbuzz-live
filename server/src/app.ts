import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { askMatch, getAiProviderStatus, moderateChatMessage } from './ai.js';
import {
  attachOptionalUser,
  hashPassword,
  requireAdmin,
  requireAuth,
  signToken,
  verifyPassword,
} from './auth.js';
import { SlidingWindowRateLimiter } from './chat.js';
import { config } from './config.js';
import {
  MATCHES,
  computeScorecard,
  getMatchConfig,
  isOverLocked,
  isValidBucket,
} from './cricket.js';
import { Database } from './db.js';
import { PubSubBus } from './pubsub.js';
import { MatchSimulator } from './simulator.js';
import type { ChatMessage, MatchSummary, PubSubEvent } from './types.js';
import { MatchWebSocketHub } from './ws.js';

export interface ServerOptions {
  dbPath?: string;
  enableSimulator?: boolean;
  ballIntervalMs?: number;
  enableRedis?: boolean;
}

export interface KrikbuzzServer {
  app: express.Express;
  server: http.Server;
  db: Database;
  pubsub: PubSubBus;
  wsHub: MatchWebSocketHub;
  simulator: MatchSimulator;
  close: () => Promise<void>;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function createKrikbuzzServer(options: ServerOptions = {}): Promise<KrikbuzzServer> {
  const db = await Database.open(options.dbPath ?? config.dbPath);
  const pubsub = new PubSubBus();
  if (options.enableRedis !== false) {
    await pubsub.init();
  }

  const app = express();
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '512kb' }));

  const server = http.createServer(app);
  const wsHub = new MatchWebSocketHub(server, db);
  const simulator = new MatchSimulator(
    db,
    pubsub,
    'demo',
    options.ballIntervalMs ?? config.ballIntervalMs,
  );
  const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000);

  // Periodically prune stale rate limit windows
  const pruneTimer = setInterval(() => chatRateLimiter.prune(), 60_000);

  // Subscribe WS Hub (and replica DB sync in multi-instance Redis mode) to Pub/Sub events
  const unsubscribe = pubsub.subscribe((event: PubSubEvent, fromRemote: boolean) => {
    if (fromRemote) {
      // Keep local replica consistent across Redis-scaled instances (G1)
      if (event.type === 'ball') {
        db.insertBall(event.ball);
      } else if (event.type === 'commentary') {
        db.updateBallCommentary(event.matchId, event.seq, event.commentary, event.source);
      } else if (event.type === 'chat') {
        db.insertChatMessage(event.message);
      } else if (event.type === 'innings_summary') {
        db.saveInningsSummary(event.matchId, event.summary);
      }
    }
    wsHub.handlePubSubEvent(event);
  });

  // =========================================================================
  // Health & Stats
  // =========================================================================

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      pubsub: pubsub.mode,
      ai: getAiProviderStatus(),
      ws: wsHub.getStats(),
      simulatorRunning: simulator.isRunning(),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/api/stats', (_req: Request, res: Response) => {
    res.json({
      instanceId: config.instanceId,
      pubsub: pubsub.mode,
      ai: getAiProviderStatus(),
      ws: wsHub.getStats(),
      simulatorRunning: simulator.isRunning(),
      ballIntervalMs: simulator.getIntervalMs(),
      pushSubscribers: db.countPushSubscriptions(),
    });
  });

  // =========================================================================
  // Auth (M1) — role strictly enforced on server
  // =========================================================================

  app.post('/api/auth/signup', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !isValidEmail(email)) {
      res.status(400).json({ error: 'A valid email address is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
      return;
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    // Security: NEVER trust client-supplied role during signup; always assign 'fan'
    const user = db.createUser(email, name, hashPassword(password), 'fan');
    const token = signToken(user);

    res.status(201).json({
      token,
      user,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const found = db.findUserByEmail(email);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signToken(found.user);
    res.json({
      token,
      user: found.user,
    });
  });

  app.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
    const fresh = db.findUserById(req.user!.id);
    if (!fresh) {
      res.status(401).json({ error: 'User no longer exists.' });
      return;
    }
    res.json({ user: fresh });
  });

  // =========================================================================
  // Matches & Ball Feed (M2, M3)
  // =========================================================================

  app.get('/api/matches', (_req: Request, res: Response) => {
    const matches: MatchSummary[] = MATCHES.map((m) => {
      const state = db.getMatchState(m.id);
      const cycleBalls = db.getCycleBalls(m.id, state.cycle);
      const summaries = db.getInningsSummaries(m.id, state.cycle);
      const sc = computeScorecard(m, cycleBalls, state.cycle, state.lastSeq, summaries);
      return {
        id: m.id,
        title: m.title,
        venue: m.venue,
        format: m.format,
        maxOvers: m.maxOvers,
        status: m.isLiveDemo || cycleBalls.length > 0 ? sc.status : 'upcoming',
        teamA: {
          code: m.teamA.code,
          name: m.teamA.name,
          shortName: m.teamA.shortName,
          color: m.teamA.color,
        },
        teamB: {
          code: m.teamB.code,
          name: m.teamB.name,
          shortName: m.teamB.shortName,
          color: m.teamB.color,
        },
        score: `${sc.runs}/${sc.wickets}`,
        overs: sc.overs,
        runRate: sc.runRate,
        currentInnings: sc.currentInnings,
        target: sc.target,
        lastSeq: state.lastSeq,
        result: sc.result,
        isLiveDemo: m.isLiveDemo,
      };
    });

    res.json({ matches });
  });

  app.get('/api/matches/:id', (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchConfig = getMatchConfig(matchId);
    if (!matchConfig) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const state = db.getMatchState(matchId);
    const cycleBalls = db.getCycleBalls(matchId, state.cycle);
    const summaries = db.getInningsSummaries(matchId, state.cycle);
    const scorecard = computeScorecard(matchConfig, cycleBalls, state.cycle, state.lastSeq, summaries);

    res.json({
      match: {
        id: matchConfig.id,
        title: matchConfig.title,
        venue: matchConfig.venue,
        format: matchConfig.format,
        maxOvers: matchConfig.maxOvers,
        isLiveDemo: matchConfig.isLiveDemo,
      },
      scorecard,
      simulatorRunning: matchId === 'demo' ? simulator.isRunning() : false,
    });
  });

  app.get('/api/matches/:id/balls', (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchConfig = getMatchConfig(matchId);
    if (!matchConfig) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const rawSince = req.query.since;
    const since = rawSince !== undefined ? Math.max(0, Math.floor(Number(rawSince) || 0)) : 0;
    const state = db.getMatchState(matchId);

    // Optional pagination mode (`limit` / `offset` / `order`); omits `limit` to preserve full replay contract
    if (req.query.limit !== undefined) {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 20)));
      const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
      const order = req.query.order === 'asc' ? 'asc' : 'desc';
      const page = db.getBallsPaginated(matchId, since, limit, offset, order);
      res.json({
        balls: page.balls,
        since,
        lastSeq: state.lastSeq,
        cycle: state.cycle,
        total: page.total,
        limit,
        offset,
        hasMore: page.hasMore,
        nextOffset: page.nextOffset,
      });
      return;
    }

    const balls = db.getBallsSince(matchId, since);
    res.json({
      balls,
      since,
      lastSeq: state.lastSeq,
      cycle: state.cycle,
      total: balls.length,
      hasMore: false,
    });
  });

  // =========================================================================
  // Predictions & Leaderboard (M4)
  // =========================================================================

  app.post('/api/matches/:id/predictions', requireAuth, (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchConfig = getMatchConfig(matchId);
    if (!matchConfig) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = req.body?.bucket;

    if (innings !== 1 && innings !== 2) {
      res.status(400).json({ error: 'innings must be 1 or 2.' });
      return;
    }
    if (!Number.isInteger(over) || over < 1 || over > matchConfig.maxOvers) {
      res.status(400).json({ error: `over must be an integer between 1 and ${matchConfig.maxOvers}.` });
      return;
    }
    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: 'bucket must be one of "0-5", "6-10", or "11+".' });
      return;
    }

    const state = db.getMatchState(matchId);
    const cycleBalls = db.getCycleBalls(matchId, state.cycle);

    if (isOverLocked(matchConfig, innings as 1 | 2, over, cycleBalls)) {
      res.status(409).json({
        error: `Over ${over} of innings ${innings} is already locked because it has started or finished.`,
      });
      return;
    }

    const existing = db.findPrediction(matchId, state.cycle, req.user!.id, innings as 1 | 2, over);
    if (existing) {
      res.status(409).json({
        error: `You have already predicted "${existing.bucket}" for innings ${innings}, over ${over}.`,
      });
      return;
    }

    try {
      const prediction = db.createPrediction({
        matchId,
        cycle: state.cycle,
        userId: req.user!.id,
        userName: req.user!.name,
        innings: innings as 1 | 2,
        over,
        bucket,
      });

      res.status(201).json({ prediction });
    } catch {
      res.status(409).json({ error: 'Duplicate prediction for this over is not allowed.' });
    }
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (!getMatchConfig(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const state = db.getMatchState(matchId);
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 20)));
    const result = db.getUserPredictionsPaginated(matchId, req.user!.id, page, limit);
    res.json({ ...result, cycle: state.cycle });
  });

  app.get('/api/matches/:id/leaderboard', (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (!getMatchConfig(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 20)));
    const total = db.getLeaderboardTotal(matchId);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.max(1, Math.min(totalPages, Math.floor(Number(req.query.page) || 1)));
    const offset = (page - 1) * limit;
    const leaderboard = db.getLeaderboard(matchId, limit, offset);
    res.json({
      leaderboard,
      total,
      page,
      limit,
      totalPages,
      hasMore: page < totalPages,
    });
  });

  // =========================================================================
  // Fan Chat, Rate Limit (5 / 10s), AI Moderation (422) (M5)
  // =========================================================================

  app.get('/api/matches/:id/chat', (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (!getMatchConfig(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }
    const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 40)));
    const before = typeof req.query.before === 'string' && req.query.before.trim() ? req.query.before.trim() : undefined;
    const page = db.getRecentChatPaginated(matchId, limit, before);
    res.json(page);
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (!getMatchConfig(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Chat message text cannot be empty.' });
      return;
    }
    if (rawText.length > 280) {
      res.status(400).json({ error: 'Chat message cannot exceed 280 characters.' });
      return;
    }

    // Rate limit: 5 messages per 10 seconds per user per match
    const limitKey = `${matchId}:${req.user!.id}`;
    const rate = chatRateLimiter.check(limitKey);
    if (!rate.allowed) {
      const retrySec = Math.ceil(rate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: `Rate limit exceeded (max 5 messages per 10 seconds). Please wait ${retrySec}s.`,
        retryAfterMs: rate.retryAfterMs,
      });
      return;
    }

    // AI moderation (HTTP 422 on abusive content)
    const mod = await moderateChatMessage(rawText);
    if (!mod.allowed) {
      res.status(422).json({
        error: 'Message blocked by AI moderation.',
        reason: mod.reason || 'Abusive or inappropriate content is not permitted.',
        source: mod.source,
      });
      return;
    }

    const message: ChatMessage = {
      id: crypto.randomUUID(),
      matchId,
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      text: rawText,
      createdAt: new Date().toISOString(),
    };

    db.insertChatMessage(message);
    await pubsub.publish({
      type: 'chat',
      matchId,
      message,
    });

    res.status(201).json({
      message,
      rateLimit: { remaining: rate.remaining, windowMs: 10_000 },
    });
  });

  // =========================================================================
  // AI "Ask the Match" (M6b)
  // =========================================================================

  app.post('/api/matches/:id/ask', attachOptionalUser, async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    const matchConfig = getMatchConfig(matchId);
    if (!matchConfig) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ error: 'Question cannot be empty.' });
      return;
    }
    if (question.length > 300) {
      res.status(400).json({ error: 'Question cannot exceed 300 characters.' });
      return;
    }

    const state = db.getMatchState(matchId);
    const cycleBalls = db.getCycleBalls(matchId, state.cycle);
    const summaries = db.getInningsSummaries(matchId, state.cycle);
    const scorecard = computeScorecard(matchConfig, cycleBalls, state.cycle, state.lastSeq, summaries);

    const response = await askMatch(question, scorecard, cycleBalls);
    res.json(response);
  });

  // =========================================================================
  // Admin Simulation Controls (M1)
  // =========================================================================

  app.post('/api/matches/:id/simulate', requireAdmin, async (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (!getMatchConfig(matchId)) {
      res.status(404).json({ error: `Match '${matchId}' not found.` });
      return;
    }

    try {
      const result = await simulator.tick(matchId);
      res.json({
        ball: result.ball,
        scorecard: result.scorecard,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/matches/:id/simulator/toggle', requireAdmin, (req: Request, res: Response) => {
    const matchId = String(req.params.id);
    if (matchId !== 'demo') {
      res.status(400).json({ error: 'Auto-simulator is only attached to the demo match.' });
      return;
    }
    const desired = typeof req.body?.running === 'boolean' ? req.body.running : !simulator.isRunning();
    if (desired) {
      simulator.start();
    } else {
      simulator.stop();
    }
    res.json({
      matchId,
      running: simulator.isRunning(),
      intervalMs: simulator.getIntervalMs(),
    });
  });

  // =========================================================================
  // Web Push Subscriptions (Bonus)
  // =========================================================================

  app.post('/api/notifications/subscribe', attachOptionalUser, (req: Request, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Subscription endpoint is required.' });
      return;
    }
    const keys = req.body?.keys as { p256dh?: string; auth?: string } | undefined;
    db.savePushSubscription(req.user?.id ?? null, endpoint, keys?.p256dh, keys?.auth);
    res.status(201).json({ subscribed: true });
  });

  // =========================================================================
  // Serve Built Frontend (SPA) in Production / Single-Server Mode
  // =========================================================================

  const clientDistPath = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(
      express.static(clientDistPath, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );

    // Return 404 for missing static assets so browsers never get index.html with text/html MIME type
    app.get(/^(?!\/api\/|\/ws).*/, (req: Request, res: Response) => {
      if (
        req.path.startsWith('/assets/') ||
        /\.(js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|wasm|json|webmanifest)$/i.test(req.path)
      ) {
        res.status(404).json({ error: 'Asset not found' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  // Error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  // Start always-live demo simulator if enabled
  if (options.enableSimulator ?? config.simulatorEnabled) {
    // Seed a handful of opening balls immediately so first-time visitors see rich live stats right away
    const demoState = db.getMatchState('demo');
    if (demoState.lastSeq === 0) {
      for (let i = 0; i < 4; i += 1) {
        await simulator.tick('demo');
      }
    }
    simulator.start();
  }

  return {
    app,
    server,
    db,
    pubsub,
    wsHub,
    simulator,
    async close() {
      clearInterval(pruneTimer);
      simulator.stop();
      unsubscribe();
      wsHub.close();
      await pubsub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
