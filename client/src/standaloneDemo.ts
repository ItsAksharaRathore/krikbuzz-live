import type {
  AskResponse,
  BallRecord,
  BatterStats,
  BowlerStats,
  ChatMessage,
  FallOfWicket,
  InningsState,
  InningsSummary,
  LeaderboardEntry,
  MatchScorecard,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  TeamInfo,
  User,
} from './types';

/**
 * Lightweight browser-only preview engine used ONLY when the frontend is
 * deployed standalone on a static host (e.g., Vercel) without a separate
 * stateful WebSocket backend configured via VITE_API_BASE_URL.
 * When a real backend is reachable, Krikbuzz always uses live REST + WS.
 */

const DEMO_TEAM_A: TeamInfo = {
  code: 'MUT',
  name: 'Mumbai Titans',
  shortName: 'Mumbai',
  color: '#0EA5E9',
  players: ['A. Sharma', 'R. Kulkarni', 'S. Iyer', 'N. Tilak', 'H. Desai', 'T. David', 'R. Jadeja', 'D. Chahar', 'J. Bumrah', 'P. Chawla', 'A. Madhwal'],
  bowlers: ['J. Bumrah', 'D. Chahar', 'H. Desai', 'R. Jadeja', 'P. Chawla', 'A. Madhwal'],
};

const DEMO_TEAM_B: TeamInfo = {
  code: 'BGB',
  name: 'Bengaluru Blazers',
  shortName: 'Bengaluru',
  color: '#EF4444',
  players: ['V. Kohli', 'F. du Plessis', 'R. Patidar', 'G. Maxwell', 'C. Green', 'D. Karthik', 'M. Lomror', 'K. Sharma', 'M. Siraj', 'Y. Dayal', 'H. Patel'],
  bowlers: ['M. Siraj', 'Y. Dayal', 'H. Patel', 'G. Maxwell', 'C. Green', 'K. Sharma'],
};

const MAX_OVERS = 6;
const ABUSE_RE = /\b(fuck|shit|bitch|asshole|idiot|moron|loser|kill\s+yourself|shut\s+the\s+hell\s+up|madarchod|bhenchod|chutiya)\b/i;
const OUT_OF_SCOPE_RE = /\b(weather|rain|temperature|salary|net\s+worth|who\s+will\s+win|world\s+cup|ticket|umpire|career|ball\s+speed|km\/h)\b/i;

function fmtOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function calcRR(runs: number, legalBalls: number): number {
  return legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;
}

function bucketOf(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function scorePick(pred: PredictionBucket, actualRuns: number): { bucket: PredictionBucket; points: number } {
  const actual = bucketOf(actualRuns);
  const order: PredictionBucket[] = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(pred) - order.indexOf(actual));
  return { bucket: actual, points: diff === 0 ? 10 : diff === 1 ? 3 : 0 };
}

