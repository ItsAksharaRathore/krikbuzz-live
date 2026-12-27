import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { config } from './config.js';
import type { PubSubEvent } from './types.js';

type EventHandler = (event: PubSubEvent, fromRemote: boolean) => void;

const CHANNEL_PREFIX = 'krikbuzz:events';

/**
 * Pub/Sub fan-out bus.
 * - Single instance (default): ultra-fast in-memory EventEmitter.
 * - Multi-instance (G1, when REDIS_URL is set): Redis pub/sub channel so
 *   balls, commentary, chat, predictions, and summaries reach WebSocket
 *   clients attached to any API instance.
 */
export class PubSubBus {
  private local = new EventEmitter();
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private handlers = new Set<EventHandler>();
  public mode: 'memory' | 'redis' = 'memory';
  private originId = config.instanceId;

  constructor() {
    this.local.setMaxListeners(100);
  }

  async init(): Promise<void> {
    if (!config.redisUrl) {
      this.mode = 'memory';
      return;
    }

    try {
      this.pub = new Redis(config.redisUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
        enableReadyCheck: true,
      });
      this.sub = new Redis(config.redisUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: true,
        enableReadyCheck: true,
      });

      this.pub.on('error', (err) => {
        console.error('[pubsub] redis publisher error:', err.message);
      });
      this.sub.on('error', (err) => {
        console.error('[pubsub] redis subscriber error:', err.message);
      });

      await Promise.all([this.pub.connect(), this.sub.connect()]);
      await this.sub.subscribe(CHANNEL_PREFIX);
      this.sub.on('message', (_channel, raw) => {
        try {
          const parsed = JSON.parse(raw) as { originId: string; event: PubSubEvent };
          const fromRemote = parsed.originId !== this.originId;
          for (const handler of this.handlers) {
            handler(parsed.event, fromRemote);
          }
        } catch (err) {
          console.error('[pubsub] failed to parse redis message:', err);
        }
      });

      this.mode = 'redis';
      console.log(`[pubsub] Redis pub/sub connected (${config.redisUrl}) as ${this.originId}`);
    } catch (err) {
      console.warn('[pubsub] Redis unavailable, falling back to in-memory bus:', (err as Error).message);
      await this.closeRedis();
      this.mode = 'memory';
    }
  }

  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async publish(event: PubSubEvent): Promise<void> {
    if (this.mode === 'redis' && this.pub) {
      try {
        const envelope = JSON.stringify({ originId: this.originId, event });
        await this.pub.publish(CHANNEL_PREFIX, envelope);
        return;
      } catch (err) {
        console.error('[pubsub] redis publish failed, falling back locally:', (err as Error).message);
      }
    }

    for (const handler of this.handlers) {
      handler(event, false);
    }
  }

  private async closeRedis(): Promise<void> {
    try {
      await this.sub?.quit();
    } catch {
      // ignore
    }
    try {
      await this.pub?.quit();
    } catch {
      // ignore
    }
    this.sub = null;
    this.pub = null;
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await this.closeRedis();
  }
}
