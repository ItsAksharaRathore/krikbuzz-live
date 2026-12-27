import { generateBallCommentary, generateInningsSummary } from './ai.js';
import { computeScorecard, generateNextDelivery, getMatchConfig } from './cricket.js';
import type { Database } from './db.js';
import type { PubSubBus } from './pubsub.js';
import type { BallRecord, MatchScorecard } from './types.js';

/**
 * Match ball simulator driving the always-live `demo` match (<= 3s per ball,
 * looping seamlessly forever with strictly monotonically increasing `seq`).
 */
export class MatchSimulator {
  private db: Database;
  private pubsub: PubSubBus;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private intervalMs: number;
  private matchId: string;
  private cooldownTicks = 0;

  constructor(db: Database, pubsub: PubSubBus, matchId = 'demo', intervalMs = 2500) {
    this.db = db;
    this.pubsub = pubsub;
    this.matchId = matchId;
    this.intervalMs = intervalMs;
  }

  start(): void {
    if (this.timer) return;
    this.running = true;
    this.timer = setInterval(() => {
      if (this.cooldownTicks > 0) {
        this.cooldownTicks -= 1;
        return;
      }
      void this.tick(this.matchId);
    }, this.intervalMs);
    void this.pubsub.publish({
      type: 'sim_status',
      matchId: this.matchId,
      running: true,
      intervalMs: this.intervalMs,
    });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
    void this.pubsub.publish({
      type: 'sim_status',
      matchId: this.matchId,
      running: false,
      intervalMs: this.intervalMs,
    });
  }

  isRunning(): boolean {
    return this.running;
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }

  /**
   * Simulates exactly one delivery for any configured match.
   * Immediately persists & broadcasts the ball BEFORE kicking off async AI commentary
   * and (if applicable) AI innings summary so the live feed is NEVER blocked.
   */
  async tick(targetMatchId: string = this.matchId): Promise<{
    ball: BallRecord;
    scorecard: MatchScorecard;
  }> {
    const matchConfig = getMatchConfig(targetMatchId);
    if (!matchConfig) {
      throw new Error(`Unknown matchId: ${targetMatchId}`);
    }

    let state = this.db.getMatchState(targetMatchId);
    let cycleBalls = this.db.getCycleBalls(targetMatchId, state.cycle);
    let nextSeq = state.lastSeq + 1;

    let generated = generateNextDelivery(matchConfig, cycleBalls, state.cycle, nextSeq);

    // Seamless infinite loop: when both innings complete, advance cycle while keeping `seq` monotonic!
    if (!generated) {
      const nextCycle = this.db.advanceCycle(targetMatchId);
      state = { cycle: nextCycle, lastSeq: state.lastSeq };
      cycleBalls = [];
      generated = generateNextDelivery(matchConfig, cycleBalls, nextCycle, nextSeq);
      if (!generated) {
        throw new Error('Unable to generate opening ball for new cycle');
      }
    }

    const { ball, completedOver, inningsEnded, matchEnded } = generated;

    // 1. Persist ball atomically
    this.db.insertBall(ball);
    const updatedCycleBalls = [...cycleBalls, ball];

    // 2. Score predictions immediately when an over finishes (or innings ends early)
    let scoredBroadcast: {
      actualBucket: '0-5' | '6-10' | '11+';
      results: { userId: string; userName: string; bucket: '0-5' | '6-10' | '11+'; points: number }[];
    } | null = null;
    if (completedOver) {
      scoredBroadcast = this.db.scoreOverPredictions(
        targetMatchId,
        ball.cycle,
        completedOver.innings,
        completedOver.over,
        completedOver.runs,
      );
    }

    // 3. Compute authoritative scorecard & broadcast IMMEDIATELY (<10ms)
    const summaries = this.db.getInningsSummaries(targetMatchId, ball.cycle);
    const scorecard = computeScorecard(matchConfig, updatedCycleBalls, ball.cycle, ball.seq, summaries);

    await this.pubsub.publish({
      type: 'ball',
      matchId: targetMatchId,
      ball,
      scorecard,
      broadcastTs: Date.now(),
    });

    // 4. Broadcast prediction scoring + updated leaderboard if any predictions settled
    if (completedOver && scoredBroadcast && scoredBroadcast.results.length > 0) {
      await this.pubsub.publish({
        type: 'prediction_scored',
        matchId: targetMatchId,
        cycle: ball.cycle,
        innings: completedOver.innings,
        over: completedOver.over,
        actualRuns: completedOver.runs,
        actualBucket: scoredBroadcast.actualBucket,
        results: scoredBroadcast.results,
      });

      const leaderboard = this.db.getLeaderboard(targetMatchId);
      await this.pubsub.publish({
        type: 'leaderboard',
        matchId: targetMatchId,
        leaderboard,
      });
    }

    // 5. Pause briefly between match cycles on auto-loop so fans can savor the result
    if (matchEnded) {
      this.cooldownTicks = 2;
    }

    // 6. Async NON-BLOCKING AI commentary (M6a)
    void (async () => {
      try {
        const result = await generateBallCommentary(ball);
        this.db.updateBallCommentary(ball.matchId, ball.seq, result.commentary, result.source);
        await this.pubsub.publish({
          type: 'commentary',
          matchId: ball.matchId,
          seq: ball.seq,
          cycle: ball.cycle,
          commentary: result.commentary,
          source: result.source,
        });
      } catch (err) {
        console.error('[ai] commentary generation failed:', (err as Error).message);
      }
    })();

    // 7. Async NON-BLOCKING G2 AI Innings Summary with 3 highlights when innings ends
    if (inningsEnded) {
      void (async () => {
        try {
          const summary = await generateInningsSummary(scorecard, inningsEnded.innings);
          this.db.saveInningsSummary(targetMatchId, summary);
          await this.pubsub.publish({
            type: 'innings_summary',
            matchId: targetMatchId,
            summary,
          });
        } catch (err) {
          console.error('[ai] innings summary failed:', (err as Error).message);
        }
      })();
    }

    return { ball, scorecard };
  }
}
