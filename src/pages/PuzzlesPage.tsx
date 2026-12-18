import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  computePuzzleAnalytics,
  isPuzzleDue,
  recordPuzzleAttempt,
  validatePuzzleMove,
  verifyAlternativePuzzleMove,
  verifyPuzzleWithStockfish,
} from '../chess/puzzles';
import type { PuzzleDrillSession } from '../chess/trainingSessions';
import type { AnalysisSettings, ChessPuzzle } from '../chess/types';
import { Chessboard, type BoardArrow } from '../components/Chessboard';
import { PuzzleTrainerView, type TrainerMode } from '../components/PuzzleTrainerView';
import { stockfishService } from '../engine/stockfishService';
import { playChessSound } from '../utils/sound';

interface PuzzlesPageProps {
  puzzles: ChessPuzzle[];
  settings: AnalysisSettings;
  activeTab?: 'personal' | 'trainer';
  trainerTheme?: string;
  trainerMode?: TrainerMode;
  drillSession?: PuzzleDrillSession | null;
  onTabChange?: (tab: 'personal' | 'trainer') => void;
  onTrainerRouteChange?: (state: { mode: TrainerMode; theme: string }) => void;
  onDrillPuzzleSolved?: () => void;
  onDismissDrill?: () => void;
  onBackToCoach?: () => void;
  onUpdatePuzzle: (puzzle: ChessPuzzle) => Promise<void>;
  onAddStarterPuzzles: (puzzles: ChessPuzzle[]) => Promise<void>;
  onGoToAnalyze: () => void;
}

const STARTER_PRACTICE_PUZZLES: ChessPuzzle[] = [
  {
    id: 'starter_scholar_mate',
    gameId: 'starter',
    sourceLabel: 'Starter Practice · Queen & Bishop Mate',
    ply: 7,
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 2 4',
    playerColor: 'w',
    solutionUci: ['f3f7'],
    solutionSan: ['Qxf7#'],
    acceptedMovesUci: ['f3f7'],
    theme: 'Missed Checkmate',
    evalGainCp: 1000,
    mateIn: 1,
    explanation: 'The bishop on c4 and queen on f3 both target the weakly defended f7 pawn for immediate checkmate.',
    hints: [
      'Look for a forcing check against the enemy king.',
      'Consider moving your Queen from F3.',
      'Play Qxf7# for checkmate.',
    ],
    status: 'unsolved',
    attempts: 0,
    createdAt: 1,
    isStarter: true,
  },
  {
    id: 'starter_knight_fork',
    gameId: 'starter',
    sourceLabel: 'Starter Practice · Royal Knight Fork',
    ply: 15,
    fen: 'r1bq1rk1/pppp1ppp/2n5/2b1p3/4P3/2NP1N2/PPP2PPP/R1BQKB1R w KQ - 0 7',
    playerColor: 'w',
    solutionUci: ['f3e5', 'c6e5', 'd3d4'],
    solutionSan: ['Nxe5', 'Nxe5', 'd4'],
    acceptedMovesUci: ['f3e5'],
    theme: 'Fork & Double Attack',
    evalGainCp: 240,
    mateIn: null,
    explanation: 'The center fork trick Nxe5 followed by d4 wins back the piece while seizing the center and attacking both bishop and knight.',
    hints: [
      'Look for a central capture that sets up a pawn fork.',
      'Consider capturing with your Knight on F3.',
      'Play Nxe5 followed by d4 after Black recaptures.',
    ],
    status: 'unsolved',
    attempts: 0,
    createdAt: 2,
    isStarter: true,
  },
  {
    id: 'starter_back_rank',
    gameId: 'starter',
    sourceLabel: 'Starter Practice · Back-Rank Combination',
    ply: 30,
    fen: '3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1',
    playerColor: 'w',
    solutionUci: ['d1d8'],
    solutionSan: ['Rxd8#'],
    acceptedMovesUci: ['d1d8', 'e1e8'],
    theme: 'Missed Checkmate',
    evalGainCp: 1000,
    mateIn: 1,
    explanation: 'Black has no luft (escape square) for the king. Trading on d8 delivers an immediate back-rank checkmate.',
    hints: [
      'Notice the Black king is trapped behind its pawns on g7 and h7.',
      'Look at your rooks on the back file.',
      'Play Rxd8# (or Re8#) for checkmate.',
    ],
    status: 'unsolved',
    attempts: 0,
    createdAt: 3,
    isStarter: true,
  },
];

