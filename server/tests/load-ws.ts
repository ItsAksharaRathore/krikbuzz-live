import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createKrikbuzzServer } from '../src/app.js';

const CLIENT_COUNT = 50;
const BALL_COUNT = 5;

async function main() {
  console.log(`\n[load-test] Starting isolated server for ${CLIENT_COUNT} concurrent WS clients...`);
  const app = await createKrikbuzzServer({
    dbPath: ':memory:',
    enableSimulator: false,
    enableRedis: false,
  });

  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = app.server.address() as { port: number };
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  // Seed 2 initial balls so we can test reconnect replay against a non-empty history
  await app.simulator.tick('demo'); // seq 1
  await app.simulator.tick('demo'); // seq 2

  const clients: { ws: WebSocket; seqs: number[]; latencies: number[] }[] = [];

  try {
    // 1. Connect 50 concurrent WebSocket clients
    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, async () => {
        const entry = { ws: new WebSocket(wsUrl), seqs: [] as number[], latencies: [] as number[] };
        clients.push(entry);
        await new Promise<void>((resolve, reject) => {
          entry.ws.once('open', () => resolve());
          entry.ws.once('error', reject);
        });
        entry.ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw)) as { type: string; seq?: number; broadcastTs?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            entry.seqs.push(msg.seq);
            if (typeof msg.broadcastTs === 'number') {
              entry.latencies.push(Date.now() - msg.broadcastTs);
            }
          }
        });
      }),
    );

    console.log(`[load-test] ${CLIENT_COUNT} clients connected. Broadcasting ${BALL_COUNT} live balls...`);

    // 2. Broadcast 5 balls and wait until all 50 clients receive each
    for (let i = 0; i < BALL_COUNT; i += 1) {
      await app.simulator.tick('demo');
      await new Promise((r) => setTimeout(r, 80));
    }

    // Small settle window
    await new Promise((r) => setTimeout(r, 200));

    const allLatencies: number[] = [];
    for (let i = 0; i < clients.length; i += 1) {
      const c = clients[i];
      assert.deepEqual(
        c.seqs,
        [3, 4, 5, 6, 7],
        `Client #${i} missed or reordered balls: got ${JSON.stringify(c.seqs)}`,
      );
      allLatencies.push(...c.latencies);
    }

    allLatencies.sort((a, b) => a - b);
    const maxLat = allLatencies[allLatencies.length - 1] ?? 0;
    const avgLat = allLatencies.reduce((s, v) => s + v, 0) / Math.max(1, allLatencies.length);
    const p95Lat = allLatencies[Math.floor(allLatencies.length * 0.95)] ?? 0;

    assert.ok(maxLat < 1000, `Max delivery latency ${maxLat}ms exceeded 1000ms SLO!`);

    console.log(
      `[load-test] PASS 50-client fan-out: ${allLatencies.length}/${CLIENT_COUNT * BALL_COUNT} deliveries | avg=${avgLat.toFixed(1)}ms | p95=${p95Lat}ms | max=${maxLat}ms`,
    );

    // 3. Reconnect replay verification (client stopped at seq 2, missed 3..7, receives 8 live)
    const replaySeqs: number[] = [];
    const reconnecting = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=2`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Reconnect replay timeout')), 3000);
      reconnecting.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          replaySeqs.push(msg.seq);
          if (replaySeqs.length === 5) {
            void app.simulator.tick('demo'); // live seq 8
          }
          if (replaySeqs.length === 6) {
            clearTimeout(timer);
            reconnecting.close();
            resolve();
          }
        }
      });
      reconnecting.on('error', reject);
    });

    assert.deepEqual(replaySeqs, [3, 4, 5, 6, 7, 8]);
    console.log(`[load-test] PASS reconnect replay: received strictly ordered seq ${JSON.stringify(replaySeqs)}`);
  } finally {
    for (const c of clients) {
      c.ws.close();
    }
    await app.close();
  }
}

main().catch((err) => {
  console.error('[load-test] FAILED:', err);
  process.exit(1);
});
