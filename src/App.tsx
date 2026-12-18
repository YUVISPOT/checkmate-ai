import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { formatHashRoute, parseHashRoute, type AppRoute } from './chess/hashRouter';
import { computeGameFingerprint, parsePgnGame, SAMPLE_PGNS } from './chess/pgn';
import {
  advancePuzzleDrillSession,
  createPuzzleDrillSession,
  type PuzzleDrillSession,
} from './chess/trainingSessions';
import type {
  AnalysisSettings,
  ChessPuzzle,
  GameRecord,
  TrainingPlan,
  TrainingTask,
} from './chess/types';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { TrainerMode } from './components/PuzzleTrainerView';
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
  const [initialRoute] = useState<AppRoute>(() =>
    parseHashRoute(typeof window !== 'undefined' ? window.location.hash : '')
  );

  const [section, setSection] = useState<NavSection>(initialRoute.section);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [games, setGames] = useState<GameRecord[]>([]);
  const [activeGameId, setActiveGameId] = useState<string | null>(initialRoute.gameId ?? null);
  const [initialPly, setInitialPly] = useState<number | null>(initialRoute.ply ?? null);
  const [puzzlesTab, setPuzzlesTab] = useState<'personal' | 'trainer'>(
    initialRoute.puzzlesTab ?? 'personal'
  );
  const [puzzleTheme, setPuzzleTheme] = useState<string>(initialRoute.puzzleTheme ?? 'all');
  const [puzzleMode, setPuzzleMode] = useState<TrainerMode>(initialRoute.puzzleMode ?? 'rated');
  const [drillSession, setDrillSession] = useState<PuzzleDrillSession | null>(null);

  const [puzzles, setPuzzles] = useState<ChessPuzzle[]>([]);
  const [settings, setSettings] = useState<AnalysisSettings>(DEFAULT_SETTINGS);
  const [trainingPlan, setTrainingPlan] = useState<TrainingPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reviewRequestToken, setReviewRequestToken] = useState(0);

  const trainingPlanRef = useRef<TrainingPlan | null>(null);
  const activeGameIdRef = useRef<string | null>(activeGameId);
  trainingPlanRef.current = trainingPlan;
  activeGameIdRef.current = activeGameId;

  const syncHash = useCallback((route: AppRoute, replace = false) => {
    if (typeof window === 'undefined') return;
    const nextHash = formatHashRoute(route);
    if (window.location.hash === nextHash) return;
    if (replace) {
      window.history.replaceState(null, '', nextHash);
    } else {
      window.location.hash = nextHash;
    }
  }, []);

  // Normalize initial hash cleanly on mount and listen to browser Back/Forward hash changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.location.hash) {
      syncHash(initialRoute, true);
    }

    const onHashChange = () => {
      const parsed = parseHashRoute(window.location.hash);
      setSection(parsed.section);
      setMobileMenuOpen(false);
      if (parsed.gameId) {
        setActiveGameId(parsed.gameId);
      }
      setInitialPly(parsed.ply ?? null);
      if (parsed.puzzlesTab) {
        setPuzzlesTab(parsed.puzzlesTab);
      } else if (parsed.section === 'puzzles') {
        setPuzzlesTab('personal');
      }
      setPuzzleTheme(parsed.puzzleTheme ?? 'all');
      setPuzzleMode(parsed.puzzleMode ?? 'rated');

      if (parsed.section === 'puzzles' && parsed.drillTaskId && trainingPlanRef.current) {
        const task = trainingPlanRef.current.tasks.find((t) => t.id === parsed.drillTaskId);
        if (task) {
          setDrillSession(createPuzzleDrillSession(task, trainingPlanRef.current.primaryWeakness));
        }
      } else if (parsed.section !== 'puzzles' || !parsed.drillTaskId) {
        setDrillSession(null);
      }
    };

    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [initialRoute, syncHash]);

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

      const routeGameId = initialRoute.gameId;
      if (routeGameId && loadedGames.some((g) => g.id === routeGameId)) {
        setActiveGameId(routeGameId);
      } else if (loadedGames.length > 0) {
        setActiveGameId(loadedGames[0].id);
      }

      if (initialRoute.drillTaskId && loadedPlan) {
        const task = loadedPlan.tasks.find((t) => t.id === initialRoute.drillTaskId);
        if (task) {
          setDrillSession(createPuzzleDrillSession(task, loadedPlan.primaryWeakness));
        }
      }

      setLoaded(true);
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [initialRoute.gameId, initialRoute.drillTaskId]);

  const activeGame = games.find((g) => g.id === activeGameId) || games[0] || null;

  const handleNavigate = (next: NavSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    if (next === 'analyze') {
      syncHash({ section: 'analyze', gameId: activeGame?.id, ply: initialPly ?? undefined });
    } else if (next === 'puzzles') {
      syncHash({
        section: 'puzzles',
        puzzlesTab,
        puzzleMode: puzzlesTab === 'trainer' ? puzzleMode : undefined,
        puzzleTheme: puzzlesTab === 'trainer' ? puzzleTheme : undefined,
        drillTaskId: puzzlesTab === 'trainer' ? drillSession?.taskId : undefined,
      });
    } else {
      syncHash({ section: next });
    }
  };

  const handleImportGame = async (game: GameRecord, openImmediately = true) => {
    const fp = computeGameFingerprint(game);
    const existing = games.find((g) => g.id === game.id || computeGameFingerprint(g) === fp);
    if (existing) {
      setActiveGameId(existing.id);
      setInitialPly(null);
      if (openImmediately) {
        setReviewRequestToken((t) => t + 1);
        setSection('analyze');
        syncHash({ section: 'analyze', gameId: existing.id });
      }
      return;
    }
    await saveGame(game);
    setGames((prev) => [game, ...prev.filter((g) => g.id !== game.id)]);
    setActiveGameId(game.id);
    setInitialPly(null);
    if (openImmediately) {
      setReviewRequestToken((t) => t + 1);
      setSection('analyze');
      syncHash({ section: 'analyze', gameId: game.id });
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
      syncHash({ section: 'history' });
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
    setInitialPly(null);
    setReviewRequestToken((t) => t + 1);
    setSection('analyze');
    syncHash({ section: 'analyze', gameId: id });
  };

  const handlePlyChange = useCallback(
    (ply: number) => {
      setInitialPly(ply);
      if (section === 'analyze') {
        syncHash(
          {
            section: 'analyze',
            gameId: activeGameIdRef.current ?? activeGame?.id,
            ply: ply > 0 ? ply : undefined,
          },
          true
        );
      }
    },
    [section, activeGame?.id, syncHash]
  );

  const handlePuzzlesTabChange = (tab: 'personal' | 'trainer') => {
    setPuzzlesTab(tab);
    syncHash({
      section: 'puzzles',
      puzzlesTab: tab,
      puzzleMode: tab === 'trainer' ? puzzleMode : undefined,
      puzzleTheme: tab === 'trainer' ? puzzleTheme : undefined,
      drillTaskId: tab === 'trainer' ? drillSession?.taskId : undefined,
    });
  };

  const handleTrainerRouteChange = (state: { mode: TrainerMode; theme: string }) => {
    setPuzzleMode(state.mode);
    setPuzzleTheme(state.theme);
    syncHash(
      {
        section: 'puzzles',
        puzzlesTab: 'trainer',
        puzzleMode: state.mode,
        puzzleTheme: state.theme,
        drillTaskId: drillSession?.taskId,
      },
      true
    );
  };

  const handleLaunchTaskDrill = (task: TrainingTask) => {
    const nextSession = createPuzzleDrillSession(task, trainingPlan?.primaryWeakness);
    setDrillSession(nextSession);
    setPuzzlesTab('trainer');
    setPuzzleMode('rated');
    setPuzzleTheme(nextSession.theme);
    setSection('puzzles');
    setMobileMenuOpen(false);
    syncHash({
      section: 'puzzles',
      puzzlesTab: 'trainer',
      puzzleMode: 'rated',
      puzzleTheme: nextSession.theme,
      drillTaskId: task.id,
    });
  };

  const handleSaveTrainingPlan = async (plan: TrainingPlan) => {
    await saveTrainingPlan(plan);
    setTrainingPlan(plan);
  };

  const handleDrillPuzzleSolved = () => {
    setDrillSession((prev) => {
      if (!prev) return prev;
      const { nextSession, nextPlan } = advancePuzzleDrillSession({
        session: prev,
        plan: trainingPlanRef.current,
      });
      if (nextPlan) {
        void handleSaveTrainingPlan(nextPlan);
      }
      return nextSession;
    });
  };

  const handleDismissDrill = () => {
    setDrillSession(null);
    syncHash(
      {
        section: 'puzzles',
        puzzlesTab: 'trainer',
        puzzleMode,
        puzzleTheme,
      },
      true
    );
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

  const handleResetLocalData = async () => {
    setGames([]);
    setPuzzles([]);
    setTrainingPlan(null);
    setDrillSession(null);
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
              className="rounded-md p-2 text-slate-300 hover:bg-[#1c2329] hover:text-white lg:hidden"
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
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap hover:bg-emerald-500"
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
                    className={`flex min-h-[40px] items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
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

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-3 sm:p-4 lg:p-6">
          {!loaded ? (
            <div className="py-16 text-center text-sm text-slate-400">Loading workspace...</div>
          ) : (
            <ErrorBoundary
              title="Workspace View Error"
              description="This section encountered an unexpected rendering issue. Retry below or switch tabs."
              resetKey={`${section}_${activeGame?.id ?? ''}_${puzzlesTab}`}
            >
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
                <ErrorBoundary
                  title="Play Coach Error"
                  description="An error occurred in the live engine session."
                  resetKey={`play_${games.length}`}
                >
                  <PlayCoachPage
                    games={games}
                    settings={settings}
                    onGameCreated={(game) => handleImportGame(game, false)}
                    onGameUpdated={handleGameUpdated}
                    onOpenInAnalyze={handleOpenGame}
                    onGoToPuzzles={() => handleNavigate('puzzles')}
                  />
                </ErrorBoundary>
              )}
              {section === 'analyze' && (
                <ErrorBoundary
                  title="Game Analysis View Error"
                  description="Something interrupted the analysis workspace. Click Retry View to reload this game cleanly."
                  resetKey={`analyze_${activeGame?.id ?? 'none'}`}
                >
                  <AnalyzeGamePage
                    game={activeGame}
                    games={games}
                    settings={settings}
                    initialPly={initialPly}
                    reviewRequestToken={reviewRequestToken}
                    onPlyChange={handlePlyChange}
                    onGameUpdated={handleGameUpdated}
                    onSelectGame={handleOpenGame}
                    onLoadSampleGame={handleLoadQuickSample}
                    onChangePieceStyle={(pieceStyle) => void handleSaveSettings({ ...settings, pieceStyle })}
                    onChangeBoardTheme={(boardTheme) => void handleSaveSettings({ ...settings, boardTheme })}
                    onGoToImport={() => handleNavigate('import')}
                  />
                </ErrorBoundary>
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
                <ErrorBoundary
                  title="Puzzle Workspace Error"
                  description="Could not render the puzzle view. Click Retry View to continue training."
                  resetKey={`puzzles_${puzzlesTab}_${puzzleTheme}_${puzzleMode}`}
                >
                  <PuzzlesPage
                    puzzles={puzzles}
                    settings={settings}
                    activeTab={puzzlesTab}
                    trainerTheme={puzzleTheme}
                    trainerMode={puzzleMode}
                    drillSession={drillSession}
                    onTabChange={handlePuzzlesTabChange}
                    onTrainerRouteChange={handleTrainerRouteChange}
                    onDrillPuzzleSolved={handleDrillPuzzleSolved}
                    onDismissDrill={handleDismissDrill}
                    onBackToCoach={() => handleNavigate('coach')}
                    onUpdatePuzzle={handleUpdatePuzzle}
                    onAddStarterPuzzles={handleAddStarterPuzzles}
                    onGoToAnalyze={() => handleNavigate('analyze')}
                  />
                </ErrorBoundary>
              )}
              {section === 'coach' && (
                <AiCoachPage
                  games={games}
                  puzzles={puzzles}
                  trainingPlan={trainingPlan}
                  onSaveTrainingPlan={handleSaveTrainingPlan}
                  onLaunchTaskDrill={handleLaunchTaskDrill}
                  onNavigateToPuzzles={() => handleNavigate('puzzles')}
                  onNavigateToImport={() => handleNavigate('import')}
                />
              )}
              {section === 'statistics' && (
                <ErrorBoundary
                  title="Statistics Chart Error"
                  description="Unable to render analytics charts right now."
                  resetKey={`stats_${games.length}`}
                >
                  <StatisticsPage games={games} onGoToImport={() => handleNavigate('import')} />
                </ErrorBoundary>
              )}
              {section === 'settings' && (
                <SettingsPage
                  settings={settings}
                  onSaveSettings={handleSaveSettings}
                  onResetLocalData={handleResetLocalData}
                />
              )}
            </ErrorBoundary>
          )}
        </main>
      </div>
    </div>
  );
}

