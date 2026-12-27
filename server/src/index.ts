import { createKrikbuzzServer } from './app.js';
import { config } from './config.js';

async function main(): Promise<void> {
  const krikbuzz = await createKrikbuzzServer();

  krikbuzz.server.listen(config.port, () => {
    console.log('');
    console.log('╔════════════════════════════════════════════════════════╗');
    console.log('║               KRIKBUZZ LIVE · SERVER UP               ║');
    console.log('╚════════════════════════════════════════════════════════╝');
    console.log(`  HTTP API   : http://localhost:${config.port}/api/health`);
    console.log(`  WebSocket  : ws://localhost:${config.port}/ws?matchId=demo`);
    console.log(`  Pub/Sub    : ${krikbuzz.pubsub.mode.toUpperCase()} (${config.instanceId})`);
    console.log(`  Simulator  : ${krikbuzz.simulator.isRunning() ? `RUNNING (${krikbuzz.simulator.getIntervalMs()}ms/ball)` : 'FOLLOWER / PAUSED'}`);
    console.log(`  Admin Auth : ${config.adminEmail} / ${config.adminPassword}`);
    console.log('');
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[server] Received ${signal}, shutting down gracefully...`);
    await krikbuzz.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exit(1);
});
