export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface TeamInfo {
  code: string;
  name: string;
  shortName: string;
  color: string;
  players: string[];
  bowlers: string[];
}

export type MatchStatus = 'live' | 'innings_break' | 'completed' | 'upcoming';

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketType = 'none' | 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';

export interface BallRecord {
  id: string;
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  /** 1-indexed over number (1..maxOvers) */
  over: number;
  /** 1-indexed legal ball number within the over (for extras like wide/nb, repeats current legal ball + 1 preview) */
  ballInOver: number;
  /** Human display like "2.3" */
  overLabel: string;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  batsmanRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  dismissedBatter: string | null;
  fielder: string | null;
  scoreAfter: {
    runs: number;
    wickets: number;
    overs: string;
  };
  shotTag: string;
  commentary: string | null;
  commentarySource: 'llm' | 'grounded-fallback' | null;
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string;
  order: number;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noballs: number;
  dots: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  overs: string;
  batter: string;
  dismissalText: string;
}

export interface InningsSummary {
  innings: 1 | 2;
  cycle: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  summary: string;
  highlights: string[];
  source: 'llm' | 'grounded-fallback';
  createdAt: string;
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  oversFloat: number;
  runRate: number;
  extras: {
    wide: number;
    noball: number;
    bye: number;
    legbye: number;
    total: number;
  };
  battingCard: BatterStats[];
  bowlingCard: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  partnership: {
    runs: number;
    balls: number;
  };
  recentOverBalls: BallRecord[];
  overTotals: {
    over: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    complete: boolean;
    bucket: PredictionBucket | null;
  }[];
  completed: boolean;
}

export interface MatchScorecard {
  matchId: string;
  title: string;
  venue: string;
  format: string;
  maxOvers: number;
  status: MatchStatus;
  cycle: number;
  lastSeq: number;
  currentInnings: 1 | 2;
  currentOver: number;
  nextUnlockedOver: { innings: 1 | 2; over: number } | null;
  teamA: TeamInfo;
  teamB: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  result: string | null;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  partnership: { runs: number; balls: number };
  extras: InningsState['extras'];
  battingCard: BatterStats[];
  bowlingCard: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  recentBalls: BallRecord[];
  currentOverBalls: BallRecord[];
  innings1: InningsState;
  innings2: InningsState | null;
  inningsSummaries: InningsSummary[];
  updatedAt: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  venue: string;
  format: string;
  maxOvers: number;
  status: MatchStatus;
  teamA: Pick<TeamInfo, 'code' | 'name' | 'shortName' | 'color'>;
  teamB: Pick<TeamInfo, 'code' | 'name' | 'shortName' | 'color'>;
  score: string;
  overs: string;
  runRate: number;
  currentInnings: 1 | 2;
  target: number | null;
  lastSeq: number;
  result: string | null;
  isLiveDemo: boolean;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scored: boolean;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalScored: number;
  totalPredictions: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: 'llm' | 'deterministic-facts' | 'refusal-guard';
  factsUsed: string[];
  matchSeq: number;
}

export type PubSubEvent =
  | { type: 'ball'; matchId: string; ball: BallRecord; scorecard: MatchScorecard; broadcastTs: number }
  | { type: 'commentary'; matchId: string; seq: number; cycle: number; commentary: string; source: 'llm' | 'grounded-fallback' }
  | { type: 'chat'; matchId: string; message: ChatMessage }
  | { type: 'leaderboard'; matchId: string; leaderboard: LeaderboardEntry[] }
  | { type: 'prediction_scored'; matchId: string; cycle: number; innings: 1 | 2; over: number; actualRuns: number; actualBucket: PredictionBucket; results: { userId: string; userName: string; bucket: PredictionBucket; points: number }[] }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummary }
  | { type: 'sim_status'; matchId: string; running: boolean; intervalMs: number };

export interface MatchConfig {
  id: string;
  title: string;
  venue: string;
  format: string;
  maxOvers: number;
  teamA: TeamInfo;
  teamB: TeamInfo;
  isLiveDemo: boolean;
}
