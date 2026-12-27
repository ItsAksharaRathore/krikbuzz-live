import crypto from 'node:crypto';
import { config } from './config.js';
import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  ExtraType,
  FallOfWicket,
  InningsState,
  InningsSummary,
  MatchConfig,
  MatchScorecard,
  PredictionBucket,
  TeamInfo,
  WicketType,
} from './types.js';

export const DEMO_MATCH: MatchConfig = {
  id: 'demo',
  title: 'Mumbai Titans vs Bengaluru Blazers',
  venue: 'Wankhede Stadium, Mumbai',
  format: `T${config.demoMaxOvers} Blitz`,
  maxOvers: config.demoMaxOvers,
  isLiveDemo: true,
  teamA: {
    code: 'MUT',
    name: 'Mumbai Titans',
    shortName: 'Mumbai',
    color: '#0EA5E9',
    players: [
      'A. Sharma',
      'R. Kulkarni',
      'S. Iyer',
      'N. Tilak',
      'H. Desai',
      'T. David',
      'R. Jadeja',
      'D. Chahar',
      'J. Bumrah',
      'P. Chawla',
      'A. Madhwal',
    ],
    bowlers: ['J. Bumrah', 'D. Chahar', 'H. Desai', 'R. Jadeja', 'P. Chawla', 'A. Madhwal'],
  },
  teamB: {
    code: 'BGB',
    name: 'Bengaluru Blazers',
    shortName: 'Bengaluru',
    color: '#EF4444',
    players: [
      'V. Kohli',
      'F. du Plessis',
      'R. Patidar',
      'G. Maxwell',
      'C. Green',
      'D. Karthik',
      'M. Lomror',
      'K. Sharma',
      'M. Siraj',
      'Y. Dayal',
      'H. Patel',
    ],
    bowlers: ['M. Siraj', 'Y. Dayal', 'H. Patel', 'G. Maxwell', 'C. Green', 'K. Sharma'],
  },
};

export const SECONDARY_MATCH: MatchConfig = {
  id: 'chn-vs-kol',
  title: 'Chennai Kings vs Kolkata Knights',
  venue: 'M. A. Chidambaram Stadium, Chennai',
  format: 'T20 Classic',
  maxOvers: 6,
  isLiveDemo: false,
  teamA: {
    code: 'CSK',
    name: 'Chennai Kings',
    shortName: 'Chennai',
    color: '#F59E0B',
    players: [
      'R. Gaikwad',
      'D. Conway',
      'A. Rahane',
      'S. Dube',
      'M. Ali',
      'M. S. Dhoni',
      'R. Ravindra',
      'D. Chahar',
      'M. Pathirana',
      'T. Deshpande',
      'M. Theekshana',
    ],
    bowlers: ['D. Chahar', 'M. Pathirana', 'T. Deshpande', 'M. Theekshana', 'M. Ali', 'R. Ravindra'],
  },
  teamB: {
    code: 'KKR',
    name: 'Kolkata Knights',
    shortName: 'Kolkata',
    color: '#8B5CF6',
    players: [
      'S. Narine',
      'P. Salt',
      'V. Iyer',
      'S. Iyer',
      'R. Singh',
      'A. Russell',
      'R. Singh Jr',
      'M. Starc',
      'H. Rana',
      'V. Chakravarthy',
      'V. Arora',
    ],
    bowlers: ['M. Starc', 'H. Rana', 'S. Narine', 'V. Chakravarthy', 'A. Russell', 'V. Arora'],
  },
};

export const MATCHES: MatchConfig[] = [DEMO_MATCH, SECONDARY_MATCH];

