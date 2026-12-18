import React, { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Flame, RotateCcw, Target, TrendingUp, Trophy, Zap } from 'lucide-react';
import { computeThemePerformance } from '../chess/trainerStats';
import type { PuzzleTrainerProfile } from '../storage/db';
import { ErrorBoundary } from './ErrorBoundary';

interface PuzzleTrainerStatsProps {
  profile: PuzzleTrainerProfile;
  onPracticeTheme: (theme: string) => void;
  onResetTrainerStats: () => void;
}

export const PuzzleTrainerStats: React.FC<PuzzleTrainerStatsProps> = ({
  profile,
  onPracticeTheme,
  onResetTrainerStats,
}) => {
  const { allThemes, weakestThemes } = useMemo(
    () => computeThemePerformance(profile),
    [profile]
  );

  const accuracyPct =
    profile.totalAttempts > 0
      ? Math.round((profile.totalSolved / profile.totalAttempts) * 100)
      : 0;

  const chartData = useMemo(() => {
    if (profile.ratingHistory.length === 0) return [];
    const baseline = {
      attempt: 0,
      rating: 1500,
      puzzleRating: 1500,
      outcome: 'Start',
    };
    return [
      baseline,
      ...profile.ratingHistory.map((pt, i) => ({
        attempt: i + 1,
        rating: pt.rating,
        puzzleRating: pt.puzzleRating,
        outcome: pt.solved ? 'Solved' : 'Missed',
      })),
    ];
  }, [profile.ratingHistory]);

  return (
    <div className="space-y-6">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Glicko-2 Rating</span>
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {profile.glicko.rating}
            <span className="ml-1.5 text-xs font-normal text-slate-400">
              ± {profile.glicko.rd}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {profile.ratingHistory.length} rated attempts
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Overall Accuracy</span>
            <Target className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {profile.totalAttempts > 0 ? `${accuracyPct}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
            {profile.totalSolved} / {profile.totalAttempts} solved
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Best Streak</span>
            <Flame className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-amber-300 tabular-nums">
            {profile.bestStreak}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Survival record</div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Best 3-Min Rush</span>
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {profile.bestRushScore}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">3:00 · 3 strikes</div>
        </div>
      </div>

      {/* Rating Graph & Weakest Themes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Glicko-2 Rating Progression</h2>
              <p className="text-[11px] text-slate-400">
                Updates after each rated puzzle attempt based on puzzle rating and RD.
              </p>
            </div>
            {profile.totalAttempts > 0 && (
              <button
                type="button"
                onClick={onResetTrainerStats}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-rose-500 hover:text-rose-300 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Rating
              </button>
            )}
          </div>

          {chartData.length <= 1 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-[#222930] bg-[#0e1113] px-6 text-center text-xs text-slate-400">
              Complete at least 1 puzzle in Rated mode to chart your Glicko-2 rating progression.
            </div>
          ) : (
            <ErrorBoundary
              compact
              title="Rating Graph Unavailable"
              resetKey={`trainer_chart_${chartData.length}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke="#222930" strokeDasharray="3 3" />
                    <XAxis dataKey="attempt" tick={{ fill: '#64748b', fontSize: 11 }} />
                    <YAxis
                      domain={['auto', 'auto']}
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      width={42}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0e1113',
                        borderColor: '#2c353d',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="rating"
                      name="Your Glicko-2"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={{ r: 2.5, fill: '#10b981' }}
                      activeDot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ErrorBoundary>
          )}
        </div>

        {/* Weakest Themes */}
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Weakest Tactical Themes</h2>
              <p className="text-[11px] text-slate-400">
                Lowest accuracy themes — jump directly into a focused drill.
              </p>
            </div>
            <Trophy className="h-4 w-4 text-amber-400" />
          </div>

          {weakestThemes.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-[#222930] bg-[#0e1113] px-6 text-center text-xs text-slate-400">
              Solve or attempt puzzles across different motifs to identify your weakest themes.
            </div>
          ) : (
            <div className="space-y-2">
              {weakestThemes.map((t) => (
                <div
                  key={t.theme}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#272f36] bg-[#0e1113] px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">{t.label}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                      {t.solved}/{t.attempts} solved ·{' '}
                      <span
                        className={
                          t.accuracyPct < 50
                            ? 'text-rose-400'
                            : t.accuracyPct < 75
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }
                      >
                        {t.accuracyPct}%
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPracticeTheme(t.theme)}
                    className="rounded-md bg-emerald-600/20 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-600 hover:text-white whitespace-nowrap shrink-0 transition-colors"
                  >
                    Train Theme
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Accuracy Per Theme Table */}
      <div className="overflow-x-auto rounded-xl border border-[#272f36] bg-[#15191d]">
        <div className="border-b border-[#272f36] px-4 py-3 text-sm font-semibold text-white">
          Accuracy Per Theme
        </div>
        {allThemes.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No theme attempts recorded yet.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#272f36] bg-[#111519] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Theme</th>
                <th className="px-4 py-2.5 text-right font-medium">Attempts</th>
                <th className="px-4 py-2.5 text-right font-medium">Solved</th>
                <th className="px-4 py-2.5 text-right font-medium">Avg Time</th>
                <th className="px-4 py-2.5 text-right font-medium">Accuracy</th>
                <th className="px-4 py-2.5 text-right font-medium">Practice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222930]">
              {allThemes.map((row) => (
                <tr key={row.theme} className="hover:bg-[#1a2026]">
                  <td className="px-4 py-2.5 font-medium text-white">{row.label}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                    {row.attempts}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                    {row.solved}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-400 tabular-nums">
                    {row.avgTimeSec}s
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    <span
                      className={
                        row.accuracyPct >= 75
                          ? 'text-emerald-400'
                          : row.accuracyPct >= 50
                            ? 'text-amber-300'
                            : 'text-rose-400'
                      }
                    >
                      {row.accuracyPct}%
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onPracticeTheme(row.theme)}
                      className="rounded border border-[#2c353d] bg-[#0e1113] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-500 hover:text-emerald-300 whitespace-nowrap shrink-0"
                    >
                      Filter
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
