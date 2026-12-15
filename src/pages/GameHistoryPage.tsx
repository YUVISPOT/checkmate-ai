import React, { useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import type { GameRecord } from '../chess/types';

interface GameHistoryPageProps {
  games: GameRecord[];
  onOpenGame: (id: string) => void;
  onDeleteGame: (id: string) => void;
  onGoToImport: () => void;
}

export const GameHistoryPage: React.FC<GameHistoryPageProps> = ({
  games,
  onOpenGame,
  onDeleteGame,
  onGoToImport,
}) => {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'analyzed' | 'coach' | 'chesscom' | 'lichess' | 'pgn'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter((g) => {
      if (sourceFilter === 'analyzed' && !g.analysis) return false;
      if (sourceFilter === 'coach' && g.source !== 'coach') return false;
      if (sourceFilter === 'chesscom' && g.source !== 'chesscom') return false;
      if (sourceFilter === 'lichess' && g.source !== 'lichess') return false;
      if (sourceFilter === 'pgn' && g.source !== 'pgn' && g.source !== 'upload' && g.source !== 'sample') {
        return false;
      }
      if (!q) return true;
      const hay = `${g.headers.white} ${g.headers.black} ${g.analysis?.opening.name || ''} ${g.headers.opening || ''} ${g.headers.event}`.toLowerCase();
      return hay.includes(q);
    });
  }, [games, query, sourceFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Game History</h1>
          <p className="mt-1 text-sm text-slate-400">
            Stored locally in your browser IndexedDB ({games.length} total games).
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToImport}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
        >
          Import More Games
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272f36] bg-[#15191d] p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search player, opening, or event..."
            aria-label="Search game history"
            className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] py-2 pr-3 pl-9 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border border-[#272f36] bg-[#0e1113] p-1 text-xs">
          {(
            [
              ['all', 'All'],
              ['analyzed', 'Analyzed'],
              ['coach', 'Coach Matches'],
              ['chesscom', 'Chess.com'],
              ['lichess', 'Lichess'],
              ['pgn', 'PGN / Sample'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceFilter(id)}
              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                sourceFilter === id ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-12 text-center">
          <p className="text-sm text-slate-300">No matching games found.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#272f36] bg-[#15191d]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#272f36] bg-[#111519] text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Players</th>
                <th className="px-4 py-3 font-medium">Opening</th>
                <th className="px-4 py-3 font-medium">Result</th>
                <th className="px-4 py-3 font-medium">Accuracy</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222930]">
              {filtered.map((g) => {
                const acc = g.analysis
                  ? g.playerPerspective === 'w'
                    ? g.analysis.whiteAccuracy
                    : g.analysis.blackAccuracy
                  : null;
                return (
                  <tr key={g.id} className="hover:bg-[#1a2026]">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">
                        {g.headers.white} vs {g.headers.black}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {g.moves.length} half-moves · {g.headers.timeCategory || 'unknown'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {g.analysis ? `${g.analysis.opening.eco} · ${g.analysis.opening.name}` : g.headers.opening || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-white">{g.headers.result}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {acc !== null ? (
                        <span className="text-emerald-400">{acc}%</span>
                      ) : (
                        <span className="text-slate-500">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-400">{g.source}</td>
                    <td className="px-4 py-3 font-mono text-slate-400 tabular-nums">{g.headers.date}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenGame(g.id)}
                          className="rounded-md bg-emerald-600/90 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                        >
                          {g.analysis ? 'Review' : 'Analyze'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${g.headers.white} vs ${g.headers.black}`}
                          onClick={() => onDeleteGame(g.id)}
                          className="rounded-md border border-[#2c353d] p-1.5 text-slate-400 hover:border-red-500/50 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