export function getMatchConfig(matchId: string): MatchConfig | undefined {
  return MATCHES.find((m) => m.id === matchId);
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrent = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrent}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function bucketIndex(bucket: PredictionBucket): number {
  if (bucket === '0-5') return 0;
  if (bucket === '6-10') return 1;
  return 2;
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
} {
  const actualBucket = bucketForRuns(actualRuns);
  const diff = Math.abs(bucketIndex(predicted) - bucketIndex(actualBucket));
  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function isValidBucket(value: unknown): value is PredictionBucket {
  return value === '0-5' || value === '6-10' || value === '11+';
}

function formatDismissal(wicketType: WicketType, bowler: string, fielder: string | null): string {
  switch (wicketType) {
    case 'bowled':
      return `b ${bowler}`;
    case 'caught':
      return fielder ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'stumped':
      return `st ${fielder ?? 'wk'} b ${bowler}`;
    case 'runout':
      return fielder ? `run out (${fielder})` : 'run out';
    default:
      return 'not out';
  }
}

export function computeInningsState(
  match: MatchConfig,
  inningsNum: 1 | 2,
  allCycleBalls: BallRecord[],
  target: number | null,
): InningsState {
  const battingTeam: TeamInfo = inningsNum === 1 ? match.teamA : match.teamB;
  const bowlingTeam: TeamInfo = inningsNum === 1 ? match.teamB : match.teamA;
  const balls = allCycleBalls
    .filter((b) => b.innings === inningsNum)
    .sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };

  const batterMap = new Map<string, BatterStats>();
  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissalText: 'not out',
        order: batterMap.size + 1,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  // Seed openers
  ensureBatter(battingTeam.players[0]);
  ensureBatter(battingTeam.players[1]);

  const bowlerMap = new Map<string, BowlerStats>();
  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noballs: 0,
        dots: 0,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<number, { runs: number; wickets: number; legalBalls: number }>();

  let strikerName = battingTeam.players[0];
  let nonStrikerName = battingTeam.players[1];
  let nextBatterIdx = 2;
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let currentBowlerName = bowlingTeam.bowlers[0];

  for (const ball of balls) {
    const striker = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);
    currentBowlerName = ball.bowler;

    // Update totals
    runs += ball.totalRuns;
    partnershipRuns += ball.totalRuns;

    if (ball.isLegal) {
      legalBalls += 1;
      partnershipBalls += 1;
      striker.balls += 1;
      bowler.legalBalls += 1;
    }

    // Extras
    if (ball.extraType === 'wide') {
      extras.wide += ball.extraRuns;
      extras.total += ball.extraRuns;
      bowler.wides += 1;
      bowler.runs += ball.totalRuns;
    } else if (ball.extraType === 'noball') {
      extras.noball += ball.extraRuns;
      extras.total += ball.extraRuns;
      bowler.noballs += 1;
      striker.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 4) striker.fours += 1;
      if (ball.batsmanRuns === 6) striker.sixes += 1;
      bowler.runs += ball.totalRuns;
    } else if (ball.extraType === 'bye') {
      extras.bye += ball.extraRuns;
      extras.total += ball.extraRuns;
      // Byes do not count against bowler runs
    } else if (ball.extraType === 'legbye') {
      extras.legbye += ball.extraRuns;
      extras.total += ball.extraRuns;
      // Legbyes do not count against bowler runs
    } else {
      striker.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 4) striker.fours += 1;
      if (ball.batsmanRuns === 6) striker.sixes += 1;
      bowler.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 0 && ball.isLegal) {
        bowler.dots += 1;
      }
    }

    // Over rollup
    const ov = overMap.get(ball.over) ?? { runs: 0, wickets: 0, legalBalls: 0 };
    ov.runs += ball.totalRuns;
    if (ball.isLegal) ov.legalBalls += 1;
    if (ball.isWicket) ov.wickets += 1;
    overMap.set(ball.over, ov);

    // Track strike position before ball
    strikerName = ball.striker;
    nonStrikerName = ball.nonStriker;

    // Handle wicket
    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedBatter || ball.striker;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      const dismissalText = formatDismissal(ball.wicketType, ball.bowler, ball.fielder);
      outBatter.dismissalText = dismissalText;
      if (ball.wicketType !== 'runout') {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: wickets,
        runs,
        overs: formatOvers(legalBalls),
        batter: outName,
        dismissalText,
      });

      partnershipRuns = 0;
      partnershipBalls = 0;

      if (nextBatterIdx < battingTeam.players.length && wickets < 10) {
        const incoming = battingTeam.players[nextBatterIdx++];
        ensureBatter(incoming);
        if (outName === strikerName) {
          strikerName = incoming;
        } else {
          nonStrikerName = incoming;
        }
      }
    }

    // Rotate strike on odd runs off bat / byes / legbyes (for wides/noballs, rotate on odd runs ran)
    const rotatingRuns = ball.extraType === 'none' ? ball.batsmanRuns : ball.batsmanRuns + (ball.extraType === 'bye' || ball.extraType === 'legbye' ? ball.extraRuns : 0);
    if (rotatingRuns % 2 === 1 && !ball.isWicket) {
      const tmp = strikerName;
      strikerName = nonStrikerName;
      nonStrikerName = tmp;
    }

    // Rotate strike at end of over
    if (ball.isLegal && legalBalls % 6 === 0) {
      const tmp = strikerName;
      strikerName = nonStrikerName;
      nonStrikerName = tmp;
    }
  }

  // Finalize batter & bowler derived stats
  const battingCard = Array.from(batterMap.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
    }));

  const bowlingCard = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
  }));

  const maxLegalBalls = match.maxOvers * 6;
  const targetChased = target !== null && runs >= target;
  const completed = wickets >= 10 || legalBalls >= maxLegalBalls || targetChased;

  const activeOverNum = balls.length > 0 ? Math.min(match.maxOvers, Math.floor(legalBalls / 6) + 1) : 1;
  const lastBallOver = balls.length > 0 ? balls[balls.length - 1].over : 1;
  const currentOverBalls = balls.filter((b) => b.over === (legalBalls % 6 === 0 && balls.length > 0 && !balls[balls.length - 1].isLegal ? lastBallOver : (legalBalls % 6 === 0 && balls.length > 0 ? lastBallOver : activeOverNum)));

  const overTotals = Array.from(overMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([over, stat]) => {
      const complete = stat.legalBalls >= 6 || (completed && over === lastBallOver);
      return {
        over,
        runs: stat.runs,
        wickets: stat.wickets,
        legalBalls: stat.legalBalls,
        complete,
        bucket: complete ? bucketForRuns(stat.runs) : null,
      };
    });

  const striker = battingCard.find((b) => b.name === strikerName && !b.isOut) ?? battingCard.find((b) => !b.isOut) ?? null;
  const nonStriker = battingCard.find((b) => b.name === nonStrikerName && !b.isOut && b.name !== striker?.name) ?? null;
  const currentBowler = bowlingCard.find((bw) => bw.name === currentBowlerName) ?? bowlingCard[bowlingCard.length - 1] ?? null;

  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    oversFloat: Number((legalBalls / 6).toFixed(2)),
    runRate: calcRunRate(runs, legalBalls),
    extras,
    battingCard,
    bowlingCard,
    fallOfWickets,
    striker,
    nonStriker,
    currentBowler,
    partnership: {
      runs: partnershipRuns,
      balls: partnershipBalls,
    },
    recentOverBalls: currentOverBalls,
    overTotals,
    completed,
  };
}

