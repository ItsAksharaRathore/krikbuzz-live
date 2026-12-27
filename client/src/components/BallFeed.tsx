import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, History, Radio, Sparkles } from 'lucide-react';
import type { BallRecord, InningsSummary } from '../types';
import { ballBadgeStyle } from './HeroScoreboard';

interface BallFeedProps {
  balls: BallRecord[];
  inningsSummaries: InningsSummary[];
  replayedCount: number;
  hasMoreServer?: boolean;
  loadingMore?: boolean;
  totalServerBalls?: number;
  onLoadOlder?: () => void;
}

const BALLS_PER_PAGE = 10;

export function BallFeed({
  balls,
  inningsSummaries,
  replayedCount,
  hasMoreServer = false,
  loadingMore = false,
  totalServerBalls,
  onLoadOlder,
}: BallFeedProps) {
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(balls.length / BALLS_PER_PAGE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const startIdx = (page - 1) * BALLS_PER_PAGE;
  const pageBalls = balls.slice(startIdx, startIdx + BALLS_PER_PAGE);

  if (balls.length === 0) {
    return (
      <div className="glass-card flex flex-col items-center justify-center rounded-2xl p-10 text-center">
        <Radio className="h-8 w-8 animate-pulse text-turf-400" />
        <p className="mt-3 font-medium text-slate-200">Waiting for the next delivery…</p>
        <p className="mt-1 text-xs text-slate-400">
          Balls stream live over WebSocket every 2.5 seconds with AI commentary.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {replayedCount > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-300">
          <History className="h-4 w-4 shrink-0" />
          <span>
            Caught up seamlessly: replayed <strong>{replayedCount}</strong> missed ball{replayedCount === 1 ? '' : 's'} in sequence order.
          </span>
        </div>
      )}

      {/* AI Innings Summaries (G2) */}
      {inningsSummaries.length > 0 && (
        <div className="space-y-2.5">
          {inningsSummaries.map((sum) => (
            <article
              key={`${sum.cycle}-${sum.innings}`}
              className="ai-summary-card rounded-2xl p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
                  <Sparkles className="h-4 w-4 shrink-0" />
                  <span>AI Innings {sum.innings} Summary</span>
                </div>
                <span className="font-mono text-xs text-slate-300 tabular-nums">
                  {sum.battingTeam} · {sum.runs}/{sum.wickets} ({sum.overs})
                </span>
              </div>
              <p className="mt-2 text-sm font-medium text-white">{sum.summary}</p>
              <ul className="mt-2.5 space-y-1.5">
                {sum.highlights.map((h, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-slate-300">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-violet-500/30 font-mono text-[10px] font-bold text-violet-200">
                      {i + 1}
                    </span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}

      {/* Ball-by-ball cards */}
      <div className="space-y-2" role="log" aria-label="Ball by ball commentary feed" aria-live="polite">
        {pageBalls.map((ball, idx) => {
          const badge = ballBadgeStyle(ball);
          const isHighlight = ball.isWicket || ball.batsmanRuns >= 4;
          return (
            <article
              key={`${ball.matchId}-${ball.seq}`}
              className={`feed-card rounded-2xl border px-3.5 py-3 ${
                page === 1 && idx === 0 ? 'animate-slide-in' : ''
              } ${
                ball.isWicket
                  ? 'border-red-500/45 bg-red-500/10 shadow-lg shadow-red-500/5'
                  : ball.batsmanRuns === 6
                    ? 'border-violet-500/45 bg-violet-500/10 shadow-lg shadow-violet-500/5'
                    : ball.batsmanRuns === 4
                      ? 'border-amber-500/40 bg-amber-500/10 shadow-lg shadow-amber-500/5'
                      : 'border-pitch-700/70 bg-pitch-900/75 hover:border-pitch-600'
              }`}
            >
              <div className="flex items-start gap-3">
                {/* Ball outcome pill + over label */}
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <span
                    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold tabular-nums ${badge.classes}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[11px] font-medium text-slate-400 tabular-nums">
                    {ball.overLabel}
                  </span>
                </div>

                {/* Details */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-200">
                      <span>{ball.bowler}</span>{' '}
                      <span className="text-slate-500 font-normal">to</span>{' '}
                      <span>{ball.striker}</span>{' '}
                      <span className="rounded bg-pitch-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        #{ball.seq}
                      </span>
                      {ball.replayed && (
                        <span className="ml-1.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                          replayed
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                    </span>
                  </div>

                  {/* AI Commentary line */}
                  {ball.commentary ? (
                    <p
                      className={`mt-1.5 text-sm leading-snug ${
                        isHighlight ? 'font-medium text-white' : 'text-slate-300'
                      }`}
                    >
                      {ball.commentary}
                    </p>
                  ) : (
                    <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
                      <Sparkles className="h-3.5 w-3.5 animate-pulse text-violet-400" />
                      <span>{ball.shotTag} · generating AI commentary…</span>
                    </div>
                  )}

                  {ball.commentary && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                      <Sparkles className="h-3 w-3 text-violet-400" />
                      <span>
                        {ball.commentarySource === 'llm' ? 'AI commentary (grounded)' : 'Grounded live commentary'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Pagination & older history loader */}
      {(totalPages > 1 || hasMoreServer) && (
        <div className="flex flex-col items-center justify-between gap-2 rounded-xl border border-pitch-700/70 bg-pitch-900/75 px-3 py-2.5 text-xs text-slate-300 sm:flex-row">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            Showing {startIdx + 1}–{Math.min(startIdx + BALLS_PER_PAGE, balls.length)} of{' '}
            {totalServerBalls && totalServerBalls > balls.length ? totalServerBalls : balls.length} balls
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-pitch-700 bg-pitch-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500 disabled:opacity-40"
              aria-label="Newer balls page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
              {page}/{totalPages}
            </span>
            {page < totalPages ? (
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-pitch-700 bg-pitch-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500"
                aria-label="Older balls page"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : hasMoreServer && onLoadOlder ? (
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadOlder}
                className="inline-flex items-center gap-1 rounded-lg border border-turf-500/40 bg-turf-500/15 px-2.5 py-1 text-[11px] font-semibold text-turf-300 transition hover:bg-turf-500/25 disabled:opacity-50"
              >
                <span>{loadingMore ? 'Loading…' : 'Load older'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-1 rounded-lg border border-pitch-700 bg-pitch-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
