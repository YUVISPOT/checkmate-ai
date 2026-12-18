import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Brain,
  Cpu,
  GraduationCap,
  History,
  LayoutDashboard,
  Menu,
  Puzzle,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import { computeGameFingerprint, parsePgnGame, SAMPLE_PGNS } from './chess/pgn';
import type { AnalysisSettings, ChessPuzzle, GameRecord, TrainingPlan } from './chess/types';
import { stockfishService } from './engine/stockfishService';
import { AiCoachPage } from './pages/AiCoachPage';
import { AnalyzeGamePage } from './pages/AnalyzeGamePage';
import { DashboardPage, type NavSection } from './pages/DashboardPage';
import { GameHistoryPage } from './pages/GameHistoryPage';
import { ImportGamesPage } from './pages/ImportGamesPage';
import { PlayCoachPage } from './pages/PlayCoachPage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatisticsPage } from './pages/StatisticsPage';
import {
  DEFAULT_SETTINGS,
  deleteGame,
  getAllGames,
  getAllPuzzles,
  getSettings,
  getTrainingPlan,
  saveGame,
  saveGamesBatch,
  savePuzzles,
  saveSettings,
  saveTrainingPlan,
  updatePuzzle,
} from './storage/db';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'play', label: 'Play Coach', icon: GraduationCap },
  { id: 'analyze', label: 'Analyze Game', icon: Cpu },
  { id: 'import', label: 'Import Games', icon: Upload },
  { id: 'history', label: 'Game History', icon: History },
  { id: 'puzzles', label: 'Puzzles', icon: Puzzle },
  { id: 'coach', label: 'AI Coach', icon: Brain },
  { id: 'statistics', label: 'Statistics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [games, setGames] = useState<GameRecord[]>([]);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [puzzles, setPuzzles] = useState<ChessPuzzle[]>([]);
  const [settings, setSettings] = useState<AnalysisSettings>(DEFAULT_SETTINGS);
  const [trainingPlan, setTrainingPlan] = useState<TrainingPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reviewRequestToken, setReviewRequestToken] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      const [loadedGames, loadedPuzzles, loadedSettings, loadedPlan] = await Promise.all([
        getAllGames(),
        getAllPuzzles(),
        getSettings(),
        getTrainingPlan(),
      ]);
      if (!active) return;
      setGames(loadedGames);
      setPuzzles(loadedPuzzles);
      setSettings(loadedSettings);
      stockfishService.configure({
        threads: loadedSettings.threads,
        hashMb: loadedSettings.hashSizeMb ?? 32,
      });
      void stockfishService.warmup();
      setTrainingPlan(loadedPlan);
      if (loadedGames.length > 0) {
        setActiveGameId(loadedGames[0].id);
      }
      setLoaded(true);
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, []);

  const activeGame = games.find((g) => g.id === activeGameId) || games[0] || null;

  const handleNavigate = (next: NavSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  const handleImportGame = async (game: GameRecord, openImmediately = true) => {
    const fp = computeGameFingerprint(game);
    const existing = games.find((g) => g.id === game.id || computeGameFingerprint(g) === fp);
    if (existing) {
      setActiveGameId(existing.id);
      if (openImmediately) {
        setReviewRequestToken((t) => t + 1);
        setSection('analyze');
      }
      return;
    }
    await saveGame(game);
    setGames((prev) => [game, ...prev.filter((g) => g.id !== game.id)]);
    setActiveGameId(game.id);
    if (openImmediately) {
      setReviewRequestToken((t) => t + 1);
      setSection('analyze');
    }
  };

  const handleImportBatch = async (
    batch: GameRecord[],
    options?: { stayOnPage?: boolean }
  ): Promise<{ added: number; skipped: number }> => {
    const seenFingerprints = new Set(games.map((g) => computeGameFingerprint(g)));
    const seenIds = new Set(games.map((g) => g.id));
    const unique: GameRecord[] = [];
    let skipped = 0;

    for (const g of batch) {
      const fp = computeGameFingerprint(g);
      if (seenIds.has(g.id) || seenFingerprints.has(fp)) {
        skipped++;
        continue;
      }
      seenIds.add(g.id);
      seenFingerprints.add(fp);
      unique.push(g);
    }

    if (unique.length > 0) {
      await saveGamesBatch(unique);
      setGames((prev) => [...unique, ...prev]);
      setActiveGameId(unique[0].id);
    }

    if (!options?.stayOnPage && unique.length > 0) {
      setSection('history');
    }
    return { added: unique.length, skipped };
  };

  const handleGameUpdated = async (updatedGame: GameRecord, extractedPuzzles: ChessPuzzle[]) => {
    await saveGame(updatedGame);
    setGames((prev) => prev.map((g) => (g.id === updatedGame.id ? updatedGame : g)));
    if (extractedPuzzles.length > 0) {
      await savePuzzles(extractedPuzzles);
      setPuzzles((prev) => {
        const map = new Map(prev.map((p) => [p.id, p]));
        for (const np of extractedPuzzles) {
          if (!map.has(np.id)) map.set(np.id, np);
        }
        return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
      });
    }
  };

  const handleDeleteGame = async (id: string) => {
    await deleteGame(id);
    setGames((prev) => prev.filter((g) => g.id !== id));
    if (activeGameId === id) {
      setActiveGameId(null);
    }
  };

  const handleOpenGame = (id: string) => {
    setActiveGameId(id);
    setReviewRequestToken((t) => t + 1);
    setSection('analyze');
  };

  const handleUpdatePuzzle = async (puzzle: ChessPuzzle) => {
    await updatePuzzle(puzzle);
    setPuzzles((prev) => prev.map((p) => (p.id === puzzle.id ? puzzle : p)));
  };

  const handleAddStarterPuzzles = async (starter: ChessPuzzle[]) => {
    await savePuzzles(starter);
    setPuzzles((prev) => {
      const existing = new Set(prev.map((p) => p.id));
      return [...prev, ...starter.filter((s) => !existing.has(s.id))];
    });
  };

  const handleSaveSettings = async (next: AnalysisSettings) => {
    await saveSettings(next);
    setSettings(next);
  };

  const handleSaveTrainingPlan = async (plan: TrainingPlan) => {
    await saveTrainingPlan(plan);
    setTrainingPlan(plan);
  };

  const handleResetLocalData = async () => {
    setGames([]);
    setPuzzles([]);
    setTrainingPlan(null);
    setActiveGameId(null);
    setSettings(DEFAULT_SETTINGS);
  };

  const handleLoadQuickSample = async (sampleIndex = 0) => {
    const sample = SAMPLE_PGNS[sampleIndex] || SAMPLE_PGNS[0];
    const parsed = parsePgnGame(sample.pgn, { source: 'sample', perspective: 'w' });
    if (parsed.ok) {
      await handleImportGame(parsed.game, true);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#0e1113] text-[#e6edf3]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#272f36] bg-[#121619] lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-[#272f36] px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 font-display text-base font-bold text-white">
            ♔
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
            Checkmate AI
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-emerald-600/15 text-emerald-400'
                    : 'text-slate-400 hover:bg-[#191f24] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#272f36] p-4 text-xs text-slate-400">
          <div className="font-medium text-slate-200">Stockfish 19 WASM</div>
          <div className="mt-0.5">100% Free Local Engine</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (Mobile menu + clean contextual action) */}
        <header className="flex h-14 items-center justify-between gap-4 border-b border-[#272f36] bg-[#121619] px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-md p-1.5 text-slate-300 hover:bg-[#1c2329] hover:text-white lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <span className="font-display text-base font-bold text-white lg:hidden">
              Checkmate AI
            </span>
            <span className="hidden text-xs font-medium text-slate-400 lg:inline">
              {NAV_ITEMS.find((i) => i.id === section)?.label}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => handleNavigate('import')}
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-emerald-500"
            >
              Import Game
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <nav
            className="border-b border-[#272f36] bg-[#121619] p-3 lg:hidden"
            aria-label="Mobile navigation"
          >
            <div className="grid grid-cols-2 gap-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
                      active
                        ? 'bg-emerald-600/20 text-emerald-400'
                        : 'text-slate-300 hover:bg-[#1a2026]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
          {!loaded ? (
            <div className="py-16 text-center text-sm text-slate-400">Loading workspace...</div>
          ) : (
            <>
              {section === 'dashboard' && (
                <DashboardPage
                  games={games}
                  puzzles={puzzles}
                  trainingPlan={trainingPlan}
                  onNavigate={handleNavigate}
                  onOpenGame={handleOpenGame}
                  onLoadQuickSample={() => handleLoadQuickSample(0)}
                />
              )}
              {section === 'play' && (
                <PlayCoachPage
                  games={games}
                  settings={settings}
                  onGameCreated={(game) => handleImportGame(game, false)}
                  onGameUpdated={handleGameUpdated}
                  onOpenInAnalyze={handleOpenGame}
                  onGoToPuzzles={() => handleNavigate('puzzles')}
                />
              )}
              {section === 'analyze' && (
                <AnalyzeGamePage
                  game={activeGame}
                  games={games}
                  settings={settings}
                  reviewRequestToken={reviewRequestToken}
                  onGameUpdated={handleGameUpdated}
                  onSelectGame={handleOpenGame}
                  onLoadSampleGame={handleLoadQuickSample}
                  onChangePieceStyle={(pieceStyle) => void handleSaveSettings({ ...settings, pieceStyle })}
                  onChangeBoardTheme={(boardTheme) => void handleSaveSettings({ ...settings, boardTheme })}
                  onGoToImport={() => handleNavigate('import')}
                />
              )}
              {section === 'import' && (
                <ImportGamesPage
                  settings={settings}
                  existingGames={games}
                  onImportGame={handleImportGame}
                  onImportBatch={handleImportBatch}
                />
              )}
              {section === 'history' && (
                <GameHistoryPage
                  games={games}
                  onOpenGame={handleOpenGame}
                  onDeleteGame={handleDeleteGame}
                  onGoToImport={() => handleNavigate('import')}
                />
              )}
              {section === 'puzzles' && (
                <PuzzlesPage
                  puzzles={puzzles}
                  settings={settings}
                  onUpdatePuzzle={handleUpdatePuzzle}
                  onAddStarterPuzzles={handleAddStarterPuzzles}
                  onGoToAnalyze={() => handleNavigate('analyze')}
                />
              )}
              {section === 'coach' && (
                <AiCoachPage
                  games={games}
                  puzzles={puzzles}
                  trainingPlan={trainingPlan}
                  onSaveTrainingPlan={handleSaveTrainingPlan}
                  onNavigateToPuzzles={() => handleNavigate('puzzles')}
                  onNavigateToImport={() => handleNavigate('import')}
                />
              )}
              {section === 'statistics' && (
                <StatisticsPage games={games} onGoToImport={() => handleNavigate('import')} />
              )}
              {section === 'settings' && (
                <SettingsPage
                  settings={settings}
                  onSaveSettings={handleSaveSettings}
                  onResetLocalData={handleResetLocalData}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