export function isOverLocked(
  match: MatchConfig,
  innings: 1 | 2,
  over: number,
  currentCycleBalls: BallRecord[],
): boolean {
  if (innings < 1 || innings > 2) return true;
  if (over < 1 || over > match.maxOvers) return true;

  const inn1 = computeInningsState(match, 1, currentCycleBalls, null);
  if (innings === 1 && inn1.completed) return true;
  if (innings === 2 && inn1.completed) {
    const inn2 = computeInningsState(match, 2, currentCycleBalls, inn1.runs + 1);
    if (inn2.completed) return true;
  }

  // Locked as soon as ANY ball (even a wide/noball) has been bowled in that over
  const started = currentCycleBalls.some((b) => b.innings === innings && b.over === over);
  if (started) return true;

  // Also locked if a later over in the same innings already has a ball
  const passed = currentCycleBalls.some((b) => b.innings === innings && b.over > over);
  return passed;
}

export function getNextUnlockedOver(
  match: MatchConfig,
  currentCycleBalls: BallRecord[],
): { innings: 1 | 2; over: number } | null {
  const inn1 = computeInningsState(match, 1, currentCycleBalls, null);
  if (!inn1.completed) {
    for (let ov = 1; ov <= match.maxOvers; ov += 1) {
      if (!isOverLocked(match, 1, ov, currentCycleBalls)) {
        return { innings: 1, over: ov };
      }
    }
    return { innings: 2, over: 1 };
  }
  const inn2 = computeInningsState(match, 2, currentCycleBalls, inn1.runs + 1);
  if (!inn2.completed) {
    for (let ov = 1; ov <= match.maxOvers; ov += 1) {
      if (!isOverLocked(match, 2, ov, currentCycleBalls)) {
        return { innings: 2, over: ov };
      }
    }
  }
  return null;
}

