import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileUp,
  Globe,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { computeGameFingerprint, parsePgnGame, SAMPLE_PGNS, splitMultiPgn } from '../chess/pgn';
import type { AnalysisSettings, GameRecord, PieceColor } from '../chess/types';
import {
  type ChessComArchiveEntry,
  fetchChessComArchives,
  fetchChessComMonthGames,
  fetchChessComPaginatedHistory,
  fetchLichessGames,
  fetchLichessPaginatedHistory,
  type ImportedGamePreview,
  type ImportProgressUpdate,
  previewToGameRecord,
} from '../services/importers';
import {
  clearImportCheckpoint,
  getImportCheckpoint,
  type ImportCheckpoint,
  saveImportCheckpoint,
} from '../storage/db';

interface ImportGamesPageProps {
  settings: AnalysisSettings;
  existingGames?: GameRecord[];
  onImportGame: (game: GameRecord, openImmediately?: boolean) => Promise<void>;
  onImportBatch: (
    games: GameRecord[],
    options?: { stayOnPage?: boolean }
  ) => Promise<{ added: number; skipped: number } | void>;
}

export const ImportGamesPage: React.FC<ImportGamesPageProps> = ({
  settings,
  existingGames = [],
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
  const [ccPerfType, setCcPerfType] = useState('all');
  const [ccRated, setCcRated] = useState<'all' | 'rated' | 'casual'>('all');
  const [ccSince, setCcSince] = useState('');
  const [ccUntil, setCcUntil] = useState('');
  const [ccGames, setCcGames] = useState<ImportedGamePreview[]>([]);
  const [ccLoading, setCcLoading] = useState(false);
  const [ccError, setCcError] = useState<string | null>(null);
  const [ccStatus, setCcStatus] = useState<string | null>(null);
  const [ccProgress, setCcProgress] = useState<ImportProgressUpdate | null>(null);
  const [ccCheckpoint, setCcCheckpoint] = useState<ImportCheckpoint | null>(null);
  const ccAbortRef = useRef<AbortController | null>(null);

  // Lichess state
  const [liUsername, setLiUsername] = useState(settings.playerUsernames.lichess || '');
  const [liPerfType, setLiPerfType] = useState('all');
  const [liRated, setLiRated] = useState<'all' | 'rated' | 'casual'>('all');
  const [liSince, setLiSince] = useState('');
  const [liUntil, setLiUntil] = useState('');
  const [liLimit, setLiLimit] = useState<number>(100); // 0 = Unlimited
  const [liGames, setLiGames] = useState<ImportedGamePreview[]>([]);
  const [liLoading, setLiLoading] = useState(false);
  const [liError, setLiError] = useState<string | null>(null);
  const [liStatus, setLiStatus] = useState<string | null>(null);
  const [liProgress, setLiProgress] = useState<ImportProgressUpdate | null>(null);
  const [liCheckpoint, setLiCheckpoint] = useState<ImportCheckpoint | null>(null);
  const liAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([getImportCheckpoint('chesscom'), getImportCheckpoint('lichess')]).then(
      ([cc, li]) => {
        if (!active) return;
        if (cc) setCcCheckpoint(cc);
        if (li) setLiCheckpoint(li);
      }
    );
    return () => {
      active = false;
      ccAbortRef.current?.abort();
      liAbortRef.current?.abort();
    };
  }, []);

  const existingFingerprints = useMemo(
    () => new Set(existingGames.map((g) => computeGameFingerprint(g))),
    [existingGames]
  );

  const previewFingerprintMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of [...ccGames, ...liGames]) {
      if (p.url) {
        map.set(
          p.id,
          computeGameFingerprint({
            headers: {
              event: '',
              site: '',
              date: p.date,
              white: p.white,
              black: p.black,
              result: p.result as GameRecord['headers']['result'],
              url: p.url,
            },
            moves: [],
          })
        );
      } else {
        try {
          map.set(p.id, computeGameFingerprint(previewToGameRecord(p)));
        } catch {
          // Ignore malformed preview PGN
        }
      }
    }
    return map;
  }, [ccGames, liGames]);

  const isPreviewDuplicate = (p: ImportedGamePreview) => {
    const fp = previewFingerprintMap.get(p.id);
    return fp ? existingFingerprints.has(fp) : false;
  };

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
    for (const c of chunks) {
      const parsed = parsePgnGame(c, { source: 'upload', perspective });
      if (parsed.ok) imported.push(parsed.game);
      else errors.push(parsed.error);
    }
    if (imported.length === 0) {
      setPgnError(errors[0] || 'No valid games found in PGN input.');
      return;
    }
    const res = await onImportBatch(imported);
    const added = res ? res.added : imported.length;
    const dupes = res ? res.skipped : 0;
    setPgnStatus(
      `Imported ${added} games${dupes > 0 ? `, skipped ${dupes} duplicate(s)` : ''}${
        errors.length > 0 ? `, ${errors.length} invalid/unsupported` : ''
      }.`
    );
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
        setPgnStatus(
          `Loaded "${parsed.game.headers.white} vs ${parsed.game.headers.black}". Click Import & Review below.`
        );
      }
    } else if (chunks.length > 1) {
      setPgnStatus(
        `Detected ${chunks.length} games in ${file.name}. Click Import & Review Game to save all.`
      );
    }
  };

  const handleFetchChessComArchives = async (e: React.FormEvent) => {
    e.preventDefault();
    setCcError(null);
    setCcStatus(null);
    setCcArchives([]);
    setCcGames([]);
    setCcLoading(true);
    try {
      const archives = await fetchChessComArchives(ccUsername);
      setCcArchives(archives);
      if (archives[0]) {
        setCcSelectedArchive(archives[0].url);
        const monthGames = await fetchChessComMonthGames(archives[0].url, {
          perfType: ccPerfType,
          rated: ccRated,
          sinceDate: ccSince || undefined,
          untilDate: ccUntil || undefined,
        });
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
    setCcStatus(null);
    setCcLoading(true);
    try {
      const monthGames = await fetchChessComMonthGames(url, {
        perfType: ccPerfType,
        rated: ccRated,
        sinceDate: ccSince || undefined,
        untilDate: ccUntil || undefined,
      });
      setCcGames(monthGames);
    } catch (err) {
      setCcError(err instanceof Error ? err.message : 'Failed to load monthly games.');
    } finally {
      setCcLoading(false);
    }
  };

  const handleImportChessComHistory = async (resumeFromCheckpoint = false) => {
    ccAbortRef.current?.abort();
    const controller = new AbortController();
    ccAbortRef.current = controller;

    setCcError(null);
    setCcStatus(null);
    setCcLoading(true);
    setCcProgress(null);

    const filterObj = {
      perfType: ccPerfType,
      rated: ccRated,
      sinceDate: ccSince || undefined,
      untilDate: ccUntil || undefined,
    };
    const filtersKey = JSON.stringify(filterObj);
    const startIdx =
      resumeFromCheckpoint &&
      ccCheckpoint &&
      ccCheckpoint.username.toLowerCase() === ccUsername.trim().toLowerCase() &&
      typeof ccCheckpoint.nextCursor === 'number'
        ? ccCheckpoint.nextCursor
        : 0;

    let totalAdded = resumeFromCheckpoint && ccCheckpoint ? ccCheckpoint.importedCount : 0;
    let totalSkipped = resumeFromCheckpoint && ccCheckpoint ? ccCheckpoint.skippedCount : 0;
    const collectedPreviews: ImportedGamePreview[] = [];

    try {
      const archives =
        ccArchives.length > 0 ? ccArchives : await fetchChessComArchives(ccUsername, controller.signal);
      if (ccArchives.length === 0) setCcArchives(archives);

      const res = await fetchChessComPaginatedHistory({
        username: ccUsername,
        archives,
        filter: filterObj,
        startArchiveIndex: startIdx,
        signal: controller.signal,
        onProgress: (p) => setCcProgress(p),
        onBatch: async (batch) => {
          collectedPreviews.push(...batch);
          const records: GameRecord[] = [];
          for (const p of batch) {
            try {
              records.push(previewToGameRecord(p, ccUsername));
            } catch {
              totalSkipped++;
            }
          }
          if (records.length > 0) {
            const batchRes = await onImportBatch(records, { stayOnPage: true });
            if (batchRes) {
              totalAdded += batchRes.added;
              totalSkipped += batchRes.skipped;
            } else {
              totalAdded += records.length;
            }
          }
        },
      });

      setCcGames(collectedPreviews.slice(0, 200));
      if (res.exhausted) {
        await clearImportCheckpoint('chesscom');
        setCcCheckpoint(null);
        setCcStatus(
          `Imported ${totalAdded} Chess.com games (${totalSkipped} duplicate/unsupported skipped).`
        );
      } else if (res.nextArchiveIndex !== null) {
        const cp: ImportCheckpoint = {
          source: 'chesscom',
          username: ccUsername.trim(),
          filtersKey,
          nextCursor: res.nextArchiveIndex,
          importedCount: totalAdded,
          skippedCount: totalSkipped,
          updatedAt: Date.now(),
        };
        await saveImportCheckpoint(cp);
        setCcCheckpoint(cp);
        setCcStatus(
          `Paused after importing ${totalAdded} games (${totalSkipped} skipped). Click Resume to continue.`
        );
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setCcError(err instanceof Error ? err.message : 'Failed during Chess.com history import.');
      }
    } finally {
      setCcLoading(false);
    }
  };

  const handleFetchLichess = async (e: React.FormEvent, resumeFromCheckpoint = false) => {
    e.preventDefault();
    liAbortRef.current?.abort();
    const controller = new AbortController();
    liAbortRef.current = controller;

    setLiError(null);
    setLiStatus(null);
    if (!resumeFromCheckpoint) setLiGames([]);
    setLiLoading(true);
    setLiProgress(null);

    const filterOpts = {
      username: liUsername,
      perfType: liPerfType,
      rated: liRated,
      sinceDate: liSince || undefined,
      untilDate: liUntil || undefined,
    };
    const filtersKey = JSON.stringify({ ...filterOpts, limit: liLimit });
    const resumeUntilMs =
      resumeFromCheckpoint &&
      liCheckpoint &&
      liCheckpoint.username.toLowerCase() === liUsername.trim().toLowerCase() &&
      typeof liCheckpoint.nextCursor === 'number'
        ? liCheckpoint.nextCursor
        : null;

    try {
      if (liLimit > 0 && liLimit <= 100 && !resumeFromCheckpoint) {
        const games = await fetchLichessGames(
          { ...filterOpts, max: liLimit },
          controller.signal
        );
        if (games.length === 0) {
          setLiError('No standard chess games matched those filters.');
        }
        setLiGames(games);
      } else {
        let totalAdded = resumeFromCheckpoint && liCheckpoint ? liCheckpoint.importedCount : 0;
        let totalSkipped = resumeFromCheckpoint && liCheckpoint ? liCheckpoint.skippedCount : 0;
        const collectedPreviews: ImportedGamePreview[] = [];

        const res = await fetchLichessPaginatedHistory({
          filter: filterOpts,
          pageSize: 100,
          maxGames: liLimit > 0 ? liLimit : undefined,
          resumeUntilMs,
          signal: controller.signal,
          onProgress: (p) => setLiProgress(p),
          onBatch: async (batch) => {
            collectedPreviews.push(...batch);
            setLiGames(collectedPreviews.slice(0, 200));
            const records: GameRecord[] = [];
            for (const p of batch) {
              try {
                records.push(previewToGameRecord(p, liUsername));
              } catch {
                totalSkipped++;
              }
            }
            if (records.length > 0) {
              const batchRes = await onImportBatch(records, { stayOnPage: true });
              if (batchRes) {
                totalAdded += batchRes.added;
                totalSkipped += batchRes.skipped;
              } else {
                totalAdded += records.length;
              }
            }
          },
        });

        setLiGames(collectedPreviews.slice(0, 200));
        if (controller.signal.aborted && res.nextUntilMs !== null) {
          const cp: ImportCheckpoint = {
            source: 'lichess',
            username: liUsername.trim(),
            filtersKey,
            nextCursor: res.nextUntilMs,
            importedCount: totalAdded,
            skippedCount: totalSkipped,
            updatedAt: Date.now(),
          };
          await saveImportCheckpoint(cp);
          setLiCheckpoint(cp);
          setLiStatus(
            `Paused after importing ${totalAdded} games (${totalSkipped} skipped). Click Resume to continue.`
          );
        } else if (!res.exhausted && res.nextUntilMs !== null) {
          const cp: ImportCheckpoint = {
            source: 'lichess',
            username: liUsername.trim(),
            filtersKey,
            nextCursor: res.nextUntilMs,
            importedCount: totalAdded,
            skippedCount: totalSkipped,
            updatedAt: Date.now(),
          };
          await saveImportCheckpoint(cp);
          setLiCheckpoint(cp);
          setLiStatus(
            `Imported ${totalAdded} Lichess games (${totalSkipped} duplicate/unsupported skipped). Click Resume to load older games.`
          );
        } else {
          await clearImportCheckpoint('lichess');
          setLiCheckpoint(null);
          if (collectedPreviews.length === 0 && totalAdded === 0 && totalSkipped === 0) {
            setLiError('No standard chess games matched those filters.');
          } else {
            setLiStatus(
              `Imported ${totalAdded} Lichess games (${totalSkipped} duplicate/unsupported skipped).`
            );
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setLiError(err instanceof Error ? err.message : 'Failed to fetch Lichess games.');
      }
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
    let invalidCount = 0;
    for (const p of previews) {
      try {
        records.push(previewToGameRecord(p, username));
      } catch {
        invalidCount++;
      }
    }
    if (records.length > 0) {
      const res = await onImportBatch(records);
      const added = res ? res.added : records.length;
      const skipped = (res ? res.skipped : 0) + invalidCount;
      const msg = `Imported ${added} games (${skipped} duplicate/unsupported skipped).`;
      if (tab === 'chesscom') setCcStatus(msg);
      else setLiStatus(msg);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Import Games</h1>
        <p className="mt-1 text-sm text-slate-400">
          Import full game histories from Chess.com, Lichess, `.pgn` files, or FEN setups with duplicate detection and pause/resume — no login required.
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
                PGN Notation, Custom FEN Setup, or Multi-Game File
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

          <div className="space-y-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-4">
            <h2 className="text-sm font-semibold text-white">Sample Practice Games</h2>
            <p className="text-xs text-slate-400">
              Load a classic game immediately to test Stockfish 19 analysis and the AI Coach. (Sample games are tagged separately from personal API imports.)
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
          <form onSubmit={handleFetchChessComArchives} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <label htmlFor="cc-username" className="mb-1 block text-xs font-medium text-slate-300">
                Chess.com Username (Public API)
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

            <div>
              <label htmlFor="cc-perf" className="mb-1 block text-xs font-medium text-slate-300">
                Time Control
              </label>
              <select
                id="cc-perf"
                value={ccPerfType}
                onChange={(e) => setCcPerfType(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
              >
                <option value="all">All Speeds</option>
                <option value="bullet">Bullet</option>
                <option value="blitz">Blitz</option>
                <option value="rapid">Rapid</option>
                <option value="daily">Daily</option>
              </select>
            </div>

            <div>
              <label htmlFor="cc-rated" className="mb-1 block text-xs font-medium text-slate-300">
                Type
              </label>
              <select
                id="cc-rated"
                value={ccRated}
                onChange={(e) => setCcRated(e.target.value as 'all' | 'rated' | 'casual')}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
              >
                <option value="all">Rated &amp; Casual</option>
                <option value="rated">Rated Only</option>
                <option value="casual">Casual Only</option>
              </select>
            </div>

            <div>
              <label htmlFor="cc-since" className="mb-1 block text-xs font-medium text-slate-300">
                From Date
              </label>
              <input
                id="cc-since"
                type="date"
                value={ccSince}
                onChange={(e) => setCcSince(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="cc-until" className="mb-1 block text-xs font-medium text-slate-300">
                Until Date
              </label>
              <input
                id="cc-until"
                type="date"
                value={ccUntil}
                onChange={(e) => setCcUntil(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
              {ccArchives.length > 0 && (
                <select
                  aria-label="Archive Month"
                  value={ccSelectedArchive}
                  onChange={(e) => handleSelectChessComMonth(e.target.value)}
                  className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                >
                  {ccArchives.map((a) => (
                    <option key={a.url} value={a.url}>
                      {a.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="submit"
                disabled={ccLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {ccLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Browse Month
              </button>

              <button
                type="button"
                disabled={ccLoading || !ccUsername.trim()}
                onClick={() => void handleImportChessComHistory(false)}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Import Filtered History
              </button>

              {ccCheckpoint && !ccLoading && (
                <button
                  type="button"
                  onClick={() => void handleImportChessComHistory(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Resume ({ccCheckpoint.importedCount} saved)
                </button>
              )}

              {ccLoading && (
                <button
                  type="button"
                  onClick={() => ccAbortRef.current?.abort()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <Pause className="h-3.5 w-3.5" />
                  Pause / Cancel
                </button>
              )}
            </div>
          </form>

          {ccProgress && (
            <div className="space-y-1.5 rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Importing {ccProgress.currentLabel}...</span>
                <span className="font-mono">
                  {ccProgress.fetchedCount} games · {ccProgress.pagesCompleted}/{ccProgress.totalPages ?? '?'} months
                </span>
              </div>
              {ccProgress.totalPages && (
                <div className="h-1.5 overflow-hidden rounded-full bg-[#1f262d]">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{
                      width: `${Math.round((ccProgress.pagesCompleted / ccProgress.totalPages) * 100)}%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {ccError && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {ccError}
            </div>
          )}
          {ccStatus && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
              {ccStatus}
            </div>
          )}

          {ccGames.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">
                  Showing {ccGames.length} standard games matching filters
                </span>
                <button
                  type="button"
                  onClick={() => handleImportAllPreviews(ccGames, ccUsername)}
                  className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  Import All {ccGames.length} to History
                </button>
              </div>

              <div className="max-h-96 divide-y divide-[#222930] overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113]">
                {ccGames.map((g) => {
                  const isDup = isPreviewDuplicate(g);
                  return (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div>
                        <div className="flex items-center gap-2 font-medium text-white">
                          <span>
                            {g.white} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.black}{' '}
                            {g.blackElo ? `(${g.blackElo})` : ''}
                          </span>
                          {isDup && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#1d242b] px-1.5 py-0.5 text-[10px] text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> In History
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-slate-400">
                          {g.result} · {g.timeControl} · {g.rated ? 'Rated' : 'Casual'} · {g.date}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleImportPreview(g, ccUsername)}
                        className="rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                      >
                        {isDup ? 'Open Review' : 'Import & Review'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'lichess' && (
        <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <form onSubmit={(e) => void handleFetchLichess(e, false)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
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

            <div>
              <label htmlFor="li-until" className="mb-1 block text-xs font-medium text-slate-300">
                Until Date
              </label>
              <input
                id="li-until"
                type="date"
                value={liUntil}
                onChange={(e) => setLiUntil(e.target.value)}
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-6">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <label htmlFor="li-limit">Batch limit:</label>
                <select
                  id="li-limit"
                  value={liLimit}
                  onChange={(e) => setLiLimit(Number(e.target.value))}
                  className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-2.5 py-2 text-xs text-white"
                >
                  <option value={50}>Up to 50</option>
                  <option value={100}>Up to 100</option>
                  <option value={300}>Up to 300</option>
                  <option value={0}>Full History (Paginated)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={liLoading}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {liLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Export Games
              </button>

              {liCheckpoint && !liLoading && (
                <button
                  type="button"
                  onClick={(e) => void handleFetchLichess(e, true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Resume ({liCheckpoint.importedCount} saved)
                </button>
              )}

              {liLoading && (
                <button
                  type="button"
                  onClick={() => liAbortRef.current?.abort()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <Pause className="h-3.5 w-3.5" />
                  Pause / Cancel
                </button>
              )}
            </div>
          </form>

          {liProgress && (
            <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#0e1113] px-3 py-2 text-xs text-slate-300">
              <span>Fetching {liProgress.currentLabel}...</span>
              <span className="font-mono">{liProgress.fetchedCount} games fetched</span>
            </div>
          )}

          {liError && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {liError}
            </div>
          )}
          {liStatus && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
              {liStatus}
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
                  Import All {liGames.length} to History
                </button>
              </div>
              <div className="max-h-96 divide-y divide-[#222930] overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113]">
                {liGames.map((g) => {
                  const isDup = isPreviewDuplicate(g);
                  return (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div>
                        <div className="flex items-center gap-2 font-medium text-white">
                          <span>
                            {g.white} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.black}{' '}
                            {g.blackElo ? `(${g.blackElo})` : ''}
                          </span>
                          {isDup && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#1d242b] px-1.5 py-0.5 text-[10px] text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> In History
                            </span>
                          )}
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
                        {isDup ? 'Open Review' : 'Import & Review'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
