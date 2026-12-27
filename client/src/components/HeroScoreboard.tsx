import { Activity, Flame, Trophy } from 'lucide-react';
import type { BallRecord, MatchScorecard } from '../types';

interface HeroScoreboardProps {
  scorecard: MatchScorecard;
  latestEventBanner: { label: string; sub: string; tone: 'wicket' | 'six' | 'four' } | null;
}

export function ballBadgeStyle(ball: BallRecord): { label: string; classes: string } {
  if (ball.isWicket) {
    return {
      label: 'W',
      classes: 'bg-red-500 text-white ring-2 ring-red-400/50 shadow-lg shadow-red-500/30',
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: ball.extraRuns > 1 ? `${ball.extraRuns}Wd` : 'Wd',
      classes: 'bg-slate-700 text-amber-300 border border-amber-500/40',
    };
  }
  if (ball.extraType === 'noball') {
    return {
      label: ball.batsmanRuns > 0 ? `${ball.totalRuns}Nb` : 'Nb',
      classes: 'bg-slate-700 text-orange-300 border border-orange-500/40',
    };
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return {
      label: `${ball.extraRuns}${ball.extraType === 'bye' ? 'B' : 'Lb'}`,
      classes: 'bg-pitch-800 text-sky-300 border border-sky-500/30',
    };
  }
  if (ball.batsmanRuns === 6) {
    return {
      label: '6',
      classes: 'bg-violet-500 text-white ring-2 ring-violet-400/50 shadow-lg shadow-violet-500/30',
    };
  }
  if (ball.batsmanRuns === 4) {
    return {
      label: '4',
      classes: 'bg-amber-400 text-pitch-950 font-bold ring-2 ring-amber-300/40 shadow-lg shadow-amber-500/20',
    };
  }
  if (ball.batsmanRuns === 0) {
    return {
      label: '•',
      classes: 'bg-pitch-800 text-slate-400 border border-pitch-700',
    };
  }
  return {
    label: String(ball.batsmanRuns),
    classes: 'bg-pitch-800 text-slate-100 border border-turf-500/30',
  };
}