export function computeScorecard(
  match: MatchConfig,
  currentCycleBalls: BallRecord[],
  cycle: number,
  lastSeq: number,
  inningsSummaries: InningsSummary[],
): MatchScorecard {
  const inn1 = computeInningsState(match, 1, currentCycleBalls, null);
  const inn2Balls = currentCycleBalls.filter((b) => b.innings === 2);
  const target = inn1.completed ? inn1.runs + 1 : null;
  const inn2 = inn1.completed || inn2Balls.length > 0 ? computeInningsState(match, 2, currentCycleBalls, target) : null;

  const active = inn1.completed && inn2 ? inn2 : inn1;
  const maxLegalBalls = match.maxOvers * 6;
  const requiredRuns = target !== null && active.innings === 2 ? Math.max(0, target - active.runs) : null;
  const ballsRemaining = active.innings === 2 ? Math.max(0, maxLegalBalls - active.legalBalls) : null;
  const requiredRunRate =
    requiredRuns !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((requiredRuns * 6) / ballsRemaining).toFixed(2))
      : null;

  let status: MatchScorecard['status'] = 'live';
  let result: string | null = null;
  if (inn2 && inn2.completed) {
    status = 'completed';
    if (inn2.runs >= (target ?? Infinity)) {
      const wicketsLeft = 10 - inn2.wickets;
      result = `${inn2.battingTeam.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (inn2.runs === inn1.runs) {
      result = 'Match tied!';
    } else {
      const runMargin = inn1.runs - inn2.runs;
      result = `${inn1.battingTeam.name} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
    }
  } else if (inn1.completed && inn2Balls.length === 0) {
    status = 'innings_break';
  }

  const currentOver = Math.min(match.maxOvers, Math.floor(active.legalBalls / 6) + (active.completed ? 0 : 1)) || 1;
  const nextUnlockedOver = getNextUnlockedOver(match, currentCycleBalls);

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    maxOvers: match.maxOvers,
    status,
    cycle,
    lastSeq,
    currentInnings: active.innings,
    currentOver,
    nextUnlockedOver,
    teamA: match.teamA,
    teamB: match.teamB,
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    target,
    requiredRuns,
    ballsRemaining,
    requiredRunRate,
    result,
    battingTeam: active.battingTeam,
    bowlingTeam: active.bowlingTeam,
    striker: active.striker,
    nonStriker: active.nonStriker,
    currentBowler: active.currentBowler,
    partnership: active.partnership,
    extras: active.extras,
    battingCard: active.battingCard,
    bowlingCard: active.bowlingCard,
    fallOfWickets: active.fallOfWickets,
    recentBalls: [...currentCycleBalls].sort((a, b) => b.seq - a.seq).slice(0, 18),
    currentOverBalls: active.recentOverBalls,
    innings1: inn1,
    innings2: inn2,
    inningsSummaries: inningsSummaries.filter((s) => s.cycle === cycle),
    updatedAt: currentCycleBalls.length > 0
      ? currentCycleBalls[currentCycleBalls.length - 1].createdAt
      : new Date().toISOString(),
  };
}

function pickWeighted<T>(items: { value: T; weight: number }[]): T {
  const total = items.reduce((acc, i) => acc + i.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item.value;
  }
  return items[items.length - 1].value;
}

/**
 * Generates the next realistic delivery for a match cycle.
 * Returns null if the match cycle is complete (caller increments cycle to loop forever).
 */
