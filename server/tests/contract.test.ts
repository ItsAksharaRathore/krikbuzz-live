import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { createKrikbuzzServer, type KrikbuzzServer } from '../src/app.js';
import { config } from '../src/config.js';

let appInstance: KrikbuzzServer;
let baseUrl: string;
let wsBaseUrl: string;

before(async () => {
  appInstance = await createKrikbuzzServer({
    dbPath: ':memory:',
    enableSimulator: false,
    enableRedis: false,
  });
  await new Promise<void>((resolve) => {
    appInstance.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = appInstance.server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

after(async () => {
  await appInstance.close();
});

async function postJson(path: string, body: unknown, token?: string): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe('Krikbuzz Live API & WS Contract', () => {
  let fanToken = '';
  let adminToken = '';

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string };
    assert.equal(body.status, 'ok');
  });

  it('POST /api/auth/signup and login enforce roles on server', async () => {
    const signup = await postJson('/api/auth/signup', {
      name: 'Priya',
      email: 'priya@test.local',
      password: 'password123',
      role: 'admin', // attempted privilege escalation must be ignored!
    });
    assert.equal(signup.status, 201);
    assert.ok(typeof signup.data.token === 'string');
    const user = signup.data.user as { role: string };
    assert.equal(user.role, 'fan');
    fanToken = signup.data.token as string;

    const adminLogin = await postJson('/api/auth/login', {
      email: config.adminEmail,
      password: config.adminPassword,
    });
    assert.equal(adminLogin.status, 200);
    adminToken = adminLogin.data.token as string;
    assert.equal((adminLogin.data.user as { role: string }).role, 'admin');
  });

  it('POST /api/matches/demo/simulate is admin-only (401 guest, 403 fan, 200 admin)', async () => {
    const unauth = await postJson('/api/matches/demo/simulate', {});
    assert.equal(unauth.status, 401);

    const fanRes = await postJson('/api/matches/demo/simulate', {}, fanToken);
    assert.equal(fanRes.status, 403);

    const adminRes = await postJson('/api/matches/demo/simulate', {}, adminToken);
    assert.equal(adminRes.status, 200);
    assert.equal((adminRes.data.ball as { seq: number }).seq, 1);
  });

  it('GET /api/matches and GET /api/matches/demo/balls?since=<seq> work accurately', async () => {
    await postJson('/api/matches/demo/simulate', {}, adminToken); // seq 2
    await postJson('/api/matches/demo/simulate', {}, adminToken); // seq 3

    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesData = (await matchesRes.json()) as { matches: { id: string }[] };
    assert.ok(matchesData.matches.some((m) => m.id === 'demo'));

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(ballsRes.status, 200);
    const ballsData = (await ballsRes.json()) as { balls: { seq: number }[] };
    assert.deepEqual(
      ballsData.balls.map((b) => b.seq),
      [2, 3],
    );
  });

  it('WebSocket /ws?matchId=demo&since=1 replays missed balls in order before live ones', async () => {
    const receivedSeqs: number[] = [];
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=1`);

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS timeout')), 4000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length === 2) {
            // Now trigger live ball seq 4
            void postJson('/api/matches/demo/simulate', {}, adminToken);
          }
          if (receivedSeqs.length === 3) {
            clearTimeout(timeout);
            ws.close();
            resolve();
          }
        }
      });
      ws.on('error', reject);
    });

    assert.deepEqual(receivedSeqs, [2, 3, 4]);
  });

  it('Predictions enforce locking, no doubles, valid buckets, and leaderboard endpoint', async () => {
    // Over 1 is locked (seq 1..4 already bowled)
    const locked = await postJson('/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, fanToken);
    assert.equal(locked.status, 409);

    // Invalid bucket
    const badBucket = await postJson('/api/matches/demo/predictions', { innings: 1, over: 2, bucket: '20+' }, fanToken);
    assert.equal(badBucket.status, 400);

    // Valid prediction on over 2
    const ok = await postJson('/api/matches/demo/predictions', { innings: 1, over: 2, bucket: '6-10' }, fanToken);
    assert.equal(ok.status, 201);

    // Duplicate prediction rejected
    const dup = await postJson('/api/matches/demo/predictions', { innings: 1, over: 2, bucket: '0-5' }, fanToken);
    assert.equal(dup.status, 409);

    // Advance until over 2 completes so prediction is scored
    for (let i = 0; i < 20; i += 1) {
      const r = await postJson('/api/matches/demo/simulate', {}, adminToken);
      const ball = r.data.ball as { over: number };
      if (ball.over >= 3) break;
    }

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbData = (await lbRes.json()) as { leaderboard: { userName: string; totalScored: number }[] };
    assert.ok(lbData.leaderboard.length >= 1);
    assert.equal(lbData.leaderboard[0].userName, 'Priya');
    assert.equal(lbData.leaderboard[0].totalScored, 1);
  });

  it('Fan chat enforces AI moderation (422) and rate limit (5 / 10s → 429)', async () => {
    const mod = await postJson('/api/matches/demo/chat', { text: 'Shut the hell up you idiot' }, fanToken);
    assert.equal(mod.status, 422);

    // Create a fresh user for clean rate-limit window
    const freshSignup = await postJson('/api/auth/signup', {
      name: 'Rohan',
      email: 'rohan@test.local',
      password: 'password123',
    });
    const rohanToken = freshSignup.data.token as string;

    for (let i = 1; i <= 5; i += 1) {
      const res = await postJson('/api/matches/demo/chat', { text: `Great shot #${i}!` }, rohanToken);
      assert.equal(res.status, 201);
    }

    const limited = await postJson('/api/matches/demo/chat', { text: 'Message #6 too fast!' }, rohanToken);
    assert.equal(limited.status, 429);
  });

  it('POST /api/matches/demo/ask returns grounded answers and refuses out-of-scope queries', async () => {
    const ok = await postJson('/api/matches/demo/ask', { question: 'Who is the top scorer?' });
    assert.equal(ok.status, 200);
    assert.ok(typeof ok.data.answer === 'string' && (ok.data.answer as string).length > 10);
    assert.equal(ok.data.grounded, true);
    assert.equal(ok.data.refused, false);

    const refused = await postJson('/api/matches/demo/ask', { question: 'What is the ticket price and weather?' });
    assert.equal(refused.status, 200);
    assert.equal(refused.data.refused, true);
  });

  it('Pagination endpoints work for balls, chat, predictions/me, and leaderboard', async () => {
    const ballsPage = await fetch(`${baseUrl}/api/matches/demo/balls?limit=3&offset=0&order=desc`).then((r) => r.json()) as {
      balls: { seq: number }[];
      total: number;
      hasMore: boolean;
      nextOffset: number | null;
    };
    assert.equal(ballsPage.balls.length, 3);
    assert.ok(ballsPage.total >= 5);
    assert.equal(ballsPage.hasMore, true);
    assert.equal(ballsPage.nextOffset, 3);
    assert.ok(ballsPage.balls[0].seq > ballsPage.balls[1].seq);

    const chatPage1 = await fetch(`${baseUrl}/api/matches/demo/chat?limit=2`).then((r) => r.json()) as {
      messages: { id: string; createdAt: string }[];
      hasMore: boolean;
      nextCursor: string | null;
    };
    assert.equal(chatPage1.messages.length, 2);
    assert.equal(chatPage1.hasMore, true);
    assert.ok(chatPage1.nextCursor);

    const lbPage = await fetch(`${baseUrl}/api/matches/demo/leaderboard?page=1&limit=1`).then((r) => r.json()) as {
      leaderboard: { rank: number }[];
      total: number;
      page: number;
      totalPages: number;
    };
    assert.equal(lbPage.leaderboard.length, 1);
    assert.equal(lbPage.leaderboard[0].rank, 1);
    assert.equal(lbPage.page, 1);
    assert.ok(lbPage.total >= 1);

    const myPreds = await fetch(`${baseUrl}/api/matches/demo/predictions/me?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    }).then((r) => r.json()) as {
      predictions: unknown[];
      total: number;
      page: number;
      totalPages: number;
    };
    assert.equal(myPreds.total, 1);
    assert.equal(myPreds.predictions.length, 1);
    assert.equal(myPreds.page, 1);
  });

  it('Secondary match (chn-vs-kol) handles empty state and admin simulate cleanly', async () => {
    const emptySc = await fetch(`${baseUrl}/api/matches/chn-vs-kol`).then((r) => r.json()) as {
      scorecard: { lastSeq: number; runs: number; wickets: number; overs: string };
    };
    assert.equal(emptySc.scorecard.lastSeq, 0);
    assert.equal(emptySc.scorecard.runs, 0);
    assert.equal(emptySc.scorecard.overs, '0.0');

    const askEmpty = await postJson('/api/matches/chn-vs-kol/ask', { question: 'Who is the top scorer?' });
    assert.equal(askEmpty.status, 200);
    assert.equal(askEmpty.data.grounded, true);

    const fanTry = await postJson('/api/matches/chn-vs-kol/simulate', {}, fanToken);
    assert.equal(fanTry.status, 403);

    const adminSim = await postJson('/api/matches/chn-vs-kol/simulate', {}, adminToken);
    assert.equal(adminSim.status, 200);
    assert.equal((adminSim.data.ball as { seq: number }).seq, 1);
  });
});
