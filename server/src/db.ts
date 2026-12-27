import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { hashPassword } from './auth.js';
import { config } from './config.js';
import { DEMO_MATCH, MATCHES, SECONDARY_MATCH, scorePrediction } from './cricket.js';
import type {
  BallRecord,
  ChatMessage,
  ExtraType,
  InningsSummary,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  User,
  UserRole,
  WicketType,
} from './types.js';

type RowObject = Record<string, string | number | Uint8Array | null>;

function rowsFromExec(result: { columns: string[]; values: (string | number | Uint8Array | null)[][] }[]): RowObject[] {
  if (!result.length) return [];
  const { columns, values } = result[0];
  return values.map((vals) => {
    const obj: RowObject = {};
    for (let i = 0; i < columns.length; i += 1) {
      obj[columns[i]] = vals[i];
    }
    return obj;
  });
}

export class Database {
  private db: SqlJsDatabase;
  private filePath: string;
  private dirty = false;
  private flushTimer: NodeJS.Timeout | null = null;
  private closed = false;

  private constructor(db: SqlJsDatabase, filePath: string) {
    this.db = db;
    this.filePath = filePath;
  }

  static async open(filePath: string = config.dbPath): Promise<Database> {
    const SQL = await initSqlJs();
    const isMemory = filePath === ':memory:';
    let db: SqlJsDatabase;

    if (!isMemory && fs.existsSync(filePath)) {
      const bytes = fs.readFileSync(filePath);
      db = new SQL.Database(bytes);
    } else {
      db = new SQL.Database();
    }

    const instance = new Database(db, filePath);
    instance.initSchema();
    instance.seedDefaults();
    if (!isMemory) {
      instance.flushNow();
    }
    return instance;
  }

  private initSchema(): void {
    this.db.run(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'admin')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS match_state (
        match_id TEXT PRIMARY KEY,
        cycle INTEGER NOT NULL DEFAULT 1,
        last_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
        over_number INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        over_label TEXT NOT NULL,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        striker TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        batsman_runs INTEGER NOT NULL,
        extra_runs INTEGER NOT NULL,
        total_runs INTEGER NOT NULL,
        extra_type TEXT NOT NULL,
        is_legal INTEGER NOT NULL,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT NOT NULL,
        dismissed_batter TEXT,
        fielder TEXT,
        score_runs INTEGER NOT NULL,
        score_wickets INTEGER NOT NULL,
        score_overs TEXT NOT NULL,
        shot_tag TEXT NOT NULL,
        commentary TEXT,
        commentary_source TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, seq);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
        over_number INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
        actual_runs INTEGER,
        actual_bucket TEXT,
        points INTEGER,
        scored INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        scored_at TEXT,
        UNIQUE(match_id, cycle, user_id, innings, over_number)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, cycle, innings, over_number);
      CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(match_id, user_id);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL CHECK(innings IN (1, 2)),
        batting_team TEXT NOT NULL,
        runs INTEGER NOT NULL,
        wickets INTEGER NOT NULL,
        overs TEXT NOT NULL,
        summary TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT,
        auth TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();

    // Ensure match_state rows exist
    for (const match of MATCHES) {
      const existing = this.queryOne(`SELECT match_id FROM match_state WHERE match_id = ?`, [match.id]);
      if (!existing) {
        this.db.run(
          `INSERT INTO match_state (match_id, cycle, last_seq, updated_at) VALUES (?, 1, 0, ?)`,
          [match.id, now],
        );
        this.markDirty();
      }
    }

    // Seed admin user (server-side role only)
    const adminRow = this.queryOne(`SELECT id FROM users WHERE email = ?`, [config.adminEmail]);
    if (!adminRow) {
      this.db.run(
        `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)`,
        [crypto.randomUUID(), config.adminEmail, config.adminName, hashPassword(config.adminPassword), now],
      );
      this.markDirty();
    }