export function generateNextDelivery(
  match: MatchConfig,
  currentCycleBalls: BallRecord[],
  cycle: number,
  nextSeq: number,
): {
  ball: BallRecord;
  completedOver: { innings: 1 | 2; over: number; runs: number } | null;
  inningsEnded: { innings: 1 | 2 } | null;
  matchEnded: boolean;
} | null {
  const inn1 = computeInningsState(match, 1, currentCycleBalls, null);
  let inningsNum: 1 | 2 = 1;
  let active = inn1;
  let target: number | null = null;

  if (inn1.completed) {
    target = inn1.runs + 1;
    const inn2 = computeInningsState(match, 2, currentCycleBalls, target);
    if (inn2.completed) {
      return null;
    }
    inningsNum = 2;
    active = inn2;
  }

  const over = Math.floor(active.legalBalls / 6) + 1;
  const ballInOverBefore = active.legalBalls % 6;

  // Rotate bowler every over deterministically
  const bowlers = active.bowlingTeam.bowlers;
  const bowler = bowlers[(over - 1) % bowlers.length];

  const striker = active.striker?.name ?? active.battingTeam.players[0];
  const nonStriker = active.nonStriker?.name ?? active.battingTeam.players[1];

  // Decide delivery outcome with lively T20 Blitz probabilities
  const isChasePressure = inningsNum === 2 && target !== null && active.runs + 24 >= target;
  const outcome = pickWeighted([
    { value: 'dot', weight: isChasePressure ? 18 : 22 },
    { value: 'one', weight: 28 },
    { value: 'two', weight: 10 },
    { value: 'three', weight: 2 },
    { value: 'four', weight: 14 },
    { value: 'six', weight: isChasePressure ? 11 : 8 },
    { value: 'wide', weight: 4.5 },
    { value: 'noball', weight: 1.5 },
    { value: 'bye', weight: 1.5 },
    { value: 'legbye', weight: 2 },
    { value: 'wicket', weight: active.wickets >= 7 ? 4.5 : 6.5 },
  ]);

  let batsmanRuns = 0;
  let extraRuns = 0;
  let extraType: ExtraType = 'none';
  let isLegal = true;
  let isWicket = false;
  let wicketType: WicketType = 'none';
  let dismissedBatter: string | null = null;
  let fielder: string | null = null;
  let shotTag = 'Dot ball';

  const fielders = active.bowlingTeam.players.filter((p) => p !== bowler);
  const pickFielder = () => fielders[Math.floor(Math.random() * fielders.length)];

  switch (outcome) {
    case 'dot':
      shotTag = ['Solid defence', 'Play and miss', 'Straight to fielder', 'Tight yorker'][Math.floor(Math.random() * 4)];
      break;
    case 'one':
      batsmanRuns = 1;
      shotTag = ['Quick single', 'Pushed to mid-on', 'Worked to square leg', 'Guided to third man'][Math.floor(Math.random() * 4)];
      break;
    case 'two':
      batsmanRuns = 2;
      shotTag = ['Crisp drive for two', 'Whipped into the gap', 'Good running between wickets'][Math.floor(Math.random() * 3)];
      break;
    case 'three':
      batsmanRuns = 3;
      shotTag = 'Timed past deep cover for three';
      break;
    case 'four':
      batsmanRuns = 4;
      shotTag = ['Cracking cover drive', 'Pulled hard through mid-wicket', 'Edge flies past slip', 'Lofted over extra cover'][Math.floor(Math.random() * 4)];
      break;
    case 'six':
      batsmanRuns = 6;
      shotTag = ['Launched over long-on', 'Massive pull into the stands', 'Clean strike straight down the ground', 'Switch-hit maximum'][Math.floor(Math.random() * 4)];
      break;
    case 'wide':
      extraType = 'wide';
      extraRuns = Math.random() < 0.12 ? 2 : 1;
      isLegal = false;
      shotTag = extraRuns > 1 ? 'Wide and run' : 'Wide down leg';
      break;
    case 'noball':
      extraType = 'noball';
      extraRuns = 1;
      batsmanRuns = pickWeighted([
        { value: 0, weight: 40 },
        { value: 1, weight: 30 },
        { value: 4, weight: 20 },
        { value: 6, weight: 10 },
      ]);
      isLegal = false;
      shotTag = batsmanRuns >= 4 ? `No ball hammered for ${batsmanRuns}` : 'Overstep no ball';
      break;
    case 'bye':
      extraType = 'bye';
      extraRuns = 1;
      shotTag = 'Sneaked a bye';
      break;
    case 'legbye':
      extraType = 'legbye';
      extraRuns = Math.random() < 0.25 ? 2 : 1;
      shotTag = 'Deflected off the pad';
      break;
    case 'wicket':
      isWicket = true;
      wicketType = pickWeighted<WicketType>([
        { value: 'caught', weight: 52 },
        { value: 'bowled', weight: 22 },
        { value: 'lbw', weight: 12 },
        { value: 'stumped', weight: 7 },
        { value: 'runout', weight: 7 },
      ]);
      dismissedBatter = wicketType === 'runout' && Math.random() < 0.35 ? nonStriker : striker;
      if (wicketType === 'caught' || wicketType === 'runout' || wicketType === 'stumped') {
        fielder = wicketType === 'stumped' ? active.bowlingTeam.players[5] ?? pickFielder() : pickFielder();
      }
      shotTag =
        wicketType === 'bowled'
          ? 'Timber! Clean bowled'
          : wicketType === 'caught'
            ? 'Skied and taken'
            : wicketType === 'lbw'
              ? 'Trapped in front'
              : wicketType === 'stumped'
                ? 'Beaten in flight, stumped'
                : 'Direct hit run out';
      break;
  }

  const totalRuns = batsmanRuns + extraRuns;
  const legalBallsAfter = active.legalBalls + (isLegal ? 1 : 0);
  const runsAfter = active.runs + totalRuns;
  const wicketsAfter = active.wickets + (isWicket ? 1 : 0);
  const ballInOver = isLegal ? (legalBallsAfter % 6 === 0 ? 6 : legalBallsAfter % 6) : ballInOverBefore + 1;
  // In cricket notation, the 6th legal ball of over N is labeled "(N-1).6",
  // while the scoreboard total overs reads "N.0".
  const overLabel = `${over - 1}.${ballInOver}`;

  const ball: BallRecord = {
    id: crypto.randomUUID(),
    matchId: match.id,
    seq: nextSeq,
    cycle,
    innings: inningsNum,
    over,
    ballInOver,
    overLabel,
    battingTeam: active.battingTeam.name,
    bowlingTeam: active.bowlingTeam.name,
    striker,
    nonStriker,
    bowler,
    batsmanRuns,
    extraRuns,
    totalRuns,
    extraType,
    isLegal,
    isWicket,
    wicketType,
    dismissedBatter,
    fielder,
    scoreAfter: {
      runs: runsAfter,
      wickets: wicketsAfter,
      overs: formatOvers(legalBallsAfter),
    },
    shotTag,
    commentary: null,
    commentarySource: null,
    createdAt: new Date().toISOString(),
  };

  const maxLegalBalls = match.maxOvers * 6;
  const chased = target !== null && runsAfter >= target;
  const inningsCompleted = wicketsAfter >= 10 || legalBallsAfter >= maxLegalBalls || chased;
  const overCompleted = (isLegal && legalBallsAfter % 6 === 0) || inningsCompleted;

  let completedOver: { innings: 1 | 2; over: number; runs: number } | null = null;
  if (overCompleted) {
    const overRunsSoFar = currentCycleBalls
      .filter((b) => b.innings === inningsNum && b.over === over)
      .reduce((acc, b) => acc + b.totalRuns, 0);
    completedOver = {
      innings: inningsNum,
      over,
      runs: overRunsSoFar + totalRuns,
    };
  }

  return {
    ball,
    completedOver,
    inningsEnded: inningsCompleted ? { innings: inningsNum } : null,
    matchEnded: inningsNum === 2 && inningsCompleted,
  };
}