function computeInn(innings: 1 | 2, allBalls: BallRecord[], target: number | null): InningsState {
  const battingTeam = innings === 1 ? DEMO_TEAM_A : DEMO_TEAM_B;
  const bowlingTeam = innings === 1 ? DEMO_TEAM_B : DEMO_TEAM_A;
  const balls = allBalls.filter((b) => b.innings === innings).sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 };
  const batters = new Map<string, BatterStats>();
  const bowlers = new Map<string, BowlerStats>();
  const fow: FallOfWicket[] = [];
  const overMap = new Map<number, { runs: number; wickets: number; legalBalls: number }>();

  const getBatter = (name: string): BatterStats => {
    let b = batters.get(name);
    if (!b) {
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissalText: 'not out', order: batters.size + 1 };
      batters.set(name, b);
    }
    return b;
  };
  const getBowler = (name: string): BowlerStats => {
    let bw = bowlers.get(name);
    if (!bw) {
      bw = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0, wides: 0, noballs: 0, dots: 0 };
      bowlers.set(name, bw);
    }
    return bw;
  };

  getBatter(battingTeam.players![0]);
  getBatter(battingTeam.players![1]);

  let strikerName = battingTeam.players![0];
  let nonStrikerName = battingTeam.players![1];
  let nextIdx = 2;
  let pRuns = 0;
  let pBalls = 0;
  let currentBowlerName = bowlingTeam.bowlers![0];

  for (const ball of balls) {
    const st = getBatter(ball.striker);
    getBatter(ball.nonStriker);
    const bw = getBowler(ball.bowler);
    currentBowlerName = ball.bowler;
    runs += ball.totalRuns;
    pRuns += ball.totalRuns;

    if (ball.isLegal) {
      legalBalls += 1;
      pBalls += 1;
      st.balls += 1;
      bw.legalBalls += 1;
    }

    if (ball.extraType === 'wide') {
      extras.wide += ball.extraRuns;
      extras.total += ball.extraRuns;
      bw.wides += 1;
      bw.runs += ball.totalRuns;
    } else if (ball.extraType === 'noball') {
      extras.noball += ball.extraRuns;
      extras.total += ball.extraRuns;
      bw.noballs += 1;
      st.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 4) st.fours += 1;
      if (ball.batsmanRuns === 6) st.sixes += 1;
      bw.runs += ball.totalRuns;
    } else if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
      extras[ball.extraType] += ball.extraRuns;
      extras.total += ball.extraRuns;
    } else {
      st.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 4) st.fours += 1;
      if (ball.batsmanRuns === 6) st.sixes += 1;
      bw.runs += ball.batsmanRuns;
      if (ball.batsmanRuns === 0 && ball.isLegal) bw.dots += 1;
    }

    const ov = overMap.get(ball.over) ?? { runs: 0, wickets: 0, legalBalls: 0 };
    ov.runs += ball.totalRuns;
    if (ball.isLegal) ov.legalBalls += 1;
    if (ball.isWicket) ov.wickets += 1;
    overMap.set(ball.over, ov);

    strikerName = ball.striker;
    nonStrikerName = ball.nonStriker;

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedBatter || ball.striker;
      const ob = getBatter(outName);
      ob.isOut = true;
      ob.dismissalText = ball.wicketType === 'bowled' ? `b ${ball.bowler}` : `c ${ball.fielder ?? 'fld'} b ${ball.bowler}`;
      bw.wickets += 1;
      fow.push({ wicketNumber: wickets, runs, overs: fmtOvers(legalBalls), batter: outName, dismissalText: ob.dismissalText });
      pRuns = 0;
      pBalls = 0;
      if (nextIdx < battingTeam.players!.length && wickets < 10) {
        const incoming = battingTeam.players![nextIdx++];
        getBatter(incoming);
        if (outName === strikerName) strikerName = incoming;
        else nonStrikerName = incoming;
      }
    }

    const rotRuns = ball.extraType === 'none' ? ball.batsmanRuns : ball.batsmanRuns + (ball.extraType === 'bye' || ball.extraType === 'legbye' ? ball.extraRuns : 0);
    if (rotRuns % 2 === 1 && !ball.isWicket) {
      [strikerName, nonStrikerName] = [nonStrikerName, strikerName];
    }
    if (ball.isLegal && legalBalls % 6 === 0) {
      [strikerName, nonStrikerName] = [nonStrikerName, strikerName];
    }
  }

  const battingCard = Array.from(batters.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => ({ ...b, strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0 }));
  const bowlingCard = Array.from(bowlers.values()).map((bw) => ({
    ...bw,
    overs: fmtOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
  }));

  const completed = wickets >= 10 || legalBalls >= MAX_OVERS * 6 || (target !== null && runs >= target);
  const lastBallOver = balls.length > 0 ? balls[balls.length - 1].over : 1;
  const activeOver = balls.length > 0 ? Math.min(MAX_OVERS, Math.floor(legalBalls / 6) + 1) : 1;
  const recentOverBalls = balls.filter((b) => b.over === (legalBalls % 6 === 0 && balls.length > 0 ? lastBallOver : activeOver));

  const overTotals = Array.from(overMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([over, st]) => {
      const done = st.legalBalls >= 6 || (completed && over === lastBallOver);
      return { over, runs: st.runs, wickets: st.wickets, legalBalls: st.legalBalls, complete: done, bucket: done ? bucketOf(st.runs) : null };
    });

  const striker = battingCard.find((b) => b.name === strikerName && !b.isOut) ?? battingCard.find((b) => !b.isOut) ?? null;
  const nonStriker = battingCard.find((b) => b.name === nonStrikerName && !b.isOut && b.name !== striker?.name) ?? null;
  const currentBowler = bowlingCard.find((bw) => bw.name === currentBowlerName) ?? bowlingCard[bowlingCard.length - 1] ?? null;

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: fmtOvers(legalBalls),
    oversFloat: Number((legalBalls / 6).toFixed(2)),
    runRate: calcRR(runs, legalBalls),
    extras,
    battingCard,
    bowlingCard,
    fallOfWickets: fow,
    striker,
    nonStriker,
    currentBowler,
    partnership: { runs: pRuns, balls: pBalls },
    recentOverBalls,
    overTotals,
    completed,
  };
}

