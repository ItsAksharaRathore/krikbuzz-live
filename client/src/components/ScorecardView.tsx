import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { InningsState, InningsSummary, MatchScorecard } from '../types';

interface ScorecardViewProps {
  scorecard: MatchScorecard;
}

export function ScorecardView({ scorecard }: ScorecardViewProps) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    scorecard.innings2 ? scorecard.currentInnings : 1,
  );

  const inn: InningsState = selectedInnings === 2 && scorecard.innings2 ? scorecard.innings2 : scorecard.innings1;
  const summary: InningsSummary | undefined = scorecard.inningsSummaries.find(
    (s) => s.innings === inn.innings,
  );

  return (
    <div className="space-y-4">
      {/* Innings switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSelectedInnings(1)}
          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition sm:flex-none sm:px-3.5 ${
            inn.innings === 1
              ? 'border-turf-500/50 bg-turf-500/15 text-turf-300'
              : 'border-pitch-700 bg-pitch-900/70 text-slate-400 hover:text-white'
          }`}
        >
          {scorecard.innings1.battingTeam.code} · {scorecard.innings1.runs}/{scorecard.innings1.wickets} ({scorecard.innings1.overs})
        </button>
        {scorecard.innings2 && (
          <button
            type="button"
            onClick={() => setSelectedInnings(2)}
            className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition sm:flex-none sm:px-3.5 ${
              inn.innings === 2
                ? 'border-turf-500/50 bg-turf-500/15 text-turf-300'
                : 'border-pitch-700 bg-pitch-900/70 text-slate-400 hover:text-white'
            }`}
          >
            {scorecard.innings2.battingTeam.code} · {scorecard.innings2.runs}/{scorecard.innings2.wickets} ({scorecard.innings2.overs})
          </button>
        )}
      </div>

      {/* AI summary card for this innings if available */}
      {summary && (
        <div className="rounded-2xl border border-violet-500/35 bg-violet-950/35 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-violet-300">
            <Sparkles className="h-4 w-4" />
            <span>Innings {summary.innings} AI Highlights</span>
          </div>
          <p className="mt-1.5 text-sm text-white">{summary.summary}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-300">
            {summary.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Batting card */}
      <div className="glass-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-pitch-700/70 px-3 py-3 sm:px-4">
          <h3 className="font-display text-sm font-bold text-white">
            {inn.battingTeam.name} Batting
          </h3>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums sm:text-xs">
            Extras: {inn.extras.total} (wd {inn.extras.wide}, nb {inn.extras.noball}, b {inn.extras.bye}, lb {inn.extras.legbye})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-pitch-900/80 text-[10px] uppercase tracking-wider text-slate-400 sm:text-[11px]">
              <tr>
                <th className="px-3 py-2.5 sm:px-4">Batter</th>
                <th className="px-1.5 py-2.5 text-right sm:px-2">R</th>
                <th className="px-1.5 py-2.5 text-right sm:px-2">B</th>
                <th className="px-1.5 py-2.5 text-right sm:px-2">4s</th>
                <th className="px-1.5 py-2.5 text-right sm:px-2">6s</th>
                <th className="px-3 py-2.5 text-right sm:px-4">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pitch-800/80 tabular-nums">
              {inn.battingCard.map((b) => (
                <tr key={b.name} className="hover:bg-pitch-800/40">
                  <td className="px-3 py-2.5 sm:px-4">
                    <div className="font-semibold text-slate-100">
                      {b.name}
                      {!b.isOut && <span className="ml-1 text-turf-400">*</span>}
                    </div>
                    <div className="text-[11px] text-slate-500">{b.dismissalText}</div>
                  </td>
                  <td className="px-1.5 py-2.5 text-right font-mono font-bold text-white sm:px-2">{b.runs}</td>
                  <td className="px-1.5 py-2.5 text-right font-mono text-slate-300 sm:px-2">{b.balls}</td>
                  <td className="px-1.5 py-2.5 text-right font-mono text-slate-400 sm:px-2">{b.fours}</td>
                  <td className="px-1.5 py-2.5 text-right font-mono text-slate-400 sm:px-2">{b.sixes}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-slate-300 sm:px-4">{b.strikeRate.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bowling card */}
      <div className="glass-card overflow-hidden rounded-2xl">
        <div className="border-b border-pitch-700/70 px-4 py-3">
          <h3 className="font-display text-sm font-bold text-white">
            {inn.bowlingTeam.name} Bowling
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-pitch-900/80 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Bowler</th>
                <th className="px-2 py-2.5 text-right">O</th>
                <th className="px-2 py-2.5 text-right">R</th>
                <th className="px-2 py-2.5 text-right">W</th>
                <th className="px-4 py-2.5 text-right">ECON</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pitch-800/80 tabular-nums">
              {inn.bowlingCard.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-center text-slate-500">
                    No overs bowled yet.
                  </td>
                </tr>
              ) : (
                inn.bowlingCard.map((bw) => (
                  <tr key={bw.name} className="hover:bg-pitch-800/40">
                    <td className="px-4 py-2.5 font-semibold text-slate-100">{bw.name}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300">{bw.overs}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300">{bw.runs}</td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-turf-400">{bw.wickets}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-300">{bw.economy.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Over-by-over Manhattan Bar Chart & Fall of Wickets */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="glass-card rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-white">Runs by Over</h3>
            <span className="text-[10px] text-slate-400">Manhattan</span>
          </div>
          {inn.overTotals.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">Waiting for overs…</p>
          ) : (
            (() => {
              const maxRuns = Math.max(12, ...inn.overTotals.map((o) => o.runs));
              return (
                <div className="mt-4 flex h-36 items-end justify-between gap-2 px-1">
                  {inn.overTotals.map((ov) => {
                    const heightPct = Math.max(10, Math.round((ov.runs / maxRuns) * 100));
                    const barColor =
                      ov.runs >= 11
                        ? 'from-violet-500 to-fuchsia-400'
                        : ov.runs >= 6
                          ? 'from-turf-500 to-emerald-300'
                          : 'from-sky-500 to-cyan-300';
                    return (
                      <div key={ov.over} className="flex flex-1 flex-col items-center gap-1">
                        <div className="flex flex-col items-center gap-0.5">
                          {ov.wickets > 0 && (
                            <span
                              title={`${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'}`}
                              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9px] font-bold text-white shadow"
                            >
                              {ov.wickets}W
                            </span>
                          )}
                          <span className="font-mono text-[11px] font-bold text-white tabular-nums">
                            {ov.runs}
                          </span>
                        </div>
                        <div className="flex h-20 w-full items-end justify-center">
                          <div
                            className={`w-full max-w-[34px] rounded-t-lg bg-gradient-to-t ${barColor} shadow-md transition-all duration-500`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">O{ov.over}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>

        <div className="glass-card rounded-2xl p-4">
          <h3 className="font-display text-sm font-bold text-white">Fall of Wickets</h3>
          {inn.fallOfWickets.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No wickets fallen yet.</p>
          ) : (
            <div className="mt-3 space-y-1.5 text-xs">
              {inn.fallOfWickets.map((f) => (
                <div key={f.wicketNumber} className="flex items-center justify-between gap-2 text-slate-300">
                  <span className="truncate">
                    <span className="font-mono font-bold text-red-400">
                      {f.runs}/{f.wicketNumber}
                    </span>{' '}
                    {f.batter}
                  </span>
                  <span className="shrink-0 font-mono text-slate-500 tabular-nums">({f.overs})</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
