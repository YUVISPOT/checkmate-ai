import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Flame,
  Heart,
  HelpCircle,
  Loader2,
  Play,
  RotateCcw,
  Timer,
  TrendingUp,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  extractThemeCounts,
  formatLichessTheme,
  hydrateLichessPuzzle,
  parseLichessPuzzleCsv,
  selectPuzzleForMode,
  type HydratedLichessPuzzle,
  type LichessPuzzleRaw,
} from '../chess/lichessCsv';
import {
  formatDrillThemeLabel,
  type PuzzleDrillSession,
} from '../chess/trainingSessions';
import { validatePuzzleMove, verifyAlternativePuzzleMove } from '../chess/puzzles';
import { applyTrainerAttempt } from '../chess/trainerStats';
import type { AnalysisSettings } from '../chess/types';
import { stockfishService } from '../engine/stockfishService';
import {
  DEFAULT_TRAINER_PROFILE,
  getPuzzleTrainerProfile,
  savePuzzleTrainerProfile,
  type PuzzleTrainerProfile,
} from '../storage/db';
import { playChessSound } from '../utils/sound';
import { Chessboard, type BoardArrow } from './Chessboard';
import { PuzzleTrainerStats } from './PuzzleTrainerStats';

export type TrainerMode = 'rated' | 'streak' | 'rush';

interface PuzzleTrainerViewProps {
  settings: AnalysisSettings;
  initialMode?: TrainerMode;
  initialThemeFilter?: string;
  drillSession?: PuzzleDrillSession | null;
  onRouteStateChange?: (state: { mode: TrainerMode; theme: string }) => void;
  onDrillPuzzleSolved?: () => void;
  onDismissDrill?: () => void;
  onBackToCoach?: () => void;
}

type TrainerSubView = 'play' | 'stats';

const RUSH_DURATION_SEC = 180;
const RUSH_MAX_STRIKES = 3;

