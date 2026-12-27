import { useEffect, useState } from 'react';
import { Award, CheckCircle2, ChevronLeft, ChevronRight, Lock, Target, Trophy } from 'lucide-react';
import { api, ApiError } from '../api';
import type {
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  User,
} from '../types';

interface PredictionsPanelProps {
  matchId: string;
  scorecard: MatchScorecard;
  user: User | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onRequireAuth: () => void;
  onPredictionCreated: (prediction: PredictionRecord) => void;
}

const BUCKETS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Par over' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionsPanel({
  matchId,
  scorecard,
  user,
  myPredictions,
  leaderboard,
  onRequireAuth,
  onPredictionCreated,
}: PredictionsPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [picksPage, setPicksPage] = useState(1);
  const [lbPage, setLbPage] = useState(1);

  const PICKS_PER_PAGE = 5;
  const LB_PER_PAGE = 5;
  const picksTotalPages = Math.max(1, Math.ceil(myPredictions.length / PICKS_PER_PAGE));
  const lbTotalPages = Math.max(1, Math.ceil(leaderboard.length / LB_PER_PAGE));

  useEffect(() => {
    if (picksPage > picksTotalPages) setPicksPage(picksTotalPages);
  }, [picksPage, picksTotalPages]);
  useEffect(() => {
    if (lbPage > lbTotalPages) setLbPage(lbTotalPages);
  }, [lbPage, lbTotalPages]);

  const pagedPicks = myPredictions.slice((picksPage - 1) * PICKS_PER_PAGE, picksPage * PICKS_PER_PAGE);
  const pagedLeaderboard = leaderboard.slice((lbPage - 1) * LB_PER_PAGE, lbPage * LB_PER_PAGE);

  const target = scorecard.nextUnlockedOver;
  const existingForTarget = target
    ? myPredictions.find(
        (p) =>
          p.cycle === scorecard.cycle &&
          p.innings === target.innings &&
          p.over === target.over,
      )
    : undefined;

  const handleSubmit = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!target) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.predict(matchId, target.innings, target.over, selectedBucket);
      onPredictionCreated(res.prediction);
      setFeedback({
        type: 'ok',
        text: `Locked "${selectedBucket}" for Inn ${target.innings}, Over ${target.over}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Prediction Card */}
      <div className="glass-card rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-amber-400" />
            <h3 className="font-display text-sm font-bold text-white">Predict Next Over</h3>
          </div>
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
            10 pts exact · 3 pts adjacent
          </span>
        </div>

        {!target ? (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-pitch-700 bg-pitch-900/70 p-3 text-xs text-slate-400">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Match cycle complete. Predictions reopen as soon as the next match begins!</span>
          </div>
        ) : existingForTarget ? (
          <div className="mt-3 rounded-xl border border-turf-500/35 bg-turf-500/10 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-turf-300">
              <CheckCircle2 className="h-4 w-4" />
              <span>
                Locked in for Innings {target.innings}, Over {target.over}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between text-xs text-slate-300">
              <span>Your pick:</span>
              <span className="rounded-lg bg-pitch-950 px-2.5 py-1 font-mono text-sm font-bold text-amber-300">
                {existingForTarget.bucket} runs
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Scores automatically as soon as Over {target.over} finishes. One prediction per fan per over.
            </p>
          </div>
        ) : (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                Target: <strong className="text-white">Innings {target.innings}, Over {target.over}</strong>
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-turf-400">
                <span className="h-1.5 w-1.5 rounded-full bg-turf-400 animate-pulse" />
                Open
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Runs bucket prediction">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedBucket(b.value)}
                    className={`min-h-[60px] rounded-xl border p-3 text-center transition focus:outline-none focus:ring-2 focus:ring-amber-400 sm:p-2.5 ${
                      active
                        ? 'border-amber-400 bg-amber-400/15 text-white shadow-lg shadow-amber-500/10'
                        : 'border-pitch-700 bg-pitch-900/70 text-slate-300 hover:border-pitch-600'
                    }`}
                  >
                    <div className="font-mono text-base font-bold tabular-nums">{b.label}</div>
                    <div className="text-[10px] text-slate-400">{b.hint}</div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="btn-amber mt-3 w-full rounded-xl py-2.5 text-xs font-bold uppercase tracking-wide text-pitch-950 focus:outline-none focus:ring-2 focus:ring-amber-300 disabled:opacity-60"
            >
              {!user
                ? 'Log in to lock prediction'
                : submitting
                  ? 'Locking...'
                  : `Lock ${selectedBucket} runs for Over ${target.over}`}
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-2.5 rounded-xl border px-3 py-2 text-xs ${
              feedback.type === 'ok'
                ? 'border-turf-500/35 bg-turf-500/10 text-turf-300'
                : 'border-red-500/35 bg-red-500/10 text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* My recent picks */}
        {myPredictions.length > 0 && (
          <div className="mt-4 border-t border-pitch-700/70 pt-3">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Your Recent Picks</span>
              <span className="font-mono text-[10px] text-slate-500 tabular-nums">{myPredictions.length}</span>
            </div>
            <div className="mt-2 space-y-1.5">
              {pagedPicks.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg bg-pitch-900/80 px-2.5 py-1.5 text-xs tabular-nums"
                >
                  <span className="text-slate-300">
                    I{p.innings}·O{p.over} <strong className="font-mono text-white">{p.bucket}</strong>
                  </span>
                  {p.scored ? (
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                        p.points === 10
                          ? 'bg-turf-500/20 text-turf-300'
                          : p.points === 3
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-700/60 text-slate-400'
                      }`}
                    >
                      {p.actualRuns}r → +{p.points}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500">pending</span>
                  )}
                </div>
              ))}
            </div>
            {picksTotalPages > 1 && (
              <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                <button
                  type="button"
                  disabled={picksPage <= 1}
                  onClick={() => setPicksPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-0.5 rounded border border-pitch-700 px-2 py-0.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3 w-3" /> Prev
                </button>
                <span className="font-mono tabular-nums">{picksPage}/{picksTotalPages}</span>
                <button
                  type="button"
                  disabled={picksPage >= picksTotalPages}
                  onClick={() => setPicksPage((p) => Math.min(picksTotalPages, p + 1))}
                  className="inline-flex items-center gap-0.5 rounded border border-pitch-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="glass-card rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="font-display text-sm font-bold text-white">Live Leaderboard</h3>
          </div>
          <span className="text-[11px] text-slate-500">{leaderboard.length} fan{leaderboard.length === 1 ? '' : 's'}</span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="mt-4 flex flex-col items-center rounded-xl border border-dashed border-pitch-700 py-6 text-center text-xs text-slate-500">
            <Award className="mb-1.5 h-5 w-5 text-slate-600" />
            No predictions yet. Be first on the board!
          </div>
        ) : (
          <>
            <ol className="mt-3 space-y-1.5">
              {pagedLeaderboard.map((entry) => {
                const isMe = user?.id === entry.userId;
                return (
                  <li
                    key={entry.userId}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs transition ${
                      isMe
                        ? 'border border-turf-500/40 bg-turf-500/10'
                        : 'bg-pitch-900/70'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                          entry.rank === 1
                            ? 'bg-amber-400 text-pitch-950'
                            : entry.rank === 2
                              ? 'bg-slate-300 text-pitch-950'
                              : entry.rank === 3
                                ? 'bg-orange-400 text-pitch-950'
                                : 'bg-pitch-800 text-slate-400'
                        }`}
                      >
                        {entry.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-100">
                          {entry.userName} {isMe && <span className="text-turf-400">(you)</span>}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {entry.exactHits} exact · {entry.adjacentHits} close
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                      {entry.points}
                      <span className="ml-0.5 text-[10px] font-normal text-slate-500">pts</span>
                    </span>
                  </li>
                );
              })}
            </ol>
            {lbTotalPages > 1 && (
              <div className="mt-2.5 flex items-center justify-between text-[10px] text-slate-400">
                <button
                  type="button"
                  disabled={lbPage <= 1}
                  onClick={() => setLbPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-0.5 rounded border border-pitch-700 px-2 py-0.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3 w-3" /> Prev
                </button>
                <span className="font-mono tabular-nums">Page {lbPage}/{lbTotalPages}</span>
                <button
                  type="button"
                  disabled={lbPage >= lbTotalPages}
                  onClick={() => setLbPage((p) => Math.min(lbTotalPages, p + 1))}
                  className="inline-flex items-center gap-0.5 rounded border border-pitch-700 px-2 py-0.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
