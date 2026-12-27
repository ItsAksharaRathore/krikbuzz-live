import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generateBallCommentary,
  moderateChatMessage,
  verifyNumbersInFacts,
  askMatch,
} from '../src/ai.js';
import { SlidingWindowRateLimiter } from '../src/chat.js';
import {
  DEMO_MATCH,
  bucketForRuns,
  calcRunRate,
  computeScorecard,
  formatOvers,
  generateNextDelivery,
  isOverLocked,
  scorePrediction,
} from '../src/cricket.js';
import type { BallRecord } from '../src/types.js';

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    id: `b-${overrides.seq}`,
    matchId: 'demo',
    seq: overrides.seq,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    overLabel: '0.1',
    battingTeam: DEMO_MATCH.teamA.name,
    bowlingTeam: DEMO_MATCH.teamB.name,
    striker: DEMO_MATCH.teamA.players[0],
    nonStriker: DEMO_MATCH.teamA.players[1],
    bowler: DEMO_MATCH.teamB.bowlers[0],
    batsmanRuns: 0,
    extraRuns: 0,
    totalRuns: 0,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: 'none',
    dismissedBatter: null,
    fielder: null,
    scoreAfter: { runs: 0, wickets: 0, overs: '0.1' },
    shotTag: 'Dot',
    commentary: null,
    commentarySource: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('cricket scorecard math', () => {
  it('formats overs using legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(3), '0.3');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
  });

  it('computes run rate accurately', () => {
    assert.equal(calcRunRate(0, 0), 0);
    assert.equal(calcRunRate(12, 6), 12);
    assert.equal(calcRunRate(15, 9), 10);
    assert.equal(calcRunRate(45, 22), 12.27);
  });

  it('ignores wides and noballs in legal ball count while counting runs & extras', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over: 1, batsmanRuns: 4, totalRuns: 4, overLabel: '0.1' }),
      makeBall({ seq: 2, over: 1, extraType: 'wide', extraRuns: 1, totalRuns: 1, isLegal: false, overLabel: '0.2' }),
      makeBall({ seq: 3, over: 1, extraType: 'noball', extraRuns: 1, batsmanRuns: 2, totalRuns: 3, isLegal: false, overLabel: '0.2' }),
      makeBall({ seq: 4, over: 1, batsmanRuns: 1, totalRuns: 1, overLabel: '0.2' }),
      makeBall({ seq: 5, over: 1, isWicket: true, wicketType: 'bowled', dismissedBatter: DEMO_MATCH.teamA.players[1], overLabel: '0.3' }),
    ];

    const sc = computeScorecard(DEMO_MATCH, balls, 1, 5, []);
    assert.equal(sc.runs, 9);
    assert.equal(sc.wickets, 1);
    assert.equal(sc.legalBalls, 3);
    assert.equal(sc.overs, '0.3');
    assert.equal(sc.extras.wide, 1);
    assert.equal(sc.extras.noball, 1);
    assert.equal(sc.extras.total, 2);
    assert.equal(sc.runRate, 18);
  });

  it('locks an over as soon as its first ball is recorded', () => {
    assert.equal(isOverLocked(DEMO_MATCH, 1, 1, []), false);
    assert.equal(isOverLocked(DEMO_MATCH, 1, 2, []), false);

    const balls = [makeBall({ seq: 1, innings: 1, over: 1, batsmanRuns: 1, totalRuns: 1 })];
    assert.equal(isOverLocked(DEMO_MATCH, 1, 1, balls), true);
    assert.equal(isOverLocked(DEMO_MATCH, 1, 2, balls), false);
  });

  it('labels the 6th legal ball of an over as X.6 while scoreboard overs is (X+1).0', () => {
    const balls = [
      makeBall({ seq: 1, over: 1, ballInOver: 1, overLabel: '0.1', totalRuns: 1, batsmanRuns: 1 }),
      makeBall({ seq: 2, over: 1, ballInOver: 2, overLabel: '0.2', totalRuns: 1, batsmanRuns: 1 }),
      makeBall({ seq: 3, over: 1, ballInOver: 3, overLabel: '0.3', totalRuns: 0, batsmanRuns: 0 }),
      makeBall({ seq: 4, over: 1, ballInOver: 4, overLabel: '0.4', totalRuns: 2, batsmanRuns: 2 }),
      makeBall({ seq: 5, over: 1, ballInOver: 5, overLabel: '0.5', totalRuns: 0, batsmanRuns: 0 }),
    ];
    let result = generateNextDelivery(DEMO_MATCH, balls, 1, 6);
    assert.ok(result);
    // Keep retrying only if random delivery happened to be wide/noball
    while (result && !result.ball.isLegal) {
      result = generateNextDelivery(DEMO_MATCH, balls, 1, 6);
    }
    assert.ok(result);
    assert.equal(result.ball.overLabel, '0.6');
    assert.equal(result.ball.scoreAfter.overs, '1.0');
  });
});

