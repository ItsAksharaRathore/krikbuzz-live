import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { computeScorecard, getMatchConfig } from './cricket.js';
import type { Database } from './db.js';
import type { BallRecord, PubSubEvent } from './types.js';

interface ClientMeta {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  buffer: { seq: number; payload: string }[];
  isAlive: boolean;
}

/**
 * High-fan-out WebSocket hub mounted at `/ws?matchId=<id>&since=<seq>`.
 *
 * Replay guarantee (M3):
 * - When a client connects with `since`, we register it immediately in `replaying`
 *   mode so any live ball arriving while we query DB is captured into `client.buffer`.
 * - We stream all stored balls with `seq > since` in strictly ascending `seq` order.
 * - We drain `client.buffer` sorted by `seq`, skipping any `seq <= lastSentSeq`.
 * - Zero missed balls, zero duplicates, strictly increasing `seq`.
 */
export class MatchWebSocketHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<ClientMeta>>();
  private heartbeatTimer: NodeJS.Timeout;
  private db: Database;

  public totalBallsBroadcast = 0;
  public lastBroadcastMs = 0;

  constructor(server: HttpServer, db: Database) {
    this.db = db;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      this.handleConnection(ws, req.url || '/ws');
    });

    // Heartbeat to prune half-open mobile connections
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            client.ws.terminate();
            clients.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);
  }

  private getRoom(matchId: string): Set<ClientMeta> {
    let set = this.rooms.get(matchId);
    if (!set) {
      set = new Set<ClientMeta>();
      this.rooms.set(matchId, set);
    }
    return set;
  }

  private safeSend(ws: WebSocket, payload: string): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    // Basic backpressure protection for slow clients
    if (ws.bufferedAmount > 4 * 1024 * 1024) {
      ws.terminate();
      return;
    }
    ws.send(payload);
  }

  private handleConnection(ws: WebSocket, rawUrl: string): void {
    const parsed = new URL(rawUrl, 'http://localhost');
    const matchId = parsed.searchParams.get('matchId') || 'demo';
    const sinceParam = parsed.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Number(sinceParam) : NaN;
    const validSince = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : null;

    const matchConfig = getMatchConfig(matchId);
    if (!matchConfig) {
      ws.send(JSON.stringify({ type: 'error', error: `Unknown matchId: ${matchId}` }));
      ws.close(1008, 'Unknown matchId');
      return;
    }

    const client: ClientMeta = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: validSince ?? -1,
      buffer: [],
      isAlive: true,
    };

    const room = this.getRoom(matchId);
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) {
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      room.delete(client);
    });

    // Optional client ping/sync message
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as { type?: string; since?: number };
        if (msg.type === 'ping') {
          this.safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (msg.type === 'replay' && typeof msg.since === 'number' && Number.isFinite(msg.since)) {
          this.replayIntoClient(client, Math.max(0, Math.floor(msg.since)));
        }
      } catch {
        // ignore malformed client frames
      }
    });

    // Send initial scorecard snapshot
    const state = this.db.getMatchState(matchId);
    const cycleBalls = this.db.getCycleBalls(matchId, state.cycle);
    const summaries = this.db.getInningsSummaries(matchId, state.cycle);
    const scorecard = computeScorecard(matchConfig, cycleBalls, state.cycle, state.lastSeq, summaries);
    this.safeSend(
      ws,
      JSON.stringify({
        type: 'snapshot',
        matchId,
        lastSeq: state.lastSeq,
        scorecard,
      }),
    );

    // Execute replay if `since` was provided (exact contract: every ball after `since`, in order, BEFORE live ones)
    if (validSince !== null) {
      this.replayIntoClient(client, validSince);
    } else {
      client.lastSentSeq = state.lastSeq;
      client.replaying = false;
      this.flushBuffer(client);
    }
  }

  private replayIntoClient(client: ClientMeta, sinceSeq: number): void {
    client.replaying = true;
    client.lastSentSeq = sinceSeq;

    const missedBalls: BallRecord[] = this.db.getBallsSince(client.matchId, sinceSeq);
    for (const ball of missedBalls) {
      if (ball.seq <= client.lastSentSeq) continue;
      const msg = JSON.stringify({
        type: 'ball',
        seq: ball.seq,
        replayed: true,
        matchId: ball.matchId,
        ball,
      });
      this.safeSend(client.ws, msg);
      client.lastSentSeq = ball.seq;
    }

    this.flushBuffer(client);
    client.replaying = false;
    this.safeSend(
      client.ws,
      JSON.stringify({
        type: 'replay_complete',
        matchId: client.matchId,
        since: sinceSeq,
        replayedCount: missedBalls.length,
        lastSeq: client.lastSentSeq,
      }),
    );
  }

  private flushBuffer(client: ClientMeta): void {
    if (client.buffer.length === 0) return;
    client.buffer.sort((a, b) => a.seq - b.seq);
    for (const item of client.buffer) {
      if (item.seq <= client.lastSentSeq) continue;
      this.safeSend(client.ws, item.payload);
      client.lastSentSeq = item.seq;
    }
    client.buffer = [];
  }

  /**
   * Fans out a PubSubEvent to every connected socket for that match.
   * Serializes JSON ONCE per broadcast for high fan-out efficiency.
   */
  handlePubSubEvent(event: PubSubEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) return;

    if (event.type === 'ball') {
      const start = performance.now();
      const payload = JSON.stringify({
        type: 'ball',
        seq: event.ball.seq,
        replayed: false,
        matchId: event.matchId,
        ball: event.ball,
        scorecard: event.scorecard,
        broadcastTs: event.broadcastTs,
      });

      for (const client of room) {
        if (client.replaying) {
          client.buffer.push({ seq: event.ball.seq, payload });
        } else if (event.ball.seq > client.lastSentSeq) {
          this.safeSend(client.ws, payload);
          client.lastSentSeq = event.ball.seq;
        }
      }

      this.lastBroadcastMs = Number((performance.now() - start).toFixed(2));
      this.totalBallsBroadcast += 1;
      return;
    }

    // All other real-time events (commentary patch, chat, leaderboard, prediction_scored, innings_summary, sim_status)
    const payload = JSON.stringify(event);
    for (const client of room) {
      this.safeSend(client.ws, payload);
    }
  }

  getStats(): {
    connectedClients: number;
    rooms: Record<string, number>;
    totalBallsBroadcast: number;
    lastBroadcastMs: number;
  } {
    const rooms: Record<string, number> = {};
    let total = 0;
    for (const [matchId, clients] of this.rooms.entries()) {
      rooms[matchId] = clients.size;
      total += clients.size;
    }
    return {
      connectedClients: total,
      rooms,
      totalBallsBroadcast: this.totalBallsBroadcast,
      lastBroadcastMs: this.lastBroadcastMs,
    };
  }

  close(): void {
    clearInterval(this.heartbeatTimer);
    this.wss.close();
  }
}