    // Ensure demo match has seed commentary welcome message if empty
    const demoChatCount = this.queryOne(`SELECT COUNT(*) as c FROM chat_messages WHERE match_id = ?`, [DEMO_MATCH.id]);
    if (Number(demoChatCount?.c ?? 0) === 0) {
      this.db.run(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at) VALUES (?, ?, 'system', 'Krikbuzz Host', 'admin', ?, ?)`,
        [crypto.randomUUID(), DEMO_MATCH.id, 'Welcome to Krikbuzz Live! Predict the next over runs bucket before it locks and drop your takes here.', now],
      );
      this.markDirty();
    }

    // Keep secondary match state initialized
    const secExists = this.queryOne(`SELECT match_id FROM match_state WHERE match_id = ?`, [SECONDARY_MATCH.id]);
    if (!secExists) {
      this.db.run(
        `INSERT INTO match_state (match_id, cycle, last_seq, updated_at) VALUES (?, 1, 0, ?)`,
        [SECONDARY_MATCH.id, now],
      );
      this.markDirty();
    }
  }

  private markDirty(immediate = false): void {
    if (this.filePath === ':memory:' || this.closed) return;
    this.dirty = true;
    if (immediate) {
      this.flushNow();
      return;
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushNow();
      }, 200);
    }
  }

  flushNow(): void {
    if (!this.dirty || this.filePath === ':memory:' || this.closed) return;
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const data = this.db.export();
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
    this.dirty = false;
  }

  close(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushNow();
    this.closed = true;
    this.db.close();
  }

  private queryAll(sql: string, params: (string | number | null)[] = []): RowObject[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: RowObject[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as RowObject);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  private queryOne(sql: string, params: (string | number | null)[] = []): RowObject | null {
    const rows = this.queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  // ---- Users ----

  createUser(email: string, name: string, passwordHash: string, role: UserRole = 'fan'): User {
    const id = crypto.randomUUID();
    const normalizedEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    const createdAt = new Date().toISOString();
    this.db.run(
      `INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, normalizedEmail, cleanName, passwordHash, role, createdAt],
    );
    this.markDirty(true);
    return { id, email: normalizedEmail, name: cleanName, role, createdAt };
  }

  findUserByEmail(email: string): { user: User; passwordHash: string } | null {
    const row = this.queryOne(
      `SELECT id, email, name, password_hash, role, created_at FROM users WHERE email = ?`,
      [email.trim().toLowerCase()],
    );
    if (!row) return null;
    return {
      user: {
        id: String(row.id),
        email: String(row.email),
        name: String(row.name),
        role: row.role as UserRole,
        createdAt: String(row.created_at),
      },
      passwordHash: String(row.password_hash),
    };
  }

  findUserById(id: string): User | null {
    const row = this.queryOne(
      `SELECT id, email, name, role, created_at FROM users WHERE id = ?`,
      [id],
    );
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      createdAt: String(row.created_at),
    };
  }

  // ---- Match State & Balls ----

  getMatchState(matchId: string): { cycle: number; lastSeq: number } {
    const row = this.queryOne(
      `SELECT cycle, last_seq FROM match_state WHERE match_id = ?`,
      [matchId],
    );
    if (!row) {
      const now = new Date().toISOString();
      this.db.run(
        `INSERT OR IGNORE INTO match_state (match_id, cycle, last_seq, updated_at) VALUES (?, 1, 0, ?)`,
        [matchId, now],
      );
      this.markDirty();
      return { cycle: 1, lastSeq: 0 };
    }
    return { cycle: Number(row.cycle), lastSeq: Number(row.last_seq) };
  }

  advanceCycle(matchId: string): number {
    const state = this.getMatchState(matchId);
    const nextCycle = state.cycle + 1;
    this.db.run(
      `UPDATE match_state SET cycle = ?, updated_at = ? WHERE match_id = ?`,
      [nextCycle, new Date().toISOString(), matchId],
    );
    this.markDirty();
    return nextCycle;
  }

  insertBall(ball: BallRecord): boolean {
    const existing = this.queryOne(
      `SELECT seq FROM balls WHERE match_id = ? AND seq = ?`,
      [ball.matchId, ball.seq],
    );
    if (existing) return false;

    this.db.run(
      `INSERT INTO balls (
        id, match_id, seq, cycle, innings, over_number, ball_in_over, over_label,
        batting_team, bowling_team, striker, non_striker, bowler,
        batsman_runs, extra_runs, total_runs, extra_type, is_legal,
        is_wicket, wicket_type, dismissed_batter, fielder,
        score_runs, score_wickets, score_overs, shot_tag,
        commentary, commentary_source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ball.id,
        ball.matchId,
        ball.seq,
        ball.cycle,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.overLabel,
        ball.battingTeam,
        ball.bowlingTeam,
        ball.striker,
        ball.nonStriker,
        ball.bowler,
        ball.batsmanRuns,
        ball.extraRuns,
        ball.totalRuns,
        ball.extraType,
        ball.isLegal ? 1 : 0,
        ball.isWicket ? 1 : 0,
        ball.wicketType,
        ball.dismissedBatter,
        ball.fielder,
        ball.scoreAfter.runs,
        ball.scoreAfter.wickets,
        ball.scoreAfter.overs,
        ball.shotTag,
        ball.commentary,
        ball.commentarySource,
        ball.createdAt,
      ],
    );

    this.db.run(
      `UPDATE match_state SET last_seq = MAX(last_seq, ?), cycle = MAX(cycle, ?), updated_at = ? WHERE match_id = ?`,
      [ball.seq, ball.cycle, ball.createdAt, ball.matchId],
    );
    this.markDirty();
    return true;
  }

  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'grounded-fallback',
  ): void {
    this.db.run(
      `UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?`,
      [commentary, source, matchId, seq],
    );
    this.markDirty();
  }

  private mapBallRow(row: RowObject): BallRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      seq: Number(row.seq),
      cycle: Number(row.cycle),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_number),
      ballInOver: Number(row.ball_in_over),
      overLabel: String(row.over_label),
      battingTeam: String(row.batting_team),
      bowlingTeam: String(row.bowling_team),
      striker: String(row.striker),
      nonStriker: String(row.non_striker),
      bowler: String(row.bowler),
      batsmanRuns: Number(row.batsman_runs),
      extraRuns: Number(row.extra_runs),
      totalRuns: Number(row.total_runs),
      extraType: String(row.extra_type) as ExtraType,
      isLegal: Number(row.is_legal) === 1,
      isWicket: Number(row.is_wicket) === 1,
      wicketType: String(row.wicket_type) as WicketType,
      dismissedBatter: row.dismissed_batter ? String(row.dismissed_batter) : null,
      fielder: row.fielder ? String(row.fielder) : null,
      scoreAfter: {
        runs: Number(row.score_runs),
        wickets: Number(row.score_wickets),
        overs: String(row.score_overs),
      },
      shotTag: String(row.shot_tag),
      commentary: row.commentary ? String(row.commentary) : null,
      commentarySource: row.commentary_source
        ? (String(row.commentary_source) as 'llm' | 'grounded-fallback')
        : null,
      createdAt: String(row.created_at),
    };
  }

  getBallsSince(matchId: string, sinceSeq: number): BallRecord[] {
    const rows = this.queryAll(
      `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`,
      [matchId, sinceSeq],
    );
    return rows.map((r) => this.mapBallRow(r));
  }

  getBallsPaginated(
    matchId: string,
    sinceSeq: number,
    limit: number,
    offset: number,
    order: 'asc' | 'desc' = 'desc',
  ): { balls: BallRecord[]; total: number; hasMore: boolean; nextOffset: number | null } {
    const countRow = this.queryOne(
      `SELECT COUNT(*) as c FROM balls WHERE match_id = ? AND seq > ?`,
      [matchId, sinceSeq],
    );
    const total = Number(countRow?.c ?? 0);
    const dir = order === 'asc' ? 'ASC' : 'DESC';
    const rows = this.queryAll(
      `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ${dir} LIMIT ? OFFSET ?`,
      [matchId, sinceSeq, limit, offset],
    );
    const balls = rows.map((r) => this.mapBallRow(r));
    const hasMore = offset + balls.length < total;
    return {
      balls,
      total,
      hasMore,
      nextOffset: hasMore ? offset + balls.length : null,
    };
  }

  getCycleBalls(matchId: string, cycle: number): BallRecord[] {
    const rows = this.queryAll(
      `SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC`,
      [matchId, cycle],
    );
    return rows.map((r) => this.mapBallRow(r));
  }

  // ---- Innings Summaries ----

  saveInningsSummary(matchId: string, summary: InningsSummary): void {
    this.db.run(
      `INSERT OR REPLACE INTO innings_summaries (
        id, match_id, cycle, innings, batting_team, runs, wickets, overs, summary, highlights_json, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        matchId,
        summary.cycle,
        summary.innings,
        summary.battingTeam,
        summary.runs,
        summary.wickets,
        summary.overs,
        summary.summary,
        JSON.stringify(summary.highlights),
        summary.source,
        summary.createdAt,
      ],
    );
    this.markDirty();
  }

  getInningsSummaries(matchId: string, cycle?: number): InningsSummary[] {
    const rows = cycle !== undefined
      ? this.queryAll(
          `SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC`,
          [matchId, cycle],
        )
      : this.queryAll(
          `SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY cycle DESC, innings ASC`,
          [matchId],
        );

    return rows.map((row) => {
      let highlights: string[] = [];
      try {
        highlights = JSON.parse(String(row.highlights_json));
      } catch {
        highlights = [];
      }
      return {
        innings: Number(row.innings) as 1 | 2,
        cycle: Number(row.cycle),
        battingTeam: String(row.batting_team),
        runs: Number(row.runs),
        wickets: Number(row.wickets),
        overs: String(row.overs),
        summary: String(row.summary),
        highlights,
        source: String(row.source) as 'llm' | 'grounded-fallback',
        createdAt: String(row.created_at),
      };
    });
  }

  // ---- Predictions ----

  createPrediction(params: {
    matchId: string;
    cycle: number;
    userId: string;
    userName: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): PredictionRecord {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db.run(
      `INSERT INTO predictions (
        id, match_id, cycle, user_id, user_name, innings, over_number, bucket, scored, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        id,
        params.matchId,
        params.cycle,
        params.userId,
        params.userName,
        params.innings,
        params.over,
        params.bucket,
        createdAt,
      ],
    );
    this.markDirty(true);
    return {
      id,
      matchId: params.matchId,
      cycle: params.cycle,
      userId: params.userId,
      userName: params.userName,
      innings: params.innings,
      over: params.over,
      bucket: params.bucket,
      actualRuns: null,
      actualBucket: null,
      points: null,
      scored: false,
      createdAt,
      scoredAt: null,
    };
  }

  private mapPredictionRow(row: RowObject): PredictionRecord {
    return {
      id: String(row.id),
      matchId: String(row.match_id),
      cycle: Number(row.cycle),
      userId: String(row.user_id),
      userName: String(row.user_name),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_number),
      bucket: String(row.bucket) as PredictionBucket,
      actualRuns: row.actual_runs !== null ? Number(row.actual_runs) : null,
      actualBucket: row.actual_bucket ? (String(row.actual_bucket) as PredictionBucket) : null,
      points: row.points !== null ? Number(row.points) : null,
      scored: Number(row.scored) === 1,
      createdAt: String(row.created_at),
      scoredAt: row.scored_at ? String(row.scored_at) : null,
    };
  }

  findPrediction(matchId: string, cycle: number, userId: string, innings: 1 | 2, over: number): PredictionRecord | null {
    const row = this.queryOne(
      `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? AND innings = ? AND over_number = ?`,
      [matchId, cycle, userId, innings, over],
    );
    return row ? this.mapPredictionRow(row) : null;
  }

  getUserPredictionsPaginated(
    matchId: string,
    userId: string,
    page = 1,
    limit = 10,
  ): { predictions: PredictionRecord[]; total: number; page: number; limit: number; totalPages: number; hasMore: boolean } {
    const countRow = this.queryOne(
      `SELECT COUNT(*) as c FROM predictions WHERE match_id = ? AND user_id = ?`,
      [matchId, userId],
    );
    const total = Number(countRow?.c ?? 0);
    const safeLimit = Math.max(1, Math.min(100, limit));
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const safePage = Math.max(1, Math.min(totalPages, page));
    const offset = (safePage - 1) * safeLimit;
    const rows = this.queryAll(
      `SELECT * FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [matchId, userId, safeLimit, offset],
    );
    return {
      predictions: rows.map((r) => this.mapPredictionRow(r)),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages,
      hasMore: safePage < totalPages,
    };
  }

  scoreOverPredictions(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number,
  ): {
    actualBucket: PredictionBucket;
    results: { userId: string; userName: string; bucket: PredictionBucket; points: number }[];
  } {
    const pendingRows = this.queryAll(
      `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ? AND scored = 0`,
      [matchId, cycle, innings, over],
    );

    const now = new Date().toISOString();
    const results: { userId: string; userName: string; bucket: PredictionBucket; points: number }[] = [];
    let actualBucket: PredictionBucket = actualRuns <= 5 ? '0-5' : actualRuns <= 10 ? '6-10' : '11+';

    for (const row of pendingRows) {
      const bucket = String(row.bucket) as PredictionBucket;
      const scored = scorePrediction(bucket, actualRuns);
      actualBucket = scored.actualBucket;
      this.db.run(
        `UPDATE predictions SET actual_runs = ?, actual_bucket = ?, points = ?, scored = 1, scored_at = ? WHERE id = ?`,
        [actualRuns, scored.actualBucket, scored.points, now, String(row.id)],
      );
      results.push({
        userId: String(row.user_id),
        userName: String(row.user_name),
        bucket,
        points: scored.points,
      });
    }

    if (results.length > 0) {
      this.markDirty(true);
    }

    return { actualBucket, results };
  }

  getLeaderboard(matchId: string, limit = 50, offset = 0): LeaderboardEntry[] {
    const rows = this.queryAll(
      `SELECT
         user_id,
         MAX(user_name) AS user_name,
         COALESCE(SUM(CASE WHEN scored = 1 THEN points ELSE 0 END), 0) AS points,
         COALESCE(SUM(CASE WHEN scored = 1 AND points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
         COALESCE(SUM(CASE WHEN scored = 1 AND points = 3 THEN 1 ELSE 0 END), 0) AS adjacent_hits,
         COALESCE(SUM(CASE WHEN scored = 1 THEN 1 ELSE 0 END), 0) AS total_scored,
         COUNT(*) AS total_predictions
       FROM predictions
       WHERE match_id = ?
       GROUP BY user_id
       ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, total_scored ASC, user_name ASC
       LIMIT ? OFFSET ?`,
      [matchId, limit, offset],
    );

    return rows.map((row, idx) => ({
      rank: offset + idx + 1,
      userId: String(row.user_id),
      userName: String(row.user_name),
      points: Number(row.points),
      exactHits: Number(row.exact_hits),
      adjacentHits: Number(row.adjacent_hits),
      totalScored: Number(row.total_scored),
      totalPredictions: Number(row.total_predictions),
    }));
  }

  getLeaderboardTotal(matchId: string): number {
    const row = this.queryOne(
      `SELECT COUNT(DISTINCT user_id) as c FROM predictions WHERE match_id = ?`,
      [matchId],
    );
    return Number(row?.c ?? 0);
  }

  // ---- Chat ----

  insertChatMessage(msg: ChatMessage): void {
    this.db.run(
      `INSERT OR IGNORE INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, msg.createdAt],
    );
    this.markDirty();
  }

  getRecentChatPaginated(
    matchId: string,
    limit = 40,
    beforeIso?: string,
  ): { messages: ChatMessage[]; hasMore: boolean; nextCursor: string | null } {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = beforeIso
      ? this.queryAll(
          `SELECT * FROM (
             SELECT * FROM chat_messages WHERE match_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`,
          [matchId, beforeIso, safeLimit + 1],
        )
      : this.queryAll(
          `SELECT * FROM (
             SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
           ) ORDER BY created_at ASC`,
          [matchId, safeLimit + 1],
        );

    const hasMore = rows.length > safeLimit;
    const sliced = hasMore ? rows.slice(rows.length - safeLimit) : rows;
    const messages = sliced.map((row) => ({
      id: String(row.id),
      matchId: String(row.match_id),
      userId: String(row.user_id),
      userName: String(row.user_name),
      userRole: String(row.user_role) as UserRole,
      text: String(row.text),
      createdAt: String(row.created_at),
    }));
    return {
      messages,
      hasMore,
      nextCursor: hasMore && messages.length > 0 ? messages[0].createdAt : null,
    };
  }

  // ---- Push Subscriptions ----

  savePushSubscription(userId: string | null, endpoint: string, p256dh?: string, auth?: string): void {
    this.db.run(
      `INSERT OR REPLACE INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), userId, endpoint, p256dh ?? null, auth ?? null, new Date().toISOString()],
    );
    this.markDirty();
  }

  countPushSubscriptions(): number {
    const row = this.queryOne(`SELECT COUNT(*) as c FROM push_subscriptions`);
    return Number(row?.c ?? 0);
  }
}

export function unusedRowsCheck(): unknown {
  return rowsFromExec([]);
}
