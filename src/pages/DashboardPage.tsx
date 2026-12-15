import React from 'react';
import { ArrowRight, BookOpen, Brain, Cpu, GraduationCap, History, Puzzle, Upload } from 'lucide-react';
import { computePlayerStatistics } from '../chess/stats';
import type { ChessPuzzle, GameRecord, TrainingPlan } from '../chess/types';

export type NavSection =
  | 'dashboard'
  | 'play'
  | 'analyze'
  | 'import'
  | 'history'
  | 'puzzles'
  | 'coach'
  | 'statistics'
  | 'settings';

interface DashboardPageProps {
  games: GameRecord[];
  puzzles: ChessPuzzle[];
  trainingPlan: TrainingPlan | null;
  onNavigate: (section: NavSection) => void;
  onOpenGame: (gameId: string) => void;
  onLoadQuickSample: () => Promise<void>;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  games,
  puzzles,
  trainingPlan,
  onNavigate,
  onOpenGame,
  onLoadQuickSample,
}) => {
  const stats = computePlayerStatistics(games);
  const unsolvedPuzzles = puzzles.filter((p) => p.status !== 'solved');
  const recentGames = games.slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Hero / Primary Action Strip */}
      <div className="flex flex-col justify-between gap-5 rounded-xl border border-[#272f36] bg-[#15191d] p-6 lg:flex-row lg:items-center">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Checkmate AI Analysis Studio
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            Free local Stockfish 19 WASM game review, mistake-driven tactical puzzles, and human-friendly coaching — with unlimited PGN, Chess.com, and Lichess imports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
          >
            <Upload className="h-4 w-4" />
            Import &amp; Analyze Game
          </button>
          <button
            type="button"
            onClick={() => onNavigate('play')}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 whitespace-nowrap"
          >
            <GraduationCap className="h-4 w-4" />
            Play vs Coach
          </button>
          {games.length === 0 && (
            <button
              type="button"
              onClick={onLoadQuickSample}
              className="inline-flex items-center gap-2 rounded-lg border border-[#2c353d] bg-[#0e1113] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-emerald-500 whitespace-nowrap"
            >
              Try Sample Game
            </button>
          )}
        </div>
      </div>

      {/* Key Metrics Row (Real Data Only) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs font-medium text-slate-400">Games Analyzed</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold text-white tabular-nums">
              {stats.analyzedGames}
            </span>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {stats.totalGames} imported
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs font-medium text-slate-400">Average Accuracy (Open Formula)</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
              {stats.analyzedGames > 0 ? `${stats.avgAccuracy}%` : '—'}
            </span>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {stats.analyzedGames > 0 ? `${stats.avgAcpl} ACPL` : 'No data yet'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs font-medium text-slate-400">Personal Puzzle Queue</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold text-white tabular-nums">
              {unsolvedPuzzles.length}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('puzzles')}
              className="text-xs font-medium text-emerald-400 hover:underline"
            >
              Practice now
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs font-medium text-slate-400">Win / Draw / Loss</div>
          <div className="mt-2 flex items-baseline justify-between font-mono text-lg font-bold tabular-nums">
            <span className="text-emerald-400">{stats.winPct}%</span>
            <span className="text-slate-400">{stats.drawPct}%</span>
            <span className="text-rose-400">{stats.lossPct}%</span>
          </div>
        </div>
      </div>

      {/* Two-Column Main Area: Recent Games + Training Focus */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Recent Games */}
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Recent Games</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {recentGames.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#2c353d] bg-[#0e1113] p-8 text-center">
              <p className="text-sm text-slate-300">No games in your local library yet.</p>
              <p className="mt-1 text-xs text-slate-500">
                Import from Chess.com, Lichess, or paste a PGN to build your personal analytics.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#222930] rounded-lg border border-[#272f36] bg-[#0e1113]">
              {recentGames.map((g) => {
                const playerAcc = g.analysis
                  ? g.playerPerspective === 'w'
                    ? g.analysis.whiteAccuracy
                    : g.analysis.blackAccuracy
                  : null;
                return (
                  <div
                    key={g.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white">
                        {g.headers.white} vs {g.headers.black}
                      </div>
                      <div className="mt-0.5 text-slate-400">
                        {g.headers.result} · {g.analysis?.opening.name || g.headers.opening || g.headers.event} ·{' '}
                        {g.headers.date}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {playerAcc !== null ? (
                        <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                          {playerAcc}% acc
                        </span>
                      ) : (
                        <span className="text-slate-500">Unanalyzed</span>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenGame(g.id)}
                        className="rounded-md border border-[#2c353d] bg-[#161c22] px-3 py-1.5 font-medium text-slate-200 hover:border-emerald-500 hover:text-white"
                      >
                        {g.analysis ? 'Review' : 'Analyze'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Training Focus & Quick Tools */}
        <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Coaching Focus</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('coach')}
              className="text-xs font-medium text-emerald-400 hover:underline"
            >
              Open AI Coach
            </button>
          </div>

          {trainingPlan ? (
            <div className="space-y-3 rounded-lg border border-[#272f36] bg-[#0e1113] p-4 text-xs">
              <div className="font-semibold text-emerald-300">{trainingPlan.primaryWeakness}</div>
              <p className="leading-relaxed text-slate-300">{trainingPlan.summary}</p>
              <div className="pt-1 text-slate-400">
                Completed tasks:{' '}
                <span className="font-mono text-white">
                  {trainingPlan.tasks.filter((t) => t.completed).length} / {trainingPlan.tasks.length}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-4 text-xs leading-relaxed text-slate-300">
              {stats.analyzedGames > 0
                ? `Across ${stats.analyzedGames} analyzed games, you average ${stats.blundersPerGame} blunders and ${stats.mistakesPerGame} mistakes per game. Generate a custom training plan in AI Coach.`
                : 'Analyze games with Stockfish to detect recurring tactical motifs, opening departures, and endgame blind spots.'}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => onNavigate('puzzles')}
              className="flex items-center gap-2.5 rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-left text-xs transition-colors hover:border-emerald-500"
            >
              <Puzzle className="h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-white">Mistake Puzzles</div>
                <div className="text-slate-400">{puzzles.length} saved positions</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('statistics')}
              className="flex items-center gap-2.5 rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-left text-xs transition-colors hover:border-emerald-500"
            >
              <BookOpen className="h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-white">Opening &amp; Stats</div>
                <div className="text-slate-400">{stats.openings.length} openings tracked</div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-[#222930] bg-[#0e1113] px-3 py-2.5 text-[11px] text-slate-400">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>Engine: Local Stockfish 19 WASM in Web Worker (zero daily analysis limits)</span>
          </div>
        </div>
      </div>
    </div>
  );
};
