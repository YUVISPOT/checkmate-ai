import React, { useState } from 'react';
import { Download, FileUp, Globe, Loader2, Play, Upload } from 'lucide-react';
import { parsePgnGame, SAMPLE_PGNS, splitMultiPgn } from '../chess/pgn';
import type { AnalysisSettings, GameRecord, PieceColor } from '../chess/types';
import {
  type ChessComArchiveEntry,
  fetchChessComArchives,
  fetchChessComMonthGames,
  fetchLichessGames,
  type ImportedGamePreview,
  previewToGameRecord,
} from '../services/importers';

interface ImportGamesPageProps {
  settings: AnalysisSettings;
  onImportGame: (game: GameRecord, openImmediately?: boolean) => Promise<void>;
  onImportBatch: (games: GameRecord[]) => Promise<void>;
}

export const ImportGamesPage: React.FC<ImportGamesPageProps> = ({
  settings,
  onImportGame,
  onImportBatch,
}) => {
  const [tab, setTab] = useState<'pgn' | 'chesscom' | 'lichess'>('pgn');

  // PGN & Upload state
  const [pgnText, setPgnText] = useState('');
  const [perspective, setPerspective] = useState<PieceColor>('w');
  const [pgnError, setPgnError] = useState<string | null>(null);
  const [pgnStatus, setPgnStatus] = useState<string | null>(null);

  // Chess.com state
  const [ccUsername, setCcUsername] = useState(settings.playerUsernames.chesscom || '');
  const [ccArchives, setCcArchives] = useState<ChessComArchiveEntry[]>([]);
  const [ccSelectedArchive, setCcSelectedArchive] = useState<string>('');
  const [ccGames, setCcGames] = useState<ImportedGamePreview[]>([]);
  const [ccLoading, setCcLoading] = useState(false);
  const [ccError, setCcError] = useState<string | null>(null);

  // Lichess state
  const [liUsername, setLiUsername] = useState(settings.playerUsernames.lichess || '');
  const [liPerfType, setLiPerfType] = useState('all');
  const [liRated, setLiRated] = useState<'all' | 'rated' | 'casual'>('all');
  const [liSince, setLiSince] = useState('');
  const [liUntil, setLiUntil] = useState('');
  const [liGames, setLiGames] = useState<ImportedGamePreview[]>([]);
  const [liLoading, setLiLoading] = useState(false);
  const [liError, setLiError] = useState<string | null>(null);

  const handleParseAndImportPgn = async () => {
    setPgnError(null);
    setPgnStatus(null);
    const chunks = splitMultiPgn(pgnText);
    if (chunks.length === 0) {
      setPgnError('Paste PGN notation or upload a .pgn file first.');
      return;
    }

    if (chunks.length === 1) {
      const parsed = parsePgnGame(chunks[0], { source: 'pgn', perspective });
      if (!parsed.ok) {
        setPgnError(parsed.error);
        return;
      }
      await onImportGame(parsed.game, true);
      return;
    }

    const imported: GameRecord[] = [];
    const errors: string[] = [];
    for (const c of chunks.slice(0, 50)) {
      const parsed = parsePgnGame(c, { source: 'upload', perspective });
      if (parsed.ok) imported.push(parsed.game);
      else errors.push(parsed.error);
    }
    if (imported.length === 0) {
      setPgnError(errors[0] || 'No valid games found in PGN input.');
      return;
    }
    await onImportBatch(imported);
    setPgnStatus(`Imported ${imported.length} games${errors.length > 0 ? ` (${errors.length} skipped)` : ''}.`);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPgnError(null);
    setPgnStatus(null);
    const content = await file.text();
    setPgnText(content);
    const chunks = splitMultiPgn(content);
    if (chunks.length === 1) {
      const parsed = parsePgnGame(chunks[0], { source: 'upload', perspective });
      if (!parsed.ok) {
        setPgnError(parsed.error);
      } else {
        setPgnStatus(`Loaded "${parsed.game.headers.white} vs ${parsed.game.headers.black}". Click Import & Review below.`);
      }
    } else if (chunks.length > 1) {
      setPgnStatus(`Detected ${chunks.length} games in ${file.name}. Click Import & Review to save all.`);
    }
  };

  const handleFetchChessComArchives = async (e: React.FormEvent) => {
    e.preventDefault();
    setCcError(null);
    setCcArchives([]);
    setCcGames([]);
    setCcLoading(true);
    try {
      const archives = await fetchChessComArchives(ccUsername);
      setCcArchives(archives);
      if (archives[0]) {
        setCcSelectedArchive(archives[0].url);
        const monthGames = await fetchChessComMonthGames(archives[0].url);
        setCcGames(monthGames);
      }
    } catch (err) {
      setCcError(err instanceof Error ? err.message : 'Failed to load Chess.com archives.');
    } finally {
      setCcLoading(false);
    }
  };

  const handleSelectChessComMonth = async (url: string) => {
    setCcSelectedArchive(url);
    setCcError(null);
    setCcLoading(true);
    try {
      const monthGames = await fetchChessComMonthGames(url);
      setCcGames(monthGames);
    } catch (err) {
      setCcError(err instanceof Error ? err.message : 'Failed to load monthly games.');
    } finally {
      setCcLoading(false);
    }
  };

  const handleFetchLichess = async (e: React.FormEvent) => {
    e.preventDefault();
    setLiError(null);
    setLiGames([]);
    setLiLoading(true);
    try {
      const games = await fetchLichessGames({
        username: liUsername,
        max: 25,
        perfType: liPerfType,
        rated: liRated,
        sinceDate: liSince || undefined,
        untilDate: liUntil || undefined,
      });
      if (games.length === 0) {
        setLiError('No standard chess games matched those filters.');
      }
      setLiGames(games);
    } catch (err) {
      setLiError(err instanceof Error ? err.message : 'Failed to fetch Lichess games.');
    } finally {
      setLiLoading(false);
    }
  };

  const handleImportPreview = async (preview: ImportedGamePreview, username: string) => {
    try {
      const record = previewToGameRecord(preview, username);
      await onImportGame(record, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not import game.';
      if (tab === 'chesscom') setCcError(msg);
      else setLiError(msg);
    }
  };

  const handleImportAllPreviews = async (previews: ImportedGamePreview[], username: string) => {
    const records: GameRecord[] = [];
    for (const p of previews.slice(0, 25)) {
      try {
        records.push(previewToGameRecord(p, username));
      } catch {
        // skip invalid or variant games
      }
    }
    if (records.length > 0) {
      await onImportBatch(records);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Import Games</h1>
        <p className="mt-1 text-sm text-slate-400">
          Import unlimited games from Chess.com, Lichess, `.pgn` files, or direct PGN notation — no login or subscription required.
        </p>
      </div>

      {/* Source Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#272f36] pb-3">
        <button
          type="button"
          onClick={() => setTab('pgn')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            tab === 'pgn'
              ? 'bg-emerald-600 text-white'
              : 'border border-[#272f36] bg-[#15191d] text-slate-300 hover:text-white'
          }`}
        >
          <FileUp className="h-4 w-4" />
          Paste or Upload PGN
        </button>
        <button
          type="button"
          onClick={() => setTab('chesscom')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            tab === 'chesscom'
              ? 'bg-emerald-600 text-white'
              : 'border border-[#272f36] bg-[#15191d] text-slate-300 hover:text-white'
          }`}
        >
          <Globe className="h-4 w-4" />
          Chess.com Public API
        </button>
        <button
          type="button"
          onClick={() => setTab('lichess')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            tab === 'lichess'
              ? 'bg-emerald-600 text-white'
              : 'border border-[#272f36] bg-[#15191d] text-slate-300 hover:text-white'
          }`}
        >
          <Download className="h-4 w-4" />
          Lichess Public API
        </button>
      </div>

      {tab === 'pgn' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="pgn-input" className="text-sm font-semibold text-white">
                PGN Notation or Multi-Game File
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500">
                <Upload className="h-3.5 w-3.5 text-emerald-400" />
                Upload .pgn file
                <input type="file" accept=".pgn,.txt" onChange={handleFileUpload} className="sr-only" />
              </label>
            </div>

            <textarea
              id="pgn-input"
              rows={10}
              value={pgnText}
              onChange={(e) => setPgnText(e.target.value)}
              placeholder={`[Event "Rated Rapid game"]\n[White "Player1"]\n[Black "Player2"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...`}
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] p-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />

            {pgnError && (
              <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
                {pgnError}
              </div>
            )}
            {pgnStatus && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
                {pgnStatus}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span>Your perspective:</span>
                <select
                  value={perspective}
                  onChange={(e) => setPerspective(e.target.value as PieceColor)}
                  aria-label="Player perspective color"
                  className="rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="w">White</option>
                  <option value="b">Black</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleParseAndImportPgn}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
              >
                <Play className="h-3.5 w-3.5" />
                Import &amp; Review Game
              </button>
            </div>
          </div>

          {/* Sample Master Games for quick testing */}
          <div className="space-y-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-4">
            <h2 className="text-sm font-semibold text-white">Sample Practice Games</h2>
            <p className="text-xs text-slate-400">
              Load a classic game immediately to test Stockfish 19 analysis and the AI Coach. (Sample games are clearly tagged and separate from personal API imports.)
            </p>
            <div className="space-y-2.5 pt-1">
              {SAMPLE_PGNS.map((sample) => (
                <div
                  key={sample.label}
                  className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3"
                >
                  <div className="text-xs font-semibold text-white">{sample.label}</div>
                  <p className="mt-1 text-[11px] text-slate-400">{sample.description}</p>
                  <button
                    type="button"
                    onClick={async () => {
                      const parsed = parsePgnGame(sample.pgn, { source: 'sample', perspective: 'w' });
                      if (parsed.ok) await onImportGame(parsed.game, true);
                    }}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                  >
                    Load &amp; Review
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'chesscom' && (
        <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <form onSubmit={handleFetchChessComArchives} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <label htmlFor="cc-username" className="mb-1 block text-xs font-medium text-slate-300">
                Chess.com Username (Public API — no password required)
              </label>
              <input
                id="cc-username"
                type="text"
                value={ccUsername}
                onChange={(e) => setCcUsername(e.target.value)}
                placeholder="e.g. hikaru or your username"
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {ccArchives.length > 0 && (
              <div>
                <label htmlFor="cc-month" className="mb-1 block text-xs font-medium text-slate-300">
                  Archive Month
                </label>
                <select
                  id="cc-month"
                  value={ccSelectedArchive}
                  onChange={(e) => handleSelectChessComMonth(e.target.value)}
                  className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  {ccArchives.map((a) => (
                    <option key={a.url} value={a.url}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={ccLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {ccLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Fetch Archives
            </button>
          </form>

          {ccError && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {ccError}
            </div>
          )}

          {ccGames.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">
                  Showing {ccGames.length} standard games from selected month
                </span>
                <button
                  type="button"
                  onClick={() => handleImportAllPreviews(ccGames, ccUsername)}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  Import Latest 25 to History
                </button>
              </div>

              <div className="max-h-96 divide-y divide-[#222930] overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113]">
                {ccGames.slice(0, 50).map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-white">
                        {g.white} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.black}{' '}
                        {g.blackElo ? `(${g.blackElo})` : ''}
                      </div>
                      <div className="mt-0.5 text-slate-400">
                        {g.result} · {g.timeControl} · {g.date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportPreview(g, ccUsername)}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                    >
                      Import &amp; Review
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'lichess' && (
        <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <form onSubmit={handleFetchLichess} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <label htmlFor="li-username" className="mb-1 block text-xs font-medium text-slate-300">
                Lichess Username (No token required)
              </label>
              <input
                id="li-username"
                type="text"
                value={liUsername}
                onChange={(e) => setLiUsername(e.target.value)}
                placeholder="e.g. DrNykterstein or your handle"
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="li-perf" className="mb-1 block text-xs font-medium text-slate-300">
                Time Control
              </label>
              <select
                id="li-perf"
                value={liPerfType}
                onChange={(e) => setLiPerfType(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
              >
                <option value="all">All Speeds</option>
                <option value="bullet">Bullet</option>
                <option value="blitz">Blitz</option>
                <option value="rapid">Rapid</option>
                <option value="classical">Classical</option>
              </select>
            </div>

            <div>
              <label htmlFor="li-rated" className="mb-1 block text-xs font-medium text-slate-300">
                Type
              </label>
              <select
                id="li-rated"
                value={liRated}
                onChange={(e) => setLiRated(e.target.value as 'all' | 'rated' | 'casual')}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
              >
                <option value="all">Rated &amp; Casual</option>
                <option value="rated">Rated Only</option>
                <option value="casual">Casual Only</option>
              </select>
            </div>

            <div>
              <label htmlFor="li-since" className="mb-1 block text-xs font-medium text-slate-300">
                From Date
              </label>
              <input
                id="li-since"
                type="date"
                value={liSince}
                onChange={(e) => setLiSince(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={liLoading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {liLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Export Games
              </button>
            </div>
          </form>

          {liError && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {liError}
            </div>
          )}

          {liGames.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">Fetched {liGames.length} games</span>
                <button
                  type="button"
                  onClick={() => handleImportAllPreviews(liGames, liUsername)}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  Import All to History
                </button>
              </div>
              <div className="max-h-96 divide-y divide-[#222930] overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113]">
                {liGames.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-white">
                        {g.white} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.black}{' '}
                        {g.blackElo ? `(${g.blackElo})` : ''}
                      </div>
                      <div className="mt-0.5 text-slate-400">
                        {g.result} · {g.timeControl} · {g.rated ? 'Rated' : 'Casual'} · {g.date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportPreview(g, liUsername)}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                    >
                      Import &amp; Review
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
