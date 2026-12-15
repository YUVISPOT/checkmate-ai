import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computePlayerStatistics } from '../chess/stats';
import type { GameRecord } from '../chess/types';

interface StatisticsPageProps {
  games: GameRecord[];
  onGoToImport: () => void;
}

export const StatisticsPage: React.FC<StatisticsPageProps> = ({ games, onGoToImport }) => {
  const stats = computePlayerStatistics(games);

  if (stats.analyzedGames === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-[#272f36] bg-[#15191d] p-12 text-center">
        <h1 className="text-xl font-bold text-white">Performance Statistics</h1>
        <p className="mt-2 text-sm text-slate-400">
          No analyzed games available yet. Checkmate AI never fabricates statistics — run Stockfish review on at least one imported game to populate your real metrics.
        </p>
        <button
          type="button"
          onClick={onGoToImport}
          className="mt-6 rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          Import &amp; Analyze a Game
        </button>
      </div>
    );
  }

  const phaseWeaknessChart = [
    { phase: 'Opening', errors: stats.weaknesses.openingIssues },
    { phase: 'Middlegame', errors: stats.weaknesses.middlegameIssues },
    { phase: 'Endgame', errors: stats.weaknesses.endgameIssues },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Performance Analytics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Computed exclusively from your {stats.analyzedGames} Stockfish-analyzed games. Accuracy uses Checkmate AI&apos;s open win-probability decay formula (distinct from Chess.com CAPS).
        </p>
      </div>

      {/* Top KPI Grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs text-slate-400">Analyzed Games</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {stats.analyzedGames}
          </div>
        </div>
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs text-slate-400">Avg Accuracy (Open)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {stats.avgAccuracy}%
          </div>
        </div>
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs text-slate-400">Avg Centipawn Loss</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {stats.avgAcpl} cp
          </div>
        </div>
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs text-slate-400">Blunders / Game</div>
          <div className="mt-1 font-mono text-2xl font-bold text-rose-400 tabular-nums">
            {stats.blundersPerGame}
          </div>
        </div>
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="text-xs text-slate-400">Mistakes · Inaccuracies</div>
          <div className="mt-1 font-mono text-xl font-bold text-amber-300 tabular-nums">
            {stats.mistakesPerGame} · {stats.inaccuraciesPerGame}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-7">
          <h2 className="mb-3 text-sm font-semibold text-white">Accuracy Improvement Over Time</h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stats.timeline}>
                <CartesianGrid stroke="#222930" strokeDasharray="3 3" />
                <XAxis dataKey="index" tick={{ fill: '#64748b', fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fill: '#64748b', fontSize: 11 }} width={32} />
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
                  dataKey="accuracy"
                  name="Accuracy %"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#10b981' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-5">
          <h2 className="mb-3 text-sm font-semibold text-white">Errors by Game Phase</h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={phaseWeaknessChart}>
                <CartesianGrid stroke="#222930" strokeDasharray="3 3" />
                <XAxis dataKey="phase" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} width={30} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0e1113',
                    borderColor: '#2c353d',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Bar dataKey="errors" name="Inaccuracies + Mistakes + Blunders" fill="#f97316" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* White vs Black & Time Controls & Weaknesses */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <h2 className="text-sm font-semibold text-white">Color Performance</h2>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
              <div>
                <div className="font-semibold text-white">
                  As White ({stats.whiteStats.games} {stats.whiteStats.games === 1 ? 'game' : 'games'})
                </div>
                <div className="text-slate-400">Win Rate: {stats.whiteStats.winPct}%</div>
              </div>
              <div className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                {stats.whiteStats.avgAccuracy}%
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
              <div>
                <div className="font-semibold text-white">
                  As Black ({stats.blackStats.games} {stats.blackStats.games === 1 ? 'game' : 'games'})
                </div>
                <div className="text-slate-400">Win Rate: {stats.blackStats.winPct}%</div>
              </div>
              <div className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                {stats.blackStats.avgAccuracy}%
              </div>
            </div>
          </div>

          <h3 className="pt-2 text-xs font-semibold text-slate-300">By Time Control</h3>
          <div className="space-y-1.5 text-xs">
            {stats.timeControls.map((tc) => (
              <div key={tc.category} className="flex items-center justify-between rounded border border-[#222930] bg-[#0e1113] px-3 py-2">
                <span className="text-slate-200">{tc.category} ({tc.games})</span>
                <span className="font-mono text-slate-300 tabular-nums">
                  {tc.winRate}% W · {tc.avgAccuracy}% acc
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <h2 className="text-sm font-semibold text-white">Recurring Weaknesses</h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between rounded-lg border border-[#272f36] bg-[#0e1113] px-3 py-2.5">
              <span className="text-slate-300">Positional / Strategic Errors</span>
              <span className="font-mono font-bold text-white tabular-nums">{stats.weaknesses.positionalIssues}</span>
            </div>
            <div className="flex justify-between rounded-lg border border-[#272f36] bg-[#0e1113] px-3 py-2.5">
              <span className="text-slate-300">Endgame Errors</span>
              <span className="font-mono font-bold text-white tabular-nums">{stats.weaknesses.endgameIssues}</span>
            </div>
            {stats.weaknesses.tacticalWeaknesses.map((w) => (
              <div key={w.name} className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                <div className="flex items-center justify-between font-semibold text-amber-300">
                  <span>{w.name}</span>
                  <span className="font-mono tabular-nums">{w.count}x</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">{w.description}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <h2 className="text-sm font-semibold text-white">Opening Highlights</h2>
          {stats.bestOpening && (
            <div className="rounded-lg border border-emerald-500/30 bg-[#0e1113] p-3 text-xs">
              <div className="text-emerald-400">Best Performing Opening</div>
              <div className="mt-1 font-semibold text-white">
                {stats.bestOpening.eco} · {stats.bestOpening.name}
              </div>
              <div className="mt-1 font-mono text-slate-400 tabular-nums">
                {stats.bestOpening.winRate}% score · {stats.bestOpening.avgAccuracy}% avg accuracy ({stats.bestOpening.games} games)
              </div>
            </div>
          )}
          {stats.worstOpening && (
            <div className="rounded-lg border border-rose-500/30 bg-[#0e1113] p-3 text-xs">
              <div className="text-rose-400">Needs Study</div>
              <div className="mt-1 font-semibold text-white">
                {stats.worstOpening.eco} · {stats.worstOpening.name}
              </div>
              <div className="mt-1 font-mono text-slate-400 tabular-nums">
                {stats.worstOpening.winRate}% score · {stats.worstOpening.avgAccuracy}% avg accuracy ({stats.worstOpening.games} games)
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Opening Performance Table */}
      <div className="overflow-x-auto rounded-xl border border-[#272f36] bg-[#15191d]">
        <div className="border-b border-[#272f36] px-4 py-3 text-sm font-semibold text-white">
          Opening Repertoire Breakdown
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#272f36] bg-[#111519] text-slate-400">
            <tr>
              <th className="px-4 py-2.5 font-medium">ECO</th>
              <th className="px-4 py-2.5 font-medium">Opening Name</th>
              <th className="px-4 py-2.5 text-right font-medium">Games</th>
              <th className="px-4 py-2.5 text-right font-medium">W / D / L</th>
              <th className="px-4 py-2.5 text-right font-medium">Score</th>
              <th className="px-4 py-2.5 text-right font-medium">Avg Accuracy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#222930]">
            {stats.openings.map((op) => (
              <tr key={`${op.eco}_${op.name}`} className="hover:bg-[#1a2026]">
                <td className="px-4 py-2.5 font-mono text-emerald-400">{op.eco}</td>
                <td className="px-4 py-2.5 font-medium text-white">{op.name}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{op.games}</td>
                <td className="px-4 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                  {op.wins}/{op.draws}/{op.losses}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-white tabular-nums">{op.winRate}%</td>
                <td className="px-4 py-2.5 text-right font-mono text-emerald-400 tabular-nums">
                  {op.avgAccuracy}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