class StandaloneDemoEngine {
  private cycle = 1;
  private lastSeq = 0;
  private balls: BallRecord[] = [];
  private summaries: InningsSummary[] = [];
  private predictions: PredictionRecord[] = [];
  private chat: ChatMessage[] = [
    {
      id: 'welcome-preview',
      matchId: 'demo',
      userId: 'system',
      userName: 'Krikbuzz Host',
      userRole: 'admin',
      text: 'Welcome to Krikbuzz Live Preview! Sign in locally to predict overs, test moderation, or ask stats questions.',
      createdAt: new Date().toISOString(),
    },
  ];
  private rateTimestamps: number[] = [];

  constructor() {
    for (let i = 0; i < 6; i += 1) {
      this.tick();
    }
  }

  private buildSummary(inn: InningsState, result: string | null): InningsSummary {
    const topBat = [...inn.battingCard].sort((a, b) => b.runs - a.runs)[0];
    const topBowl = [...inn.bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    const bigOver = [...inn.overTotals].sort((a, b) => b.runs - a.runs)[0];
    return {
      innings: inn.innings,
      cycle: this.cycle,
      battingTeam: inn.battingTeam.name,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      summary:
        inn.innings === 1
          ? `${inn.battingTeam.name} finished innings 1 at ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}), setting a target of ${inn.runs + 1}.`
          : `${inn.battingTeam.name} finished on ${inn.runs}/${inn.wickets} (${inn.overs} ov). ${result ?? ''}`.trim(),
      highlights: [
        topBat ? `${topBat.name} led the batting with ${topBat.runs} off ${topBat.balls} balls (SR ${topBat.strikeRate}).` : 'Steady batting start.',
        topBowl ? `${topBowl.name} returned ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (econ ${topBowl.economy}).` : 'Tight bowling display.',
        bigOver ? `Over ${bigOver.over} swung momentum with ${bigOver.runs} runs.` : 'Balanced scoring rate.',
      ],
      source: 'grounded-fallback',
      createdAt: new Date().toISOString(),
    };
  }

  getScorecard(): MatchScorecard {
    const inn1 = computeInn(1, this.balls, null);
    const target = inn1.completed ? inn1.runs + 1 : null;
    const inn2 = inn1.completed ? computeInn(2, this.balls, target) : null;
    const active = inn2 ?? inn1;
    const requiredRuns = target !== null && active.innings === 2 ? Math.max(0, target - active.runs) : null;
    const ballsRemaining = active.innings === 2 ? Math.max(0, MAX_OVERS * 6 - active.legalBalls) : null;
    const requiredRunRate = requiredRuns !== null && ballsRemaining && ballsRemaining > 0 ? Number(((requiredRuns * 6) / ballsRemaining).toFixed(2)) : null;

    let status: MatchScorecard['status'] = 'live';
    let result: string | null = null;
    if (inn2?.completed) {
      status = 'completed';
      if (inn2.runs >= (target ?? Infinity)) result = `${inn2.battingTeam.name} won by ${10 - inn2.wickets} wickets`;
      else if (inn2.runs === inn1.runs) result = 'Match tied!';
      else result = `${inn1.battingTeam.name} won by ${inn1.runs - inn2.runs} runs`;
    } else if (inn1.completed && !inn2?.legalBalls) {
      status = 'innings_break';
    }

    const nextUnlockedOver = (() => {
      if (!inn1.completed) {
        const nextOv = Math.floor(inn1.legalBalls / 6) + (this.balls.some((b) => b.innings === 1 && b.over === Math.floor(inn1.legalBalls / 6) + 1) ? 2 : 1);
        return nextOv <= MAX_OVERS ? { innings: 1 as const, over: nextOv } : { innings: 2 as const, over: 1 };
      }
      if (inn2 && !inn2.completed) {
        const nextOv = Math.floor(inn2.legalBalls / 6) + (this.balls.some((b) => b.innings === 2 && b.over === Math.floor(inn2.legalBalls / 6) + 1) ? 2 : 1);
        return nextOv <= MAX_OVERS ? { innings: 2 as const, over: nextOv } : null;
      }
      return null;
    })();

    return {
      matchId: 'demo',
      title: 'Mumbai Titans vs Bengaluru Blazers',
      venue: 'Wankhede Stadium, Mumbai',
      format: `T${MAX_OVERS} Blitz`,
      maxOvers: MAX_OVERS,
      status,
      cycle: this.cycle,
      lastSeq: this.lastSeq,
      currentInnings: active.innings,
      currentOver: Math.min(MAX_OVERS, Math.floor(active.legalBalls / 6) + (active.completed ? 0 : 1)) || 1,
      nextUnlockedOver,
      teamA: DEMO_TEAM_A,
      teamB: DEMO_TEAM_B,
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
      recentBalls: [...this.balls].sort((a, b) => b.seq - a.seq).slice(0, 18),
      currentOverBalls: active.recentOverBalls,
      innings1: inn1,
      innings2: inn2,
      inningsSummaries: [...this.summaries],
      updatedAt: new Date().toISOString(),
    };
  }

  getMatches(): MatchSummary[] {
    const sc = this.getScorecard();
    return [
      {
        id: 'demo',
        title: sc.title,
        venue: sc.venue,
        format: sc.format,
        maxOvers: sc.maxOvers,
        status: sc.status,
        teamA: DEMO_TEAM_A,
        teamB: DEMO_TEAM_B,
        score: `${sc.runs}/${sc.wickets}`,
        overs: sc.overs,
        runRate: sc.runRate,
        currentInnings: sc.currentInnings,
        target: sc.target,
        lastSeq: sc.lastSeq,
        result: sc.result,
        isLiveDemo: true,
      },
    ];
  }

  tick(): { ball: BallRecord; scorecard: MatchScorecard; scoredToast: string | null } {
    let sc = this.getScorecard();
    if (sc.status === 'completed') {
      this.cycle += 1;
      this.balls = [];
      this.summaries = [];
      sc = this.getScorecard();
    }

    const active = sc.currentInnings === 1 ? sc.innings1 : sc.innings2!;
    const over = Math.floor(active.legalBalls / 6) + 1;
    const ballBefore = active.legalBalls % 6;
    const bowler = active.bowlingTeam.bowlers![(over - 1) % active.bowlingTeam.bowlers!.length];
    const striker = active.striker?.name ?? active.battingTeam.players![0];
    const nonStriker = active.nonStriker?.name ?? active.battingTeam.players![1];
    const fielders = active.bowlingTeam.players!.filter((p) => p !== bowler);

    const roll = Math.random();
    let batsmanRuns = 0;
    let extraRuns = 0;
    let extraType: BallRecord['extraType'] = 'none';
    let isLegal = true;
    let isWicket = false;
    let wicketType = 'none';
    let shotTag = 'Solid defence';

    if (roll < 0.22) { shotTag = 'Dot ball'; }
    else if (roll < 0.5) { batsmanRuns = 1; shotTag = 'Quick single'; }
    else if (roll < 0.62) { batsmanRuns = 2; shotTag = 'Crisp drive for two'; }
    else if (roll < 0.78) { batsmanRuns = 4; shotTag = 'Cracking cover drive'; }
    else if (roll < 0.87) { batsmanRuns = 6; shotTag = 'Launched over long-on'; }
    else if (roll < 0.92) { extraType = 'wide'; extraRuns = 1; isLegal = false; shotTag = 'Wide down leg'; }
    else if (roll < 0.94) { extraType = 'bye'; extraRuns = 1; shotTag = 'Sneaked a bye'; }
    else { isWicket = true; wicketType = Math.random() < 0.5 ? 'caught' : 'bowled'; shotTag = 'Big breakthrough!'; }

    const totalRuns = batsmanRuns + extraRuns;
    const legalAfter = active.legalBalls + (isLegal ? 1 : 0);
    const ballInOver = isLegal ? (legalAfter % 6 === 0 ? 6 : legalAfter % 6) : ballBefore + 1;
    const overLabel = `${over - 1}.${ballInOver}`;
    const runsAfter = active.runs + totalRuns;
    const wicketsAfter = active.wickets + (isWicket ? 1 : 0);
    const scoreStr = `${runsAfter}/${wicketsAfter} (${fmtOvers(legalAfter)})`;

    const commentary = isWicket
      ? `WICKET! ${bowler} removes ${striker}! ${active.battingTeam.name} ${scoreStr}.`
      : extraType === 'wide'
        ? `${bowler} strays wide (+1 extra). ${active.battingTeam.name} ${scoreStr}.`
        : extraType === 'bye'
          ? `1 bye sneaks through off ${bowler}. ${active.battingTeam.name} ${scoreStr}.`
          : batsmanRuns === 6
            ? `SIX! ${striker} launches ${bowler} into the stands! ${scoreStr}.`
            : batsmanRuns === 4
              ? `FOUR! ${shotTag} by ${striker} off ${bowler}. ${scoreStr}.`
              : batsmanRuns === 0
                ? `Dot ball from ${bowler} to ${striker}. ${scoreStr}.`
                : `${striker} picks up ${batsmanRuns} off ${bowler}. ${scoreStr}.`;

    this.lastSeq += 1;
    const ball: BallRecord = {
      id: `preview-${this.lastSeq}`,
      matchId: 'demo',
      seq: this.lastSeq,
      cycle: this.cycle,
      innings: sc.currentInnings,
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
      dismissedBatter: isWicket ? striker : null,
      fielder: isWicket && wicketType === 'caught' ? fielders[0] ?? null : null,
      scoreAfter: { runs: runsAfter, wickets: wicketsAfter, overs: fmtOvers(legalAfter) },
      shotTag,
      commentary,
      commentarySource: 'grounded-fallback',
      createdAt: new Date().toISOString(),
    };
    this.balls.push(ball);

    const updated = this.getScorecard();
    if (isLegal && legalAfter % 6 === 0) {
      const ovRuns = this.balls.filter((b) => b.innings === ball.innings && b.over === ball.over).reduce((s, b) => s + b.totalRuns, 0);
      for (const p of this.predictions) {
        if (!p.scored && p.cycle === this.cycle && p.innings === ball.innings && p.over === ball.over) {
          const res = scorePick(p.bucket, ovRuns);
          p.actualRuns = ovRuns;
          p.actualBucket = res.bucket;
          p.points = res.points;
          p.scored = true;
          p.scoredAt = new Date().toISOString();
          return { ball, scorecard: updated, scoredToast: `Over ${ball.over} settled: ${ovRuns} runs (${res.bucket}) → +${res.points} pts!` };
        }
      }
    }

    if (sc.currentInnings === 1 && updated.innings1.completed && !this.summaries.some((s) => s.innings === 1)) {
      this.summaries.push(this.buildSummary(updated.innings1, null));
    }
    if (updated.innings2?.completed && !this.summaries.some((s) => s.innings === 2)) {
      this.summaries.push(this.buildSummary(updated.innings2, updated.result));
    }

    return { ball, scorecard: this.getScorecard(), scoredToast: null };
  }

  predict(user: User, innings: 1 | 2, over: number, bucket: PredictionBucket): PredictionRecord {
    const existing = this.predictions.find((p) => p.cycle === this.cycle && p.userId === user.id && p.innings === innings && p.over === over);
    if (existing) throw new Error(`Already predicted "${existing.bucket}" for Innings ${innings}, Over ${over}.`);
    const started = this.balls.some((b) => b.innings === innings && b.over === over);
    if (started) throw new Error(`Over ${over} is already locked.`);
    const rec: PredictionRecord = {
      id: `pred-${Date.now()}`,
      matchId: 'demo',
      cycle: this.cycle,
      userId: user.id,
      userName: user.name,
      innings,
      over,
      bucket,
      actualRuns: null,
      actualBucket: null,
      points: null,
      scored: false,
      createdAt: new Date().toISOString(),
      scoredAt: null,
    };
    this.predictions.unshift(rec);
    return rec;
  }

  getMyPredictions(userId: string): PredictionRecord[] {
    return this.predictions.filter((p) => p.userId === userId);
  }

  getLeaderboard(): LeaderboardEntry[] {
    const map = new Map<string, LeaderboardEntry>();
    for (const p of this.predictions) {
      const e = map.get(p.userId) ?? {
        rank: 0,
        userId: p.userId,
        userName: p.userName,
        points: 0,
        exactHits: 0,
        adjacentHits: 0,
        totalScored: 0,
        totalPredictions: 0,
      };
      e.totalPredictions += 1;
      if (p.scored) {
        e.totalScored += 1;
        e.points += p.points ?? 0;
        if (p.points === 10) e.exactHits += 1;
        if (p.points === 3) e.adjacentHits += 1;
      }
      map.set(p.userId, e);
    }
    return Array.from(map.values())
      .sort((a, b) => b.points - a.points || b.exactHits - a.exactHits)
      .map((e, i) => ({ ...e, rank: i + 1 }));
  }

  getChat(): ChatMessage[] {
    return [...this.chat];
  }

  sendChat(user: User, text: string): { status: 201 | 422 | 429; message?: ChatMessage; error?: string; remaining?: number } {
    const now = Date.now();
    this.rateTimestamps = this.rateTimestamps.filter((t) => now - t < 10_000);
    if (this.rateTimestamps.length >= 5) {
      return { status: 429, error: 'Rate limit exceeded (max 5 messages per 10 seconds).' };
    }
    if (ABUSE_RE.test(text)) {
      return { status: 422, error: 'Message blocked by AI moderation.' };
    }
    this.rateTimestamps.push(now);
    const msg: ChatMessage = {
      id: `chat-${now}`,
      matchId: 'demo',
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      text: text.trim(),
      createdAt: new Date().toISOString(),
    };
    this.chat.push(msg);
    return { status: 201, message: msg, remaining: Math.max(0, 5 - this.rateTimestamps.length) };
  }

  ask(question: string): AskResponse {
    const sc = this.getScorecard();
    const q = question.toLowerCase();
    if (OUT_OF_SCOPE_RE.test(q)) {
      return {
        answer: "I can only answer questions from this match's stored ball-by-ball data. I don't have weather, salaries, career history, or future predictions.",
        grounded: true,
        refused: true,
        source: 'refusal-guard',
        factsUsed: [],
        matchSeq: sc.lastSeq,
      };
    }

    const batters = [...sc.innings1.battingCard, ...(sc.innings2?.battingCard ?? [])].sort((a, b) => b.runs - a.runs);
    const bowlers = [...sc.innings1.bowlingCard, ...(sc.innings2?.bowlingCard ?? [])].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

    if (/top\s*scorer|most\s*runs|highest/.test(q) && batters[0]) {
      const top = batters[0];
      return {
        answer: `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`topScorer: ${top.name} ${top.runs}(${top.balls})`],
        matchSeq: sc.lastSeq,
      };
    }
    if (/bowler|wicket/.test(q) && bowlers[0]) {
      const bw = bowlers[0];
      return {
        answer: `${bw.name} leads with ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}).`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`topBowler: ${bw.name}`],
        matchSeq: sc.lastSeq,
      };
    }
    if (/target|require|rrr/.test(q)) {
      return {
        answer: sc.target
          ? `${sc.battingTeam.name} need ${sc.requiredRuns} off ${sc.ballsRemaining} balls to chase ${sc.target} (RRR ${sc.requiredRunRate ?? 0}).`
          : `Still in innings 1 (${sc.runs}/${sc.wickets} in ${sc.overs} overs, CRR ${sc.runRate}). No target set yet.`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: [`score: ${sc.runs}/${sc.wickets}`],
        matchSeq: sc.lastSeq,
      };
    }
    if (/extra|wide|bye/.test(q)) {
      const e = sc.extras;
      return {
        answer: `${sc.battingTeam.name} have ${e.total} extras (${e.wide} wd, ${e.noball} nb, ${e.bye} b, ${e.legbye} lb).`,
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['extras'],
        matchSeq: sc.lastSeq,
      };
    }
    if (/six/.test(q)) {
      const s = batters.sort((a, b) => b.sixes - a.sixes)[0];
      return {
        answer: s && s.sixes > 0 ? `${s.name} leads with ${s.sixes} sixes.` : 'No sixes have been hit yet.',
        grounded: true,
        refused: false,
        source: 'deterministic-facts',
        factsUsed: ['sixes'],
        matchSeq: sc.lastSeq,
      };
    }
    return {
      answer: `${sc.battingTeam.name} are ${sc.runs}/${sc.wickets} in ${sc.overs} overs (CRR ${sc.runRate}). Try asking about the top scorer, best bowler, target, extras, or most sixes.`,
      grounded: true,
      refused: false,
      source: 'deterministic-facts',
      factsUsed: ['score'],
      matchSeq: sc.lastSeq,
    };
  }
}

export const standaloneDemo = new StandaloneDemoEngine();