export function HeroScoreboard({ scorecard, latestEventBanner }: HeroScoreboardProps) {
  const { battingTeam, bowlingTeam, striker, nonStriker, currentBowler } = scorecard;

  return (
    <section
      aria-label="Live match scoreboard"
      className="glass-card hero-glow relative overflow-hidden rounded-2xl p-4 sm:p-6"
    >
      {/* Subtle accent top stripe using batting & bowling team colors */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-1.5 opacity-95"
        style={{
          background: `linear-gradient(90deg, ${battingTeam.color}, #10B981, ${bowlingTeam.color})`,
        }}
      />
      {/* Subtle ambient glow behind the score */}
      <div
        className="pointer-events-none -left-20 -top-20 absolute h-56 w-56 rounded-full opacity-20 blur-3xl"
        style={{ backgroundColor: battingTeam.color }}
      />

      {/* Event celebration overlay */}
      {latestEventBanner && (
        <div
          key={`${latestEventBanner.label}-${latestEventBanner.sub}`}
          role="status"
          aria-live="assertive"
          className={`pointer-events-none absolute inset-x-3 top-3 z-20 animate-flash-banner rounded-xl px-3.5 py-2 shadow-xl sm:inset-x-auto sm:right-4 sm:top-4 sm:px-4 ${
            latestEventBanner.tone === 'wicket'
              ? 'bg-red-500 text-white'
              : latestEventBanner.tone === 'six'
                ? 'bg-violet-500 text-white'
                : 'bg-amber-400 text-pitch-950'
          }`}
        >
          <div className="flex items-center justify-center gap-2 font-display text-sm font-bold tracking-wide sm:justify-start sm:text-base">
            <Flame className="h-4 w-4 shrink-0" />
            <span>{latestEventBanner.label}</span>
          </div>
          <div className="truncate text-center text-[11px] font-medium opacity-90 sm:text-left">
            {latestEventBanner.sub}
          </div>
        </div>
      )}

      {/* Top row: venue & status */}
      <div className="relative flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 py-0.5 font-semibold text-red-300 ring-1 ring-red-500/35">
            <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-500 text-red-500" />
            {scorecard.status === 'completed'
              ? 'RESULT'
              : scorecard.status === 'innings_break'
                ? 'INNINGS BREAK'
                : `INN ${scorecard.currentInnings}`}
          </span>
          <span className="font-medium text-slate-200">{scorecard.format}</span>
          <span className="hidden sm:inline">·</span>
          <span className="hidden sm:inline truncate">{scorecard.venue}</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <Activity className="h-3.5 w-3.5 text-turf-400" />
          <span>Cycle #{scorecard.cycle}</span>
          <span>·</span>
          <span>Seq #{scorecard.lastSeq}</span>
        </div>
      </div>

      {/* Main score display */}
      <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3 sm:gap-4">
          {/* Team Emblem */}
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl font-display text-sm font-bold text-white shadow-lg sm:h-14 sm:w-14 sm:text-base"
            style={{
              background: `linear-gradient(135deg, ${battingTeam.color}, rgba(13,19,32,0.9))`,
              boxShadow: `0 8px 24px -8px ${battingTeam.color}`,
            }}
          >
            {battingTeam.code}
          </div>

          <div className="min-w-0" aria-live="polite" aria-atomic="true">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-display text-3xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
                {scorecard.runs}/{scorecard.wickets}
              </span>
              <span className="font-mono text-sm font-semibold text-slate-300 tabular-nums sm:text-xl">
                ({scorecard.overs}
                <span className="text-slate-500">/{scorecard.maxOvers}.0</span>)
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm">
              <span className="font-semibold text-slate-200">{battingTeam.name}</span>
              <span className="text-slate-500">vs {bowlingTeam.shortName}</span>
              <span className="rounded-md bg-turf-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-turf-400 tabular-nums">
                CRR {scorecard.runRate.toFixed(2)}
              </span>
              {scorecard.target !== null && !scorecard.result && (
                <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-amber-300 tabular-nums">
                  Need {scorecard.requiredRuns} off {scorecard.ballsRemaining}b · RRR {scorecard.requiredRunRate?.toFixed(2) ?? '0.00'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Result banner OR first innings recap pill */}
        <div className="flex flex-wrap items-center gap-2">
          {scorecard.result ? (
            <div className="flex items-center gap-2 rounded-xl border border-turf-500/40 bg-turf-500/15 px-3.5 py-2 text-sm font-semibold text-turf-300">
              <Trophy className="h-4 w-4 shrink-0" />
              <span>{scorecard.result}</span>
            </div>
          ) : scorecard.innings2 ? (
            <div className="rounded-xl border border-pitch-700 bg-pitch-900/90 px-3 py-1.5 text-xs text-slate-300 tabular-nums">
              <span className="font-semibold text-white">{scorecard.innings1.battingTeam.code}</span>{' '}
              {scorecard.innings1.runs}/{scorecard.innings1.wickets} ({scorecard.innings1.overs}) ·{' '}
              <span className="text-amber-300">Target {scorecard.target}</span>
            </div>
          ) : (
            <div className="rounded-xl border border-pitch-700 bg-pitch-900/90 px-3 py-1.5 text-xs text-slate-400 tabular-nums">
              Partnership:{' '}
              <span className="font-semibold text-slate-100">
                {scorecard.partnership.runs} ({scorecard.partnership.balls}b)
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Chase progress bar during innings 2 */}
      {scorecard.target !== null && scorecard.target > 0 && (
        <div className="relative mt-4">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
            <span>Chase Progress</span>
            <span className="font-mono text-slate-300">
              {Math.min(scorecard.runs, scorecard.target)} / {scorecard.target} runs (
              {Math.min(100, Math.round((scorecard.runs / scorecard.target) * 100))}%)
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-pitch-900 ring-1 ring-pitch-700/70">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(100, (scorecard.runs / scorecard.target) * 100)}%`,
                background:
                  scorecard.runs >= scorecard.target
                    ? 'linear-gradient(90deg, #10B981, #34D399)'
                    : 'linear-gradient(90deg, #0EA5E9, #10B981, #FBBF24)',
              }}
            />
          </div>
        </div>
      )}

      {/* Middle row: Batters + Bowler + This Over strip */}
      <div className="mt-4 grid gap-3 border-t border-pitch-700/70 pt-4 md:grid-cols-12">
        {/* Batters */}
        <div className="grid grid-cols-2 gap-2 md:col-span-5">
          {[
            { batter: striker, onStrike: true },
            { batter: nonStriker, onStrike: false },
          ].map(({ batter, onStrike }, idx) => (
            <div
              key={idx}
              className={`min-w-0 rounded-xl border px-2.5 py-2 sm:px-3 ${
                onStrike
                  ? 'border-turf-500/40 bg-turf-500/5'
                  : 'border-pitch-700/70 bg-pitch-900/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="truncate font-semibold text-slate-100">
                  {batter ? batter.name : '—'}
                </span>
                {onStrike && batter && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-turf-400" title="On strike" />
                )}
              </div>
              {batter ? (
                <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
                  <span className="text-sm font-bold text-white">
                    {batter.runs}
                    <span className="text-xs font-normal text-slate-400"> ({batter.balls})</span>
                  </span>
                  <span className="text-[11px] text-slate-400">SR {batter.strikeRate.toFixed(0)}</span>
                </div>
              ) : (
                <div className="mt-1 text-xs text-slate-500">Waiting</div>
              )}
            </div>
          ))}
        </div>

        {/* Bowler */}
        <div className="rounded-xl border border-pitch-700/70 bg-pitch-900/60 px-3 py-2 md:col-span-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Bowler
          </div>
          <div className="truncate text-xs font-semibold text-slate-100">
            {currentBowler ? currentBowler.name : '—'}
          </div>
          {currentBowler && (
            <div className="mt-0.5 flex items-baseline justify-between font-mono text-xs tabular-nums">
              <span className="font-bold text-white">
                {currentBowler.wickets}/{currentBowler.runs}
                <span className="font-normal text-slate-400"> ({currentBowler.overs})</span>
              </span>
              <span className="text-[11px] text-slate-400">Ec {currentBowler.economy.toFixed(1)}</span>
            </div>
          )}
        </div>

        {/* This Over ball pills */}
        <div className="flex flex-col justify-center rounded-xl border border-pitch-700/70 bg-pitch-900/60 px-3 py-2 md:col-span-4">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span>This Over ({scorecard.currentOver})</span>
            <span className="font-mono text-slate-400 tabular-nums">
              {scorecard.currentOverBalls.reduce((sum, b) => sum + b.totalRuns, 0)} runs
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {scorecard.currentOverBalls.length === 0 ? (
              <span className="text-xs text-slate-500">Waiting for first delivery...</span>
            ) : (
              scorecard.currentOverBalls.map((ball) => {
                const badge = ballBadgeStyle(ball);
                return (
                  <span
                    key={ball.seq}
                    title={`${ball.overLabel} ${ball.bowler} to ${ball.striker}: ${ball.commentary ?? ball.shotTag}`}
                    className={`inline-flex h-7 min-w-7 animate-ball-pop items-center justify-center rounded-full px-1.5 font-mono text-xs font-semibold tabular-nums ${badge.classes}`}
                  >
                    {badge.label}
                  </span>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
