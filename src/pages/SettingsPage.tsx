import React, { useState } from 'react';
import { Cpu, Download, RefreshCw, Save, Trash2, Volume2 } from 'lucide-react';
import { BOARD_THEME_LIST, WOOD_GRAIN_OVERLAY } from '../chess/boardThemes';
import type { AnalysisSettings, BoardThemeId, PieceStyleId } from '../chess/types';
import { ChessPieceSvg, PIECE_STYLE_META } from '../components/ChessPieceSvg';
import { detectEngineCapabilities, stockfishService } from '../engine/stockfishService';
import { clearAllLocalData, exportAllLocalData } from '../storage/db';
import { playChessSound } from '../utils/sound';

interface SettingsPageProps {
  settings: AnalysisSettings;
  onSaveSettings: (next: AnalysisSettings) => Promise<void>;
  onResetLocalData: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onSaveSettings,
  onResetLocalData,
}) => {
  const [draft, setDraft] = useState<AnalysisSettings>(settings);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [restartingEngine, setRestartingEngine] = useState(false);

  const caps = detectEngineCapabilities();
  const canMultithread = caps.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  const maxThreads = canMultithread ? Math.max(1, Math.min(8, caps.hardwareConcurrency)) : 1;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized: AnalysisSettings = {
      ...draft,
      threads: Math.max(1, Math.min(maxThreads, draft.threads || 1)),
      hashSizeMb: draft.hashSizeMb ?? 32,
      adaptiveDepth: draft.adaptiveDepth ?? true,
    };
    setDraft(normalized);
    stockfishService.configure({
      threads: normalized.threads,
      hashMb: normalized.hashSizeMb,
    });
    await onSaveSettings(normalized);
    setSavedMsg('Settings saved locally to IndexedDB and applied to Stockfish.');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const handleRestartEngine = async () => {
    setRestartingEngine(true);
    try {
      stockfishService.configure({
        threads: Math.max(1, Math.min(maxThreads, draft.threads || 1)),
        hashMb: draft.hashSizeMb ?? 32,
      });
      await stockfishService.restartWorker();
      setSavedMsg('Stockfish 19 worker restarted cleanly.');
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : 'Failed to restart Stockfish worker.');
    } finally {
      setRestartingEngine(false);
    }
  };

  const handleExportBackup = async () => {
    const json = await exportAllLocalData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `checkmate-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearData = async () => {
    await clearAllLocalData();
    await onResetLocalData();
    setConfirmClear(false);
    setSavedMsg('All local games, puzzles, and engine cache cleared.');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Engine &amp; Board Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure Stockfish 19 WASM depth, hardware threads, hash table size, move classification thresholds, and board preferences.
        </p>
      </div>

      {/* Hardware Capabilities Card */}
      <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-white">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-emerald-400" />
            <span>Browser Engine Environment</span>
          </div>
          <button
            type="button"
            onClick={handleRestartEngine}
            disabled={restartingEngine}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${restartingEngine ? 'animate-spin' : ''}`} />
            {restartingEngine ? 'Restarting...' : 'Restart Engine'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
            <div className="text-slate-400">Selected Engine</div>
            <div className="mt-1 font-mono font-semibold text-emerald-400">{caps.selectedFlavor}</div>
          </div>
          <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
            <div className="text-slate-400">WASM SIMD</div>
            <div className="mt-1 font-mono font-semibold text-white">{caps.simdSupported ? 'Supported' : 'Standard'}</div>
          </div>
          <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
            <div className="text-slate-400">CPU Cores Detected</div>
            <div className="mt-1 font-mono font-semibold text-white tabular-nums">{caps.hardwareConcurrency}</div>
          </div>
          <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
            <div className="text-slate-400">Threading Mode</div>
            <div className="mt-1 font-mono font-semibold text-white">
              {canMultithread ? `Multi-thread (up to ${maxThreads})` : 'Single-thread safe'}
            </div>
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="set-depth" className="mb-1.5 block text-xs font-medium text-slate-300">
              Default Analysis Depth
            </label>
            <select
              id="set-depth"
              value={draft.defaultDepth}
              onChange={(e) => setDraft({ ...draft, defaultDepth: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
            >
              <option value={12}>Depth 12 (Ultra Fast)</option>
              <option value={14}>Depth 14 (Fast Recommended Default)</option>
              <option value={16}>Depth 16 (Balanced)</option>
              <option value={18}>Depth 18 (Deep)</option>
              <option value={22}>Depth 22 (Deep+)</option>
              <option value={25}>Depth 25 (Master)</option>
              <option value={28}>Depth 28 (Maximum)</option>
            </select>
          </div>

          <div>
            <label htmlFor="set-multipv" className="mb-1.5 block text-xs font-medium text-slate-300">
              Multi-PV Variations (1–4)
            </label>
            <select
              id="set-multipv"
              value={draft.multiPV}
              onChange={(e) => setDraft({ ...draft, multiPV: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
            >
              <option value={1}>1 Line (Fastest)</option>
              <option value={2}>2 Lines</option>
              <option value={3}>3 Lines (Recommended)</option>
              <option value={4}>4 Lines</option>
            </select>
          </div>

          <div>
            <label htmlFor="set-threads" className="mb-1.5 block text-xs font-medium text-slate-300">
              Stockfish Worker Threads {!canMultithread && '(Locked to 1 in non-isolated iframe)'}
            </label>
            <select
              id="set-threads"
              value={canMultithread ? Math.min(maxThreads, draft.threads || 1) : 1}
              disabled={!canMultithread}
              onChange={(e) => setDraft({ ...draft, threads: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white disabled:opacity-60"
            >
              {Array.from({ length: maxThreads }, (_, idx) => idx + 1).map((t) => (
                <option key={t} value={t}>
                  {t} {t === 1 ? 'Thread' : 'Threads'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="set-hash" className="mb-1.5 block text-xs font-medium text-slate-300">
              Transposition Hash Size
            </label>
            <select
              id="set-hash"
              value={draft.hashSizeMb ?? 32}
              onChange={(e) => setDraft({ ...draft, hashSizeMb: Number(e.target.value) })}
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-sm text-white"
            >
              <option value={16}>16 MB (Low RAM)</option>
              <option value={32}>32 MB (Recommended)</option>
              <option value={64}>64 MB (Deep Analysis)</option>
              <option value={128}>128 MB (High RAM)</option>
            </select>
          </div>

          <div className="space-y-2 pt-1 text-xs text-slate-200 sm:col-span-2">
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.adaptiveDepth ?? true}
                  onChange={(e) => setDraft({ ...draft, adaptiveDepth: e.target.checked })}
                  className="accent-emerald-500"
                />
                Adaptive Depth (prevents UI stalls on single-threaded devices)
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.showCoordinates}
                  onChange={(e) => setDraft({ ...draft, showCoordinates: e.target.checked })}
                  className="accent-emerald-500"
                />
                Show Board Coordinates (a–h, 1–8)
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.showBestMoveArrow}
                  onChange={(e) => setDraft({ ...draft, showBestMoveArrow: e.target.checked })}
                  className="accent-emerald-500"
                />
                Show Engine Best-Move Arrows
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.soundEnabled}
                  onChange={(e) => setDraft({ ...draft, soundEnabled: e.target.checked })}
                  className="accent-emerald-500"
                />
                Enable Move &amp; Puzzle Sound Effects
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => playChessSound('move', true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-emerald-500 hover:text-white"
              >
                <Volume2 className="h-3 w-3 text-emerald-400" />
                Test Move Sound
              </button>
              <button
                type="button"
                onClick={() => playChessSound('capture', true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-emerald-500 hover:text-white"
              >
                <Volume2 className="h-3 w-3 text-emerald-400" />
                Test Capture Sound
              </button>
            </div>
          </div>
        </div>

        {/* Chess Board Theme Selector with Checkered Previews */}
        <div className="border-t border-[#272f36] pt-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-200">
              Chessboard Theme (Free &amp; Non-Copyrighted Palettes)
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {BOARD_THEME_LIST.map((themeItem) => {
              const selected = draft.boardTheme === themeItem.id;
              return (
                <button
                  key={themeItem.id}
                  type="button"
                  onClick={() => setDraft({ ...draft, boardTheme: themeItem.id as BoardThemeId })}
                  className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-[#2c353d] bg-[#0e1113] hover:border-slate-500'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{themeItem.label}</span>
                    {selected && <span className="shrink-0 text-[11px] font-semibold text-emerald-400">Active</span>}
                  </div>
                  <div className="grid aspect-[2/1] w-full grid-cols-4 grid-rows-2 overflow-hidden rounded-md border border-black/30">
                    {[0, 1].map((r) =>
                      [0, 1, 2, 3].map((c) => {
                        const isLight = (r + c) % 2 === 0;
                        const isLastMock = (r === 0 && c === 1) || (r === 1 && c === 2);
                        const bg = isLastMock
                          ? isLight
                            ? themeItem.lastLight
                            : themeItem.lastDark
                          : isLight
                            ? themeItem.light
                            : themeItem.dark;
                        return (
                          <div
                            key={`${r}_${c}`}
                            style={{
                              backgroundColor: bg,
                              backgroundImage: themeItem.woodGrain ? WOOD_GRAIN_OVERLAY : undefined,
                            }}
                          />
                        );
                      })
                    )}
                  </div>
                  <p className="text-[11px] leading-snug text-slate-400">{themeItem.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Chess Piece Style Selector with Live Preview */}
        <div className="border-t border-[#272f36] pt-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-200">Chess Piece Style (Free &amp; Open-Source Vector Sets)</h2>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(['neo', 'cburnett', 'merida', 'chessnut', 'classic', 'minimal'] as PieceStyleId[]).map((styleKey) => {
              const meta = PIECE_STYLE_META[styleKey];
              const selected = draft.pieceStyle === styleKey;
              return (
                <button
                  key={styleKey}
                  type="button"
                  onClick={() => setDraft({ ...draft, pieceStyle: styleKey })}
                  className={`flex flex-col items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-[#2c353d] bg-[#0e1113] hover:border-slate-500'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{meta.label}</span>
                    {selected && <span className="shrink-0 text-[11px] font-semibold text-emerald-400">Active</span>}
                  </div>
                  <div className="flex w-full items-center justify-between rounded-lg bg-[#4a7c59]/35 px-2 py-1.5">
                    {(['k', 'q', 'r', 'b', 'n', 'p'] as const).map((pt) => (
                      <div key={`w_${pt}`} className="h-7 w-7">
                        <ChessPieceSvg type={pt} color="w" styleId={styleKey} />
                      </div>
                    ))}
                  </div>
                  <div className="flex w-full items-center justify-between rounded-lg bg-[#e8ece6]/85 px-2 py-1.5">
                    {(['k', 'q', 'r', 'b', 'n', 'p'] as const).map((pt) => (
                      <div key={`b_${pt}`} className="h-7 w-7">
                        <ChessPieceSvg type={pt} color="b" styleId={styleKey} />
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <p className="text-[11px] leading-snug text-slate-400">{meta.description}</p>
                    {meta.license && (
                      <p className="font-mono text-[10px] text-slate-500">{meta.license}</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Classification Thresholds */}
        <div className="border-t border-[#272f36] pt-4">
          <h2 className="mb-3 text-xs font-semibold text-slate-200">
            Move Classification Centipawn Thresholds
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="thr-inac" className="mb-1 block text-xs text-slate-400">
                Inaccuracy (cp loss ≥)
              </label>
              <input
                id="thr-inac"
                type="number"
                min={20}
                max={150}
                value={draft.thresholds.inaccuracyCp}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    thresholds: { ...draft.thresholds, inaccuracyCp: Number(e.target.value) || 50 },
                  })
                }
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="thr-mis" className="mb-1 block text-xs text-slate-400">
                Mistake (cp loss ≥)
              </label>
              <input
                id="thr-mis"
                type="number"
                min={60}
                max={300}
                value={draft.thresholds.mistakeCp}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    thresholds: { ...draft.thresholds, mistakeCp: Number(e.target.value) || 120 },
                  })
                }
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="thr-blun" className="mb-1 block text-xs text-slate-400">
                Blunder (cp loss ≥)
              </label>
              <input
                id="thr-blun"
                type="number"
                min={150}
                max={600}
                value={draft.thresholds.blunderCp}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    thresholds: { ...draft.thresholds, blunderCp: Number(e.target.value) || 250 },
                  })
                }
                className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
          </div>
        </div>

        {/* Saved Usernames */}
        <div className="grid grid-cols-1 gap-4 border-t border-[#272f36] pt-4 sm:grid-cols-2">
          <div>
            <label htmlFor="user-cc" className="mb-1 block text-xs text-slate-400">
              Default Chess.com Username
            </label>
            <input
              id="user-cc"
              type="text"
              value={draft.playerUsernames.chesscom}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  playerUsernames: { ...draft.playerUsernames, chesscom: e.target.value },
                })
              }
              placeholder="Optional"
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label htmlFor="user-li" className="mb-1 block text-xs text-slate-400">
              Default Lichess Username
            </label>
            <input
              id="user-li"
              type="text"
              value={draft.playerUsernames.lichess}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  playerUsernames: { ...draft.playerUsernames, lichess: e.target.value },
                })
              }
              placeholder="Optional"
              className="w-full rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {savedMsg ? (
            <span className="text-xs font-medium text-emerald-400">{savedMsg}</span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Save className="h-3.5 w-3.5" />
            Save Settings
          </button>
        </div>
      </form>

      {/* Local Data Management */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
        <div>
          <div className="text-sm font-semibold text-white">Local Storage &amp; Backup</div>
          <p className="mt-0.5 text-xs text-slate-400">
            All game history, puzzles, and Stockfish evaluation caches live locally in IndexedDB.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-950/20 px-3.5 py-2 text-xs font-medium text-red-300 hover:bg-red-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Local Data
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearData}
                className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500"
              >
                Confirm Delete All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-lg border border-[#2c353d] px-3 py-2 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