describe('predictions scoring', () => {
  it('assigns exact buckets and 10 / 3 / 0 points', () => {
    assert.equal(bucketForRuns(0), '0-5');
    assert.equal(bucketForRuns(5), '0-5');
    assert.equal(bucketForRuns(6), '6-10');
    assert.equal(bucketForRuns(10), '6-10');
    assert.equal(bucketForRuns(11), '11+');

    assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePrediction('0-5', 8), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePrediction('11+', 10), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('11+', 18), { actualBucket: '11+', points: 10 });
  });
});

describe('rate limiter and moderation', () => {
  it('allows 5 messages per 10 seconds and blocks the 6th', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.check('demo:u1', t0 + i * 500).allowed, true);
    }
    const sixth = limiter.check('demo:u1', t0 + 3000);
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterMs > 0);

    // After window slides past first message
    assert.equal(limiter.check('demo:u1', t0 + 10_001).allowed, true);
  });

  it('blocks abusive chat messages without false positives on cricket slang', async () => {
    const clean = await moderateChatMessage('What a smashing shot! Bumrah is killing it today.');
    assert.equal(clean.allowed, true);

    const abusive = await moderateChatMessage('You are such an idiot and f***ing loser');
    assert.equal(abusive.allowed, false);
  });
});

describe('AI grounding guardrails', () => {
  it('verifies numbers in text strictly against facts', () => {
    const facts = { runs: 42, wickets: 2, overs: '3.2', topScorer: { name: 'A. Sharma', runs: 24 } };
    assert.equal(verifyNumbersInFacts('A. Sharma has 24 runs with the team at 42/2 in 3.2 overs.', facts), true);
    assert.equal(verifyNumbersInFacts('A. Sharma hit a 112 meter six at 148 km/h!', facts), false);
  });

  it('answers top scorer accurately and refuses weather questions', async () => {
    const balls = [
      makeBall({ seq: 1, over: 1, batsmanRuns: 6, totalRuns: 6, overLabel: '0.1', scoreAfter: { runs: 6, wickets: 0, overs: '0.1' } }),
      makeBall({ seq: 2, over: 1, batsmanRuns: 4, totalRuns: 4, overLabel: '0.2', scoreAfter: { runs: 10, wickets: 0, overs: '0.2' } }),
    ];
    const sc = computeScorecard(DEMO_MATCH, balls, 1, 2, []);
    const topRes = await askMatch('Who is the top scorer?', sc, balls);
    assert.equal(topRes.grounded, true);
    assert.equal(topRes.refused, false);
    assert.ok(topRes.answer.includes('10 runs'));

    const weatherRes = await askMatch('What is the weather forecast at the stadium?', sc, balls);
    assert.equal(weatherRes.refused, true);
    assert.equal(weatherRes.grounded, true);

    const comm = await generateBallCommentary(balls[0]);
    assert.ok(comm.commentary.includes('SIX'));
  });
});