export const PuzzleTrainerView: React.FC<PuzzleTrainerViewProps> = ({
  settings,
  initialMode = 'rated',
  initialThemeFilter = 'all',
  drillSession = null,
  onRouteStateChange,
  onDrillPuzzleSolved,
  onDismissDrill,
  onBackToCoach,
}) => {
  const [subView, setSubView] = useState<TrainerSubView>('play');
  const [mode, setMode] = useState<TrainerMode>(initialMode);
  const [themeFilter, setThemeFilter] = useState<string>(drillSession?.theme || initialThemeFilter || 'all');

  const [rawPuzzles, setRawPuzzles] = useState<LichessPuzzleRaw[]>([]);
  const [datasetLabel, setDatasetLabel] = useState<string>('Lichess Sample (5,000)');
  const [loadingCsv, setLoadingCsv] = useState<boolean>(true);
  const [csvError, setCsvError] = useState<string | null>(null);

  const [profile, setProfile] = useState<PuzzleTrainerProfile>(DEFAULT_TRAINER_PROFILE);
  const [profileLoaded, setProfileLoaded] = useState<boolean>(false);

  // Active puzzle solver state
  const [activePuzzle, setActivePuzzle] = useState<HydratedLichessPuzzle | null>(null);
  const [boardFen, setBoardFen] = useState<string>('');
  const [activeLineUci, setActiveLineUci] = useState<string[]>([]);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [hintLevel, setHintLevel] = useState<number>(0);
  const [feedback, setFeedback] = useState<'idle' | 'correct-step' | 'solved' | 'wrong'>('idle');
  const [lastMoved, setLastMoved] = useState<{ from: string; to: string } | null>(null);
  const [isCheckingMove, setIsCheckingMove] = useState(false);
  const [isOpponentReplying, setIsOpponentReplying] = useState(false);
  const [attemptRecorded, setAttemptRecorded] = useState(false);
  const [lastDelta, setLastDelta] = useState<number | null>(null);
  const [lastSolveMs, setLastSolveMs] = useState<number | null>(null);

  // Streak & Rush run state
  const [streakCount, setStreakCount] = useState<number>(0);
  const [streakOver, setStreakOver] = useState<boolean>(false);

  const [rushState, setRushState] = useState<'idle' | 'running' | 'finished'>('idle');
  const [rushSecondsLeft, setRushSecondsLeft] = useState<number>(RUSH_DURATION_SEC);
  const [rushScore, setRushScore] = useState<number>(0);
  const [rushStrikes, setRushStrikes] = useState<number>(0);
  const [rushLog, setRushLog] = useState<
    Array<{ id: string; rating: number; solved: boolean; themes: string[] }>
  >([]);

  const sessionSeenRef = useRef<Set<string>>(new Set());
  const solveStartRef = useRef<number>(Date.now());
  const oppReplyTimeoutRef = useRef<number | null>(null);
  const autoAdvanceTimeoutRef = useRef<number | null>(null);
  const moveAbortRef = useRef<AbortController | null>(null);
  const moveSessionRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const profileRef = useRef<PuzzleTrainerProfile>(DEFAULT_TRAINER_PROFILE);
  const lastDrillKeyRef = useRef<string | null>(null);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const clearTimersAndAbort = useCallback(() => {
    moveSessionRef.current += 1;
    moveAbortRef.current?.abort();
    moveAbortRef.current = null;
    if (oppReplyTimeoutRef.current !== null) {
      window.clearTimeout(oppReplyTimeoutRef.current);
      oppReplyTimeoutRef.current = null;
    }
    if (autoAdvanceTimeoutRef.current !== null) {
      window.clearTimeout(autoAdvanceTimeoutRef.current);
      autoAdvanceTimeoutRef.current = null;
    }
  }, []);

  // Load persisted IndexedDB profile and default public CSV
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [loadedProfile, res] = await Promise.all([
          getPuzzleTrainerProfile(),
          fetch('/lichess_puzzles_5000.csv'),
        ]);
        if (!active) return;
        setProfile(loadedProfile);
        profileRef.current = loadedProfile;
        for (const id of loadedProfile.solvedPuzzleIds) {
          sessionSeenRef.current.add(id);
        }
        setProfileLoaded(true);

        if (!res.ok) {
          throw new Error(`Failed to fetch puzzle dataset (${res.status})`);
        }
        const text = await res.text();
        if (!active) return;
        const parsed = parseLichessPuzzleCsv(text);
        if (parsed.length === 0) {
          throw new Error('No valid puzzles found in CSV file.');
        }
        setRawPuzzles(parsed);
        setDatasetLabel(`Lichess Sample (${parsed.length.toLocaleString()})`);
        setCsvError(null);
      } catch (err) {
        if (!active) return;
        setCsvError((err as Error).message || 'Could not load Lichess puzzle CSV.');
      } finally {
        if (active) setLoadingCsv(false);
      }
    }
    void init();
    return () => {
      active = false;
      clearTimersAndAbort();
    };
  }, [clearTimersAndAbort]);

  const themeCounts = useMemo(() => extractThemeCounts(rawPuzzles), [rawPuzzles]);

  const loadNextPuzzle = useCallback(
    (
      overrideMode?: TrainerMode,
      overrideTheme?: string,
      overrideProgress?: number,
      poolOverride?: LichessPuzzleRaw[]
    ) => {
      const pool = poolOverride ?? rawPuzzles;
      if (pool.length === 0) return;

      const targetMode = overrideMode ?? mode;
      const targetTheme = overrideTheme ?? themeFilter;
      const progressCount =
        overrideProgress ?? (targetMode === 'streak' ? streakCount : targetMode === 'rush' ? rushScore : 0);

      clearTimersAndAbort();

      for (let attempt = 0; attempt < 15; attempt++) {
        const picked = selectPuzzleForMode({
          puzzles: pool,
          mode: targetMode,
          userRating: profileRef.current.glicko.rating,
          themeFilter: targetTheme,
          seenIds: sessionSeenRef.current,
          progressCount,
        });
        if (!picked) break;
        const hydrated = hydrateLichessPuzzle(picked);
        if (!hydrated) {
          sessionSeenRef.current.add(picked.id);
          continue;
        }
        sessionSeenRef.current.add(picked.id);
        setActivePuzzle(hydrated);
        setBoardFen(hydrated.fen);
        setActiveLineUci(hydrated.solutionUci);
        setStepIndex(0);
        setHintLevel(0);
        setFeedback('idle');
        setLastMoved(hydrated.opponentLastMove || null);
        setIsCheckingMove(false);
        setIsOpponentReplying(false);
        setAttemptRecorded(false);
        setLastDelta(null);
        setLastSolveMs(null);
        solveStartRef.current = Date.now();
        return;
      }
    },
    [rawPuzzles, mode, themeFilter, streakCount, rushScore, clearTimersAndAbort]
  );

  // Sync external route mode/theme changes (e.g., Back/Forward) when no new drill overrides
  useEffect(() => {
    if (drillSession) return;
    if (initialMode !== mode || initialThemeFilter !== themeFilter) {
      const resolvedTheme =
        rawPuzzles.length > 0 &&
        initialThemeFilter !== 'all' &&
        !rawPuzzles.some((p) => p.themes.includes(initialThemeFilter))
          ? 'all'
          : initialThemeFilter;
      setMode(initialMode);
      setThemeFilter(resolvedTheme);
      setSubView('play');
      setStreakCount(0);
      setStreakOver(false);
      if (initialMode === 'rush') {
        setRushState('idle');
      } else if (rawPuzzles.length > 0) {
        loadNextPuzzle(initialMode, resolvedTheme, 0, rawPuzzles);
      }
    }
  }, [initialMode, initialThemeFilter, drillSession, mode, themeFilter, rawPuzzles, loadNextPuzzle]);

  // Activate newly launched AI Coach drill session
  useEffect(() => {
    if (!drillSession || rawPuzzles.length === 0) return;
    const drillKey = `${drillSession.taskId}:${drillSession.startedAt}`;
    if (lastDrillKeyRef.current === drillKey) return;
    lastDrillKeyRef.current = drillKey;

    const hasMatchingTheme = rawPuzzles.some((p) => p.themes.includes(drillSession.theme));
    const resolvedTheme = hasMatchingTheme ? drillSession.theme : 'all';

    setSubView('play');
    setMode('rated');
    setThemeFilter(resolvedTheme);
    setStreakCount(0);
    setStreakOver(false);
    setRushState('idle');
    loadNextPuzzle('rated', resolvedTheme, 0, rawPuzzles);
  }, [drillSession, rawPuzzles, loadNextPuzzle]);

  // Initial puzzle once both profile & CSV load
  useEffect(() => {
    if (profileLoaded && rawPuzzles.length > 0 && !activePuzzle) {
      const desiredTheme = drillSession?.theme || themeFilter;
      const validTheme =
        desiredTheme === 'all' || rawPuzzles.some((p) => p.themes.includes(desiredTheme))
          ? desiredTheme
          : 'all';
      if (validTheme !== themeFilter) {
        setThemeFilter(validTheme);
      }
      loadNextPuzzle(mode, validTheme, 0, rawPuzzles);
    }
  }, [profileLoaded, rawPuzzles, activePuzzle, drillSession, mode, themeFilter, loadNextPuzzle]);

  // 3-minute Rush countdown timer
  useEffect(() => {
    if (mode !== 'rush' || rushState !== 'running') return;
    const id = window.setInterval(() => {
      setRushSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setRushState('finished');
          clearTimersAndAbort();
          playChessSound('success', settings.soundEnabled);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [mode, rushState, clearTimersAndAbort, settings.soundEnabled]);

  const persistAttempt = useCallback(
    (
      puzzle: HydratedLichessPuzzle,
      solved: boolean,
      elapsedMs: number,
      targetMode: TrainerMode,
      streakVal?: number,
      rushVal?: number
    ) => {
      const { nextProfile, ratingDelta } = applyTrainerAttempt({
        profile: profileRef.current,
        puzzleId: puzzle.id,
        puzzleRating: puzzle.lichessRating,
        puzzleRd: puzzle.lichessRd,
        themes: puzzle.lichessThemes,
        solved,
        solveTimeMs: elapsedMs,
        mode: targetMode,
        streakScoreAfter: streakVal,
        rushScoreAfter: rushVal,
      });
      profileRef.current = nextProfile;
      setProfile(nextProfile);
      setLastDelta(targetMode === 'rated' ? ratingDelta : null);
      void savePuzzleTrainerProfile(nextProfile);
    },
    []
  );

  const handleModeChange = (nextMode: TrainerMode) => {
    clearTimersAndAbort();
    setMode(nextMode);
    setSubView('play');
    setStreakCount(0);
    setStreakOver(false);
    setRushSecondsLeft(RUSH_DURATION_SEC);
    setRushScore(0);
    setRushStrikes(0);
    setRushLog([]);

    if (nextMode === 'rush') {
      setRushState('idle');
    } else {
      setRushState('idle');
      loadNextPuzzle(nextMode, themeFilter, 0);
    }
    onRouteStateChange?.({ mode: nextMode, theme: themeFilter });
  };

  const handleThemeFilterChange = (nextTheme: string) => {
    setThemeFilter(nextTheme);
    if (mode !== 'rush' || rushState === 'running') {
      loadNextPuzzle(mode, nextTheme, mode === 'streak' ? streakCount : mode === 'rush' ? rushScore : 0);
    }
    onRouteStateChange?.({ mode, theme: nextTheme });
  };

  const startRushRun = () => {
    clearTimersAndAbort();
    sessionSeenRef.current.clear();
    setRushScore(0);
    setRushStrikes(0);
    setRushLog([]);
    setRushSecondsLeft(RUSH_DURATION_SEC);
    setRushState('running');
    loadNextPuzzle('rush', themeFilter, 0);
  };

  const restartStreakRun = () => {
    clearTimersAndAbort();
    setStreakCount(0);
    setStreakOver(false);
    loadNextPuzzle('streak', themeFilter, 0);
  };

  const handleRetryCurrent = () => {
    if (!activePuzzle) return;
    clearTimersAndAbort();
    setBoardFen(activePuzzle.fen);
    setActiveLineUci(activePuzzle.solutionUci);
    setStepIndex(0);
    setFeedback('idle');
    setIsCheckingMove(false);
    setIsOpponentReplying(false);
    setLastMoved(activePuzzle.opponentLastMove || null);
    solveStartRef.current = Date.now();
  };

  const handleRevealHint = () => {
    if (!activePuzzle || feedback === 'solved' || mode !== 'rated') return;
    const nextHint = Math.min(3, hintLevel + 1);
    setHintLevel(nextHint);
    if (!attemptRecorded) {
      setAttemptRecorded(true);
      const elapsed = Date.now() - solveStartRef.current;
      persistAttempt(activePuzzle, false, elapsed, 'rated');
    }
  };

  const recordFailAndHandleMode = (puzzleSnapshot: HydratedLichessPuzzle) => {
    const elapsed = Date.now() - solveStartRef.current;
    playChessSound('error', settings.soundEnabled);
    setFeedback('wrong');

    if (!attemptRecorded) {
      setAttemptRecorded(true);
      persistAttempt(puzzleSnapshot, false, elapsed, mode);
    }

    if (mode === 'streak') {
      setStreakOver(true);
      return;
    }

    if (mode === 'rush' && rushState === 'running') {
      const nextStrikes = rushStrikes + 1;
      setRushStrikes(nextStrikes);
      setRushLog((prev) => [
        {
          id: puzzleSnapshot.id,
          rating: puzzleSnapshot.lichessRating,
          solved: false,
          themes: puzzleSnapshot.lichessThemes,
        },
        ...prev,
      ]);

      if (nextStrikes >= RUSH_MAX_STRIKES) {
        clearTimersAndAbort();
        setRushState('finished');
        return;
      }

      const session = moveSessionRef.current;
      autoAdvanceTimeoutRef.current = window.setTimeout(() => {
        autoAdvanceTimeoutRef.current = null;
        if (moveSessionRef.current !== session) return;
        loadNextPuzzle('rush', themeFilter, rushScore);
      }, 450);
    }
  };

  const advanceAfterAcceptedMove = (
    puzzle: HydratedLichessPuzzle,
    lineUci: string[],
    nextIdx: number,
    nextFen: string,
    wasCapture: boolean
  ) => {
    if (nextIdx >= lineUci.length) {
      if (wasCapture) {
        playChessSound('capture', settings.soundEnabled);
        setTimeout(() => playChessSound('success', settings.soundEnabled), 100);
      } else {
        playChessSound('success', settings.soundEnabled);
      }
      const elapsed = Date.now() - solveStartRef.current;
      setLastSolveMs(elapsed);
      setStepIndex(lineUci.length);
      setFeedback('solved');

      const nextStreak = mode === 'streak' ? streakCount + 1 : undefined;
      const nextRush = mode === 'rush' ? rushScore + 1 : undefined;

      if (mode === 'streak' && nextStreak !== undefined) {
        setStreakCount(nextStreak);
      }
      if (mode === 'rush' && nextRush !== undefined) {
        setRushScore(nextRush);
        setRushLog((prev) => [
          {
            id: puzzle.id,
            rating: puzzle.lichessRating,
            solved: true,
            themes: puzzle.lichessThemes,
          },
          ...prev,
        ]);
      }

      if (!attemptRecorded) {
        setAttemptRecorded(true);
        persistAttempt(puzzle, true, elapsed, mode, nextStreak, nextRush);
        onDrillPuzzleSolved?.();
      }

      if (mode === 'rush' && rushState === 'running') {
        const session = moveSessionRef.current;
        autoAdvanceTimeoutRef.current = window.setTimeout(() => {
          autoAdvanceTimeoutRef.current = null;
          if (moveSessionRef.current !== session) return;
          loadNextPuzzle('rush', themeFilter, nextRush ?? rushScore);
        }, 320);
      }
      return;
    }

    // Auto-play opponent's forced reply
    playChessSound(wasCapture ? 'capture' : 'move', settings.soundEnabled);
    setFeedback('correct-step');
    const oppUci = lineUci[nextIdx];
    const session = moveSessionRef.current;
    setIsOpponentReplying(true);
    const delay = mode === 'rush' ? 180 : 320;
    oppReplyTimeoutRef.current = window.setTimeout(() => {
      oppReplyTimeoutRef.current = null;
      if (moveSessionRef.current !== session) return;
      setIsOpponentReplying(false);
      try {
        const sim = new Chess(nextFen);
        const oppMove = sim.move({
          from: oppUci.slice(0, 2) as Square,
          to: oppUci.slice(2, 4) as Square,
          promotion: (oppUci[4] as PieceSymbol) || 'q',
        });
        if (oppMove) {
          setBoardFen(sim.fen());
          setLastMoved({ from: oppMove.from, to: oppMove.to });
          setStepIndex(nextIdx + 1);
          playChessSound(
            sim.inCheck() ? 'check' : oppMove.captured ? 'capture' : 'move',
            settings.soundEnabled
          );
        } else {
          setFeedback('solved');
        }
      } catch {
        setFeedback('solved');
      }
    }, delay);
  };

  const handleTrainerMove = ({
    from,
    to,
    promotion,
  }: {
    from: string;
    to: string;
    promotion?: PieceSymbol;
  }) => {
    if (
      !activePuzzle ||
      feedback === 'solved' ||
      isCheckingMove ||
      isOpponentReplying ||
      streakOver ||
      (mode === 'rush' && rushState !== 'running')
    ) {
      return false;
    }

    const currentLine = activeLineUci.length > 0 ? activeLineUci : activePuzzle.solutionUci;
    const expectedUci = currentLine[stepIndex];
    if (!expectedUci) return false;

    const result = validatePuzzleMove(
      boardFen,
      from,
      to,
      promotion || 'q',
      expectedUci
    );
    if (!result.validChessMove || !result.nextFen) return false;

    const wasCapture = (() => {
      try {
        const pre = new Chess(boardFen);
        const targetPiece = pre.get(to as Square);
        return Boolean(targetPiece) || (pre.get(from as Square)?.type === 'p' && from[0] !== to[0]);
      } catch {
        return false;
      }
    })();

    if (result.isSolution) {
      let isImmediateMate = false;
      try {
        isImmediateMate = new Chess(result.nextFen).isCheckmate();
      } catch {
        isImmediateMate = false;
      }
      setBoardFen(result.nextFen);
      setLastMoved({ from, to });
      const nextIdx = isImmediateMate ? currentLine.length : stepIndex + 1;
      advanceAfterAcceptedMove(activePuzzle, currentLine, nextIdx, result.nextFen, wasCapture);
      return true;
    }

    // Alternative move verification with Stockfish (reusing fixed multi-move logic)
    const session = moveSessionRef.current;
    const currentStep = stepIndex;
    const fenSnapshot = boardFen;
    const nextFenSnapshot = result.nextFen;
    const puzzleSnapshot = activePuzzle;

    moveAbortRef.current?.abort();
    const controller = new AbortController();
    moveAbortRef.current = controller;
    setIsCheckingMove(true);

    void verifyAlternativePuzzleMove({
      fenBefore: fenSnapshot,
      playedUci: result.uci,
      expectedUci,
      playerColor: puzzleSnapshot.playerColor,
      remainingMovesNeeded: Math.max(1, currentLine.length - currentStep),
      preVerifiedAccepted: currentStep === 0 ? puzzleSnapshot.acceptedMovesUci : undefined,
      analyzePosition: (opts) =>
        stockfishService.analyzePosition({
          ...opts,
          signal: controller.signal,
          useCache: true,
        }),
      depth: mode === 'rush' ? 10 : Math.min(Math.max(12, settings.defaultDepth), 15),
    })
      .then((verified) => {
        if (moveSessionRef.current !== session || controller.signal.aborted) return;
        setIsCheckingMove(false);

        if (!verified.accepted) {
          recordFailAndHandleMode(puzzleSnapshot);
          return;
        }

        const updatedLine = [...currentLine.slice(0, currentStep), ...verified.continuationUci];
        setActiveLineUci(updatedLine);
        setBoardFen(nextFenSnapshot);
        setLastMoved({ from, to });
        advanceAfterAcceptedMove(
          puzzleSnapshot,
          updatedLine,
          currentStep + 1,
          nextFenSnapshot,
          wasCapture
        );
      })
      .catch((err) => {
        if (
          moveSessionRef.current !== session ||
          controller.signal.aborted ||
          (err as Error).name === 'AbortError'
        ) {
          return;
        }
        setIsCheckingMove(false);
        recordFailAndHandleMode(puzzleSnapshot);
      });

    return true;
  };

  const handleUploadCustomCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingCsv(true);
    setCsvError(null);
    try {
      const text = await file.text();
      const parsed = parseLichessPuzzleCsv(text);
      if (parsed.length === 0) {
        setCsvError('No valid Lichess puzzles found in uploaded CSV (expected FEN,Moves,Rating,Themes).');
        return;
      }
      sessionSeenRef.current.clear();
      setRawPuzzles(parsed);
      setDatasetLabel(`${file.name} (${parsed.length.toLocaleString()})`);
      setThemeFilter('all');
      setStreakCount(0);
      setStreakOver(false);
      setRushState('idle');
      loadNextPuzzle(mode, 'all', 0, parsed);
    } catch {
      setCsvError('Could not read the selected CSV file.');
    } finally {
      setLoadingCsv(false);
    }
  };

  const handleResetTrainerStats = () => {
    const reset: PuzzleTrainerProfile = {
      ...DEFAULT_TRAINER_PROFILE,
      glicko: { ...DEFAULT_TRAINER_PROFILE.glicko },
      ratingHistory: [],
      themeStats: {},
      solvedPuzzleIds: [],
    };
    profileRef.current = reset;
    setProfile(reset);
    void savePuzzleTrainerProfile(reset);
  };

  const hintHighlightSquares = useMemo(() => {
    if (!activePuzzle || hintLevel < 2) return [];
    const curUci = activeLineUci[stepIndex] ?? activePuzzle.solutionUci[stepIndex];
    return curUci ? [curUci.slice(0, 2)] : [];
  }, [activePuzzle, activeLineUci, hintLevel, stepIndex]);

  const hintArrows: BoardArrow[] = useMemo(() => {
    if (!activePuzzle || hintLevel < 3) return [];
    const curUci = activeLineUci[stepIndex] ?? activePuzzle.solutionUci[stepIndex];
    if (!curUci) return [];
    return [{ from: curUci.slice(0, 2), to: curUci.slice(2, 4), color: '#10b981', opacity: 0.9 }];
  }, [activePuzzle, activeLineUci, hintLevel, stepIndex]);

  const formatClock = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  if (loadingCsv && rawPuzzles.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-[#272f36] bg-[#15191d] py-16 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
        <p className="mt-3 text-sm font-medium text-white">Loading Lichess puzzle library...</p>
        <p className="mt-1 text-xs text-slate-400">Indexing 5,000 tactical positions by rating and theme.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Mode, Theme Filter, CSV Upload, Play/Stats Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg border border-[#272f36] bg-[#0e1113] p-1 text-xs">
            <button
              type="button"
              onClick={() => handleModeChange('rated')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap shrink-0 transition-colors ${
                subView === 'play' && mode === 'rated'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              Rated
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('streak')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap shrink-0 transition-colors ${
                subView === 'play' && mode === 'streak'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              Streak
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('rush')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap shrink-0 transition-colors ${
                subView === 'play' && mode === 'rush'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              3-Min Rush
            </button>
          </div>

          <select
            aria-label="Filter puzzles by theme"
            value={themeFilter}
            onChange={(e) => handleThemeFilterChange(e.target.value)}
            className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Themes ({rawPuzzles.length.toLocaleString()})</option>
            {themeCounts.map((t) => (
              <option key={t.theme} value={t.theme}>
                {t.label} ({t.count.toLocaleString()})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleUploadCustomCsv(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-emerald-500 hover:text-white whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5 text-emerald-400" />
            Load CSV · {datasetLabel}
          </button>

          <button
            type="button"
            onClick={() => setSubView((v) => (v === 'stats' ? 'play' : 'stats'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              subView === 'stats'
                ? 'border-emerald-500 bg-emerald-600/20 text-emerald-300'
                : 'border-[#2c353d] bg-[#0e1113] text-slate-200 hover:border-emerald-500'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            {subView === 'stats' ? 'Back to Board' : 'Stats & Graph'}
          </button>
        </div>
      </div>

      {drillSession && (() => {
        const drillCompleted = drillSession.solvedCount >= drillSession.targetCount;
        return (
          <div
            data-testid="coach-drill-banner"
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              drillCompleted
                ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-100'
                : 'border-amber-500/40 bg-[#15191d] text-slate-200'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="text-white">{drillSession.taskTitle}</span>
                <span className="text-slate-500">·</span>
                <span className="text-emerald-300">{formatDrillThemeLabel(themeFilter)}</span>
                <span className="text-slate-500">·</span>
                <span className="font-mono text-white tabular-nums">
                  {drillSession.solvedCount}/{drillSession.targetCount} solved
                </span>
                {drillCompleted && (
                  <span className="text-emerald-300">· Completed in AI Coach Checklist</span>
                )}
              </div>
              <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-[#0e1113]">
                <div
                  className={`h-full transition-all duration-300 ${
                    drillCompleted ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((drillSession.solvedCount / Math.max(1, drillSession.targetCount)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              {onBackToCoach && (
                <button
                  type="button"
                  onClick={onBackToCoach}
                  className="min-h-[36px] rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
                >
                  Back to AI Coach
                </button>
              )}
              {onDismissDrill && (
                <button
                  type="button"
                  onClick={onDismissDrill}
                  className="min-h-[36px] rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white whitespace-nowrap shrink-0"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {csvError && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
          {csvError}
        </div>
      )}

      {subView === 'stats' ? (
        <PuzzleTrainerStats
          profile={profile}
          onPracticeTheme={(theme) => {
            setThemeFilter(theme);
            setSubView('play');
            onRouteStateChange?.({ mode, theme });
            loadNextPuzzle(mode, theme, mode === 'streak' ? streakCount : mode === 'rush' ? rushScore : 0);
          }}
          onResetTrainerStats={handleResetTrainerStats}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Chessboard */}
          <div className="mx-auto w-full max-w-[520px] min-w-0 lg:col-span-6 lg:max-w-none">
            {activePuzzle ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#15191d] px-4 py-2.5 text-xs">
                  <span className="font-semibold text-white">
                    {mode === 'rush' && rushState === 'idle'
                      ? 'Ready for 3-Minute Puzzle Rush'
                      : `Find the best move for ${activePuzzle.playerColor === 'w' ? 'White' : 'Black'}`}
                  </span>
                  <span className="font-mono text-slate-300 tabular-nums">
                    Puzzle {activePuzzle.lichessRating}
                    {activePuzzle.mateIn ? ` · Mate in ${activePuzzle.mateIn}` : ''}
                  </span>
                </div>

                <div className="relative">
                  <Chessboard
                    fen={boardFen || activePuzzle.fen}
                    orientation={activePuzzle.playerColor}
                    interactive={
                      feedback !== 'solved' &&
                      !isCheckingMove &&
                      !isOpponentReplying &&
                      !streakOver &&
                      (mode !== 'rush' || rushState === 'running')
                    }
                    showCoordinates={settings.showCoordinates}
                    theme={settings.boardTheme}
                    pieceStyle={settings.pieceStyle}
                    lastMove={lastMoved}
                    highlightSquares={hintHighlightSquares}
                    arrows={hintArrows}
                    onMove={handleTrainerMove}
                  />

                  {mode === 'rush' && rushState === 'idle' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center rounded-lg bg-[#0e1113]/90 p-6 text-center backdrop-blur-[2px]">
                      <Zap className="h-9 w-9 text-emerald-400" />
                      <h2 className="mt-3 text-lg font-bold text-white">3-Minute Puzzle Rush</h2>
                      <p className="mt-1.5 max-w-xs text-xs text-slate-300">
                        Solve as many escalating puzzles as possible before 3:00 expires or 3 strikes occur.
                      </p>
                      <button
                        type="button"
                        onClick={startRushRun}
                        className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Start 3-Min Rush
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-12 text-center text-xs text-slate-400">
                No puzzles match this filter.
              </div>
            )}
          </div>

          {/* Right: Mode HUD, Feedback, Controls */}
          <div className="space-y-4 lg:col-span-6">
            {/* Mode HUD Strip */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                <div className="text-[11px] text-slate-400">Your Glicko-2</div>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-xl font-bold text-white tabular-nums">
                  <span>{profile.glicko.rating}</span>
                  {lastDelta !== null && mode === 'rated' && (
                    <span
                      className={`text-xs font-semibold ${
                        lastDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {lastDelta >= 0 ? `+${lastDelta}` : lastDelta}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">RD ±{profile.glicko.rd}</div>
              </div>

              {mode === 'rated' && (
                <>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="text-[11px] text-slate-400">Accuracy</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-emerald-400 tabular-nums">
                      {profile.totalAttempts > 0
                        ? `${Math.round((profile.totalSolved / profile.totalAttempts) * 100)}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {profile.totalSolved}/{profile.totalAttempts} solved
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="text-[11px] text-slate-400">Active Theme Filter</div>
                    <div className="mt-1 truncate text-xs font-semibold text-amber-300">
                      {themeFilter === 'all' ? 'All Themes' : formatLichessTheme(themeFilter)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">Adaptive rating match</div>
                  </div>
                </>
              )}

              {mode === 'streak' && (
                <>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="text-[11px] text-slate-400">Current Streak</div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xl font-bold text-amber-300 tabular-nums">
                      <Flame className="h-4 w-4 text-amber-400" />
                      {streakCount}
                    </div>
                    <div className="text-[11px] text-slate-500">1 miss ends run</div>
                  </div>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="text-[11px] text-slate-400">Best Streak</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-white tabular-nums">
                      {profile.bestStreak}
                    </div>
                    <div className="text-[11px] text-slate-500">Saved in IndexedDB</div>
                  </div>
                </>
              )}

              {mode === 'rush' && (
                <>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Time Left</span>
                      <Timer className="h-3.5 w-3.5 text-emerald-400" />
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-xl font-bold tabular-nums ${
                        rushSecondsLeft <= 20 && rushState === 'running'
                          ? 'text-rose-400'
                          : 'text-white'
                      }`}
                    >
                      {formatClock(rushSecondsLeft)}
                    </div>
                    <div className="text-[11px] text-slate-500">Best: {profile.bestRushScore}</div>
                  </div>
                  <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-3.5">
                    <div className="text-[11px] text-slate-400">Score · Strikes</div>
                    <div className="mt-0.5 flex items-center justify-between font-mono text-xl font-bold text-emerald-400 tabular-nums">
                      <span>{rushScore}</span>
                      <span className="flex items-center gap-0.5">
                        {[0, 1, 2].map((idx) => (
                          <Heart
                            key={idx}
                            className={`h-3.5 w-3.5 ${
                              idx < RUSH_MAX_STRIKES - rushStrikes
                                ? 'fill-rose-500 text-rose-500'
                                : 'text-slate-600'
                            }`}
                          />
                        ))}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {RUSH_MAX_STRIKES - rushStrikes} lives left
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Active Puzzle Card */}
            {activePuzzle && (
              <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-400">
                      Lichess #{activePuzzle.id} · Puzzle Rating {activePuzzle.lichessRating}
                    </div>
                    <div className="mt-1 text-xs text-slate-300">
                      Themes:{' '}
                      <span className="font-medium text-white">
                        {activePuzzle.lichessThemes.map(formatLichessTheme).join(' · ')}
                      </span>
                    </div>
                  </div>
                  {activePuzzle.opponentLastMove && (
                    <span className="shrink-0 font-mono text-[11px] text-slate-400">
                      Last: {activePuzzle.opponentLastMove.san}
                    </span>
                  )}
                </div>

                {isCheckingMove && (
                  <div className="flex items-center gap-2 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2.5 text-xs text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    <span>Verifying alternative move with Stockfish...</span>
                  </div>
                )}

                {streakOver && mode === 'streak' && (
                  <div className="space-y-3 rounded-lg border border-rose-500/40 bg-rose-950/30 p-4 text-xs">
                    <div className="flex items-center justify-between font-semibold text-rose-300">
                      <span>Streak Run Ended · Score: {streakCount}</span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        Best: {profile.bestStreak}
                      </span>
                    </div>
                    <p className="text-slate-200">{activePuzzle.explanation}</p>
                    <button
                      type="button"
                      onClick={restartStreakRun}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Play Again
                    </button>
                  </div>
                )}

                {rushState === 'finished' && mode === 'rush' && (
                  <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-white">
                        Rush Complete · Final Score: {rushScore}
                      </span>
                      <span className="font-mono text-emerald-300 tabular-nums">
                        Best: {profile.bestRushScore}
                      </span>
                    </div>
                    <p className="text-slate-300">
                      {rushSecondsLeft === 0
                        ? 'Time expired (3:00).'
                        : `3 strikes reached across ${rushLog.length} puzzles.`}
                    </p>
                    <button
                      type="button"
                      onClick={startRushRun}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Play Again
                    </button>
                  </div>
                )}

                {!streakOver && !(mode === 'rush' && rushState === 'finished') && (
                  <>
                    {feedback === 'wrong' && !isCheckingMove && (
                      <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2.5 text-xs text-red-200">
                        <XCircle className="h-4 w-4 shrink-0 text-red-400" />
                        <span>
                          Incorrect move. {mode === 'rated' ? 'Try again or inspect the solution.' : ''}
                        </span>
                      </div>
                    )}

                    {feedback === 'correct-step' && !isCheckingMove && (
                      <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2.5 text-xs text-emerald-200">
                        Strong move! Find the follow-up continuation.
                      </div>
                    )}

                    {feedback === 'solved' && (
                      <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3.5 text-xs text-emerald-100">
                        <div className="flex items-center justify-between gap-2 font-semibold text-emerald-300">
                          <span className="inline-flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4" />
                            Puzzle Solved!
                            {lastDelta !== null && mode === 'rated' && (
                              <span className="font-mono">
                                ({lastDelta >= 0 ? `+${lastDelta}` : lastDelta})
                              </span>
                            )}
                          </span>
                          {lastSolveMs !== null && (
                            <span className="font-mono text-[11px] text-emerald-200 tabular-nums">
                              {(lastSolveMs / 1000).toFixed(1)}s
                            </span>
                          )}
                        </div>
                        <p className="leading-relaxed text-slate-200">{activePuzzle.explanation}</p>
                      </div>
                    )}

                    {hintLevel > 0 && mode === 'rated' && (
                      <div className="space-y-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] p-3 text-xs">
                        {activePuzzle.hints.slice(0, hintLevel).map((h, i) => (
                          <div key={i} className="text-slate-200">
                            <span className="font-semibold text-amber-300">Hint {i + 1}: </span>
                            {h}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Action Controls */}
                    <div className="flex flex-wrap items-center gap-2">
                      {mode === 'rated' && (
                        <>
                          <button
                            type="button"
                            onClick={handleRevealHint}
                            disabled={hintLevel >= 3 || feedback === 'solved'}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-amber-500 disabled:opacity-40 whitespace-nowrap shrink-0"
                          >
                            <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                            {hintLevel === 0 ? 'Hint' : `Hint (${hintLevel}/3)`}
                          </button>

                          <button
                            type="button"
                            onClick={handleRetryCurrent}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry
                          </button>

                          <button
                            type="button"
                            onClick={() => loadNextPuzzle('rated', themeFilter, 0)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
                              feedback === 'solved'
                                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'border border-[#2c353d] bg-[#0e1113] text-slate-200 hover:border-emerald-500'
                            }`}
                          >
                            Next Puzzle
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}

                      {mode === 'streak' && feedback === 'solved' && (
                        <button
                          type="button"
                          onClick={() => loadNextPuzzle('streak', themeFilter, streakCount)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
                        >
                          Next Streak Puzzle
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Rush Run Feed or Recent Rated History */}
            {mode === 'rush' && rushLog.length > 0 && (
              <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
                <div className="mb-2 text-xs font-semibold text-white">
                  Rush Attempt Feed ({rushLog.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {rushLog.slice(0, 24).map((entry, idx) => (
                    <span
                      key={`${entry.id}_${idx}`}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] tabular-nums ${
                        entry.solved
                          ? 'bg-emerald-950/60 text-emerald-300'
                          : 'bg-rose-950/60 text-rose-300'
                      }`}
                    >
                      {entry.solved ? '✓' : '✕'} {entry.rating}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {mode === 'rated' && profile.ratingHistory.length > 0 && (
              <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">Recent Rated History</span>
                  <button
                    type="button"
                    onClick={() => setSubView('stats')}
                    className="text-[11px] font-medium text-emerald-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Open Rating Graph
                  </button>
                </div>
                <div className="divide-y divide-[#222930] rounded-lg border border-[#272f36] bg-[#0e1113] text-xs">
                  {profile.ratingHistory
                    .slice(-5)
                    .reverse()
                    .map((item) => (
                      <div
                        key={`${item.index}_${item.puzzleId}`}
                        className="flex items-center justify-between px-3 py-2"
                      >
                        <span className="text-slate-300">
                          #{item.puzzleId}{' '}
                          <span className="font-mono text-slate-500">({item.puzzleRating})</span>
                        </span>
                        <span className="font-mono tabular-nums">
                          <span className="text-white">{item.rating}</span>{' '}
                          <span className={item.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            ({item.delta >= 0 ? `+${item.delta}` : item.delta})
                          </span>
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