export const PuzzlesPage: React.FC<PuzzlesPageProps> = ({
  puzzles,
  settings,
  activeTab: controlledTab,
  trainerTheme = 'all',
  trainerMode = 'rated',
  drillSession = null,
  onTabChange,
  onTrainerRouteChange,
  onDrillPuzzleSolved,
  onDismissDrill,
  onBackToCoach,
  onUpdatePuzzle,
  onAddStarterPuzzles,
  onGoToAnalyze,
}) => {
  const [internalTab, setInternalTab] = useState<'personal' | 'trainer'>(
    drillSession ? 'trainer' : controlledTab ?? 'personal'
  );
  const activeTab = controlledTab ?? internalTab;

  useEffect(() => {
    if (controlledTab) {
      setInternalTab(controlledTab);
    }
  }, [controlledTab]);

  const handleSelectTab = (next: 'personal' | 'trainer') => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [filter, setFilter] = useState<'due' | 'unsolved' | 'all' | 'solved'>('due');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  const analytics = useMemo(() => computePuzzleAnalytics(puzzles), [puzzles]);

  const filteredPuzzles = useMemo(() => {
    return puzzles.filter((p) => {
      if (filter === 'due') return isPuzzleDue(p);
      if (filter === 'unsolved') return p.status !== 'solved';
      if (filter === 'solved') return p.status === 'solved';
      return true;
    });
  }, [puzzles, filter]);

  const activePuzzle = useMemo(() => {
    if (selectedId) {
      const found = puzzles.find((p) => p.id === selectedId);
      if (found) return found;
    }
    return filteredPuzzles[0] || puzzles[0] || null;
  }, [puzzles, filteredPuzzles, selectedId]);

  const [boardFen, setBoardFen] = useState<string>('');
  const [activeLineUci, setActiveLineUci] = useState<string[]>([]);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [hintLevel, setHintLevel] = useState<number>(0);
  const [feedback, setFeedback] = useState<'idle' | 'correct-step' | 'solved' | 'wrong'>('idle');
  const [lastMoved, setLastMoved] = useState<{ from: string; to: string } | null>(null);
  const [lastSolveMs, setLastSolveMs] = useState<number | null>(null);
  const [isCheckingMove, setIsCheckingMove] = useState(false);
  const [isOpponentReplying, setIsOpponentReplying] = useState(false);
  const solveStartRef = useRef<number>(Date.now());
  const oppReplyTimeoutRef = useRef<number | null>(null);
  const moveAbortRef = useRef<AbortController | null>(null);
  const moveSessionRef = useRef<number>(0);

  const resetPuzzleRunState = (puzzle: ChessPuzzle) => {
    moveSessionRef.current += 1;
    moveAbortRef.current?.abort();
    moveAbortRef.current = null;
    if (oppReplyTimeoutRef.current !== null) {
      window.clearTimeout(oppReplyTimeoutRef.current);
      oppReplyTimeoutRef.current = null;
    }
    setIsCheckingMove(false);
    setIsOpponentReplying(false);
    setBoardFen(puzzle.fen);
    setActiveLineUci(puzzle.solutionUci);
    setStepIndex(0);
    setHintLevel(0);
    setFeedback('idle');
    setLastSolveMs(null);
    setLastMoved(puzzle.opponentLastMove || null);
    solveStartRef.current = Date.now();
  };

  useEffect(() => {
    if (activePuzzle) {
      resetPuzzleRunState(activePuzzle);
    }
  }, [activePuzzle?.id]);

  useEffect(() => {
    return () => {
      moveSessionRef.current += 1;
      moveAbortRef.current?.abort();
      if (oppReplyTimeoutRef.current !== null) {
        window.clearTimeout(oppReplyTimeoutRef.current);
      }
    };
  }, []);

  const handleRetry = () => {
    if (!activePuzzle) return;
    resetPuzzleRunState(activePuzzle);
  };

  const handleVerifyQueueWithStockfish = async () => {
    const targets = puzzles
      .filter((p) => !p.verifiedDepth || p.verifiedDepth < 16)
      .slice(0, 6);
    if (targets.length === 0) {
      setVerifyMsg('All puzzles in your queue are already verified at Stockfish depth >= 16.');
      return;
    }
    setVerifying(true);
    setVerifyMsg(null);
    let updatedCount = 0;
    let ambiguousCount = 0;
    try {
      for (const p of targets) {
        const res = await verifyPuzzleWithStockfish(
          p,
          (opts) => stockfishService.analyzePosition(opts),
          Math.max(18, settings.defaultDepth)
        );
        if (res.valid) {
          await onUpdatePuzzle(res.puzzle);
          updatedCount++;
        } else if (res.ambiguous) {
          ambiguousCount++;
        }
      }
      setVerifyMsg(
        `Verified ${updatedCount} puzzle(s) with Stockfish${
          ambiguousCount > 0 ? ` (${ambiguousCount} ambiguous position(s) flagged)` : ''
        }.`
      );
    } catch {
      setVerifyMsg('Verification paused or interrupted.');
    } finally {
      setVerifying(false);
    }
  };

  const advanceAfterAcceptedMove = (
    puzzle: ChessPuzzle,
    lineUci: string[],
    nextIdx: number,
    nextFen: string,
    wasCapture: boolean
  ) => {
    if (nextIdx >= lineUci.length) {
      if (wasCapture) {
        playChessSound('capture', settings.soundEnabled);
        setTimeout(() => playChessSound('success', settings.soundEnabled), 120);
      } else {
        playChessSound('success', settings.soundEnabled);
      }
      const elapsed = Date.now() - solveStartRef.current;
      setLastSolveMs(elapsed);
      setStepIndex(lineUci.length);
      setFeedback('solved');
      // Pin selectedId before updating puzzle status so filter changes do NOT skip the Solved screen!
      setSelectedId(puzzle.id);
      void onUpdatePuzzle(recordPuzzleAttempt(puzzle, true, elapsed));
      return;
    }

    // Play opponent's forced reply automatically
    playChessSound(wasCapture ? 'capture' : 'move', settings.soundEnabled);
    setFeedback('correct-step');
    const oppUci = lineUci[nextIdx];
    const session = moveSessionRef.current;
    setIsOpponentReplying(true);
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
    }, 350);
  };

  const handlePuzzleMove = ({
    from,
    to,
    promotion,
  }: {
    from: string;
    to: string;
    promotion?: PieceSymbol;
  }) => {
    if (!activePuzzle || feedback === 'solved' || isCheckingMove || isOpponentReplying) {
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

    // Fast path: move matches the active line directly (or delivers immediate checkmate)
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

    // Verify alternative moves at ANY step with Stockfish and build full continuation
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
      depth: Math.min(Math.max(12, settings.defaultDepth), 16),
    })
      .then((verified) => {
        if (moveSessionRef.current !== session || controller.signal.aborted) return;
        setIsCheckingMove(false);

        if (!verified.accepted) {
          playChessSound('error', settings.soundEnabled);
          setFeedback('wrong');
          // Keep selection locked on current puzzle so explanation/retry remains visible
          setSelectedId(puzzleSnapshot.id);
          const elapsed = Date.now() - solveStartRef.current;
          void onUpdatePuzzle(recordPuzzleAttempt(puzzleSnapshot, false, elapsed));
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
        if (moveSessionRef.current !== session || controller.signal.aborted || (err as Error).name === 'AbortError') {
          return;
        }
        setIsCheckingMove(false);
        playChessSound('error', settings.soundEnabled);
        setFeedback('wrong');
        setSelectedId(puzzleSnapshot.id);
        const elapsed = Date.now() - solveStartRef.current;
        void onUpdatePuzzle(recordPuzzleAttempt(puzzleSnapshot, false, elapsed));
      });

    return true;
  };

  const hintHighlightSquares = useMemo(() => {
    if (!activePuzzle || hintLevel < 2) return [];
    const curUci = (activeLineUci[stepIndex] ?? activePuzzle.solutionUci[stepIndex]);
    return curUci ? [curUci.slice(0, 2)] : [];
  }, [activePuzzle, activeLineUci, hintLevel, stepIndex]);

  const hintArrows: BoardArrow[] = useMemo(() => {
    if (!activePuzzle || hintLevel < 3) return [];
    const curUci = (activeLineUci[stepIndex] ?? activePuzzle.solutionUci[stepIndex]);
    if (!curUci) return [];
    return [{ from: curUci.slice(0, 2), to: curUci.slice(2, 4), color: '#10b981', opacity: 0.9 }];
  }, [activePuzzle, activeLineUci, hintLevel, stepIndex]);

  const tabSwitcher = (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#272f36] pb-3">
      <div className="flex gap-1 rounded-lg border border-[#272f36] bg-[#15191d] p-1 text-xs">
        <button
          type="button"
          onClick={() => handleSelectTab('personal')}
          className={`min-h-[36px] rounded-md px-3.5 py-2 font-semibold whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'personal'
              ? 'bg-emerald-600 text-white'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Personal Puzzles{puzzles.length > 0 ? ` (${puzzles.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => handleSelectTab('trainer')}
          className={`min-h-[36px] rounded-md px-3.5 py-2 font-semibold whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'trainer'
              ? 'bg-emerald-600 text-white'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Puzzle Trainer
        </button>
      </div>
      <div className="text-xs text-slate-400">
        {activeTab === 'personal'
          ? 'Spaced-repetition puzzles from your analyzed games'
          : 'Glicko-2 rated tactics · Streak & 3-Min Rush modes'}
      </div>
    </div>
  );

  if (activeTab === 'trainer') {
    return (
      <div className="space-y-5">
        {tabSwitcher}
        <PuzzleTrainerView
          settings={settings}
          initialMode={trainerMode}
          initialThemeFilter={trainerTheme}
          drillSession={drillSession}
          onRouteStateChange={onTrainerRouteChange}
          onDrillPuzzleSolved={onDrillPuzzleSolved}
          onDismissDrill={onDismissDrill}
          onBackToCoach={onBackToCoach}
        />
      </div>
    );
  }

  if (puzzles.length === 0) {
    return (
      <div className="space-y-5">
        {tabSwitcher}
        <div className="mx-auto max-w-2xl rounded-xl border border-[#272f36] bg-[#15191d] p-10 text-center">
          <Sparkles className="mx-auto mb-3 h-9 w-9 text-emerald-400" />
          <h1 className="text-xl font-bold text-white">Personal Tactical Puzzles</h1>
          <p className="mt-2 text-sm text-slate-400">
            Review any game with Stockfish 19 to automatically turn your blunders, missed wins, defensive saves, and tactical oversights into personalized puzzles.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onGoToAnalyze}
              className="rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
            >
              Go to Game Review
            </button>
            <button
              type="button"
              onClick={() => onAddStarterPuzzles(STARTER_PRACTICE_PUZZLES)}
              className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-4 py-2.5 text-xs font-medium text-slate-200 hover:border-emerald-500 whitespace-nowrap shrink-0"
            >
              Load 3 Starter Practice Puzzles
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {tabSwitcher}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Personalized Tactical Puzzles</h1>
          <p className="mt-1 text-sm text-slate-400">
            Spaced-repetition training from verified Stockfish mistakes, missed checkmates, and defensive saves.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerifyQueueWithStockfish()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#15191d] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500 disabled:opacity-50"
          >
            {verifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            )}
            Verify with Stockfish
          </button>

          <div className="flex gap-1 rounded-lg border border-[#272f36] bg-[#15191d] p-1 text-xs">
            {(['due', 'unsolved', 'all', 'solved'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFilter(f);
                  setSelectedId(null);
                }}
                className={`rounded-md px-3 py-1.5 capitalize transition-colors ${
                  filter === f ? 'bg-emerald-600 font-semibold text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {f === 'due' ? `Due (${analytics.dueCount})` : f}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Spaced Repetition & Performance Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-[#272f36] bg-[#15191d] px-3.5 py-2.5 text-xs">
          <div className="text-slate-400">Success Rate</div>
          <div className="mt-0.5 font-mono text-base font-bold text-white">
            {analytics.totalAttempts > 0 ? `${analytics.successRatePct}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-500">{analytics.totalAttempts} attempts</div>
        </div>
        <div className="rounded-lg border border-[#272f36] bg-[#15191d] px-3.5 py-2.5 text-xs">
          <div className="text-slate-400">Avg Solve Time</div>
          <div className="mt-0.5 font-mono text-base font-bold text-white">
            {analytics.avgSolveTimeMs > 0 ? `${(analytics.avgSolveTimeMs / 1000).toFixed(1)}s` : '—'}
          </div>
          <div className="text-[11px] text-slate-500">SM-2 spaced queue</div>
        </div>
        <div className="rounded-lg border border-[#272f36] bg-[#15191d] px-3.5 py-2.5 text-xs">
          <div className="text-slate-400">Most Missed Theme</div>
          <div className="mt-0.5 truncate text-sm font-semibold text-amber-300">
            {analytics.failedThemes[0]?.theme || 'None yet'}
          </div>
          <div className="text-[11px] text-slate-500">
            {analytics.repeatedMistakePuzzles.length} repeated mistake(s)
          </div>
        </div>
        <div className="rounded-lg border border-[#272f36] bg-[#15191d] px-3.5 py-2.5 text-xs">
          <div className="text-slate-400">Trend Over Time</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-emerald-400">
            {analytics.improvementOverTime.recentSuccessPct !== null &&
            analytics.improvementOverTime.olderSuccessPct !== null
              ? `${analytics.improvementOverTime.olderSuccessPct}% -> ${analytics.improvementOverTime.recentSuccessPct}%`
              : 'Need >= 4 solves'}
          </div>
          <div className="text-[11px] text-slate-500">Earlier vs recent rate</div>
        </div>
      </div>

      {verifyMsg && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
          {verifyMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Solving Board */}
        <div className="mx-auto w-full max-w-[520px] min-w-0 lg:col-span-6 lg:max-w-none">
          {activePuzzle && (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#15191d] px-4 py-2.5 text-xs">
                <span className="font-semibold text-white">
                  Find the best move for {activePuzzle.playerColor === 'w' ? 'White' : 'Black'}
                </span>
                <span className="font-mono text-emerald-400">
                  {activePuzzle.theme}
                  {activePuzzle.verifiedDepth ? ` · d${activePuzzle.verifiedDepth}` : ''}
                </span>
              </div>

              <Chessboard
                fen={boardFen || activePuzzle.fen}
                orientation={activePuzzle.playerColor}
                interactive={feedback !== 'solved' && !isCheckingMove && !isOpponentReplying}
                showCoordinates={settings.showCoordinates}
                theme={settings.boardTheme}
                pieceStyle={settings.pieceStyle}
                lastMove={lastMoved}
                highlightSquares={hintHighlightSquares}
                arrows={hintArrows}
                onMove={handlePuzzleMove}
              />
            </div>
          )}
        </div>

        {/* Right: Hints, Feedback & Queue */}
        <div className="space-y-4 lg:col-span-6">
          {activePuzzle && (
            <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-400">Source Position</div>
                  <div className="mt-0.5 text-sm font-semibold text-white">{activePuzzle.sourceLabel}</div>
                </div>
                {activePuzzle.intervalDays && activePuzzle.intervalDays > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded bg-[#0e1113] px-2 py-1 font-mono text-[11px] text-slate-300">
                    <Clock className="h-3 w-3 text-emerald-400" />
                    Next: {activePuzzle.intervalDays}d
                  </span>
                ) : null}
              </div>

              {isCheckingMove && (
                <div className="flex items-center gap-2 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2.5 text-xs text-slate-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  <span>Verifying alternative move with Stockfish...</span>
                </div>
              )}

              {feedback === 'wrong' && !isCheckingMove && (
                <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2.5 text-xs text-red-200">
                  <XCircle className="h-4 w-4 shrink-0 text-red-400" />
                  <span>Not the strongest tactical move. Try again or reveal a progressive hint.</span>
                </div>
              )}

              {feedback === 'correct-step' && !isCheckingMove && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2.5 text-xs text-emerald-200">
                  Great move! Find the next follow-up in the sequence.
                </div>
              )}

              {feedback === 'solved' && (
                <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3.5 text-xs text-emerald-100">
                  <div className="flex items-center justify-between gap-2 font-semibold text-emerald-300">
                    <span className="inline-flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4" />
                      Puzzle Solved!
                    </span>
                    {lastSolveMs !== null && (
                      <span className="font-mono text-[11px] text-emerald-200">
                        {(lastSolveMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                  <p className="leading-relaxed text-slate-200">{activePuzzle.explanation}</p>
                  <div className="font-mono text-emerald-300">
                    Solution: {activePuzzle.solutionSan.join(' ')}
                  </div>
                </div>
              )}

              {/* Progressive Hints */}
              {hintLevel > 0 && (
                <div className="space-y-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] p-3 text-xs">
                  {activePuzzle.hints.slice(0, hintLevel).map((h, i) => (
                    <div key={i} className="text-slate-200">
                      <span className="font-semibold text-amber-300">Hint {i + 1}: </span>
                      {h}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHintLevel((h) => Math.min(3, h + 1))}
                  disabled={hintLevel >= 3 || feedback === 'solved'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-amber-500 disabled:opacity-40"
                >
                  <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                  {hintLevel === 0 ? 'Show Hint' : `Next Hint (${hintLevel}/3)`}
                </button>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
                {feedback === 'solved' && puzzles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next =
                        filteredPuzzles.find((p) => p.id !== activePuzzle.id) ||
                        puzzles.find((p) => p.id !== activePuzzle.id);
                      if (next) setSelectedId(next.id);
                    }}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    Next Puzzle
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Puzzle Queue List */}
          <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-white">Puzzle Queue ({filteredPuzzles.length})</span>
              <span className="text-slate-400">
                {analytics.solvedCount} / {analytics.total} solved · {analytics.dueCount} due
              </span>
            </div>
            <div className="max-h-72 divide-y divide-[#222930] overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113]">
              {filteredPuzzles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition-colors ${
                    activePuzzle?.id === p.id ? 'bg-emerald-600/15 text-emerald-300' : 'text-slate-300 hover:bg-[#1a2127]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-white">{p.sourceLabel}</div>
                    <div className="text-[11px] text-slate-400">
                      {p.theme} · {p.isStarter ? 'Starter Practice' : `-${(p.evalGainCp / 100).toFixed(1)} swing`}
                      {p.attempts > 0 ? ` · ${p.attempts} try` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] capitalize">
                    {p.status === 'solved' ? (isPuzzleDue(p) ? 'Due' : 'Solved') : p.status === 'failed' ? 'Retry' : 'New'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
