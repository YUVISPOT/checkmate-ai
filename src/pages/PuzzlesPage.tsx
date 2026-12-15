import React, { useEffect, useMemo, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { CheckCircle2, HelpCircle, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import { validatePuzzleMove } from '../chess/puzzles';
import type { AnalysisSettings, ChessPuzzle } from '../chess/types';
import { Chessboard, type BoardArrow } from '../components/Chessboard';
import { playChessSound } from '../utils/sound';

interface PuzzlesPageProps {
  puzzles: ChessPuzzle[];
  settings: AnalysisSettings;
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
    theme: 'Missed Checkmate',
    evalGainCp: 1000,
    mateIn: 1,
    explanation: 'Black has no luft (escape square) for the king. Trading on d8 delivers an immediate back-rank checkmate.',
    hints: [
      'Notice the Black king is trapped behind its pawns on g7 and h7.',
      'Look at your rook on D1.',
      'Play Rxd8# for checkmate.',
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
  onUpdatePuzzle,
  onAddStarterPuzzles,
  onGoToAnalyze,
}) => {
  const [filter, setFilter] = useState<'all' | 'unsolved' | 'solved'>('unsolved');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filteredPuzzles = useMemo(() => {
    return puzzles.filter((p) => {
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
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [hintLevel, setHintLevel] = useState<number>(0);
  const [feedback, setFeedback] = useState<'idle' | 'correct-step' | 'solved' | 'wrong'>('idle');
  const [lastMoved, setLastMoved] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    if (activePuzzle) {
      setBoardFen(activePuzzle.fen);
      setStepIndex(0);
      setHintLevel(0);
      setFeedback('idle');
      setLastMoved(activePuzzle.opponentLastMove || null);
    }
  }, [activePuzzle?.id]);

  const handleRetry = () => {
    if (!activePuzzle) return;
    setBoardFen(activePuzzle.fen);
    setStepIndex(0);
    setHintLevel(0);
    setFeedback('idle');
    setLastMoved(activePuzzle.opponentLastMove || null);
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
    if (!activePuzzle || feedback === 'solved') return false;
    const expectedUci = activePuzzle.solutionUci[stepIndex];
    if (!expectedUci) return false;

    const result = validatePuzzleMove(boardFen, from, to, promotion || 'q', expectedUci);
    if (!result.validChessMove || !result.nextFen) return false;

    if (!result.isSolution) {
      playChessSound('error', settings.soundEnabled);
      setFeedback('wrong');
      void onUpdatePuzzle({
        ...activePuzzle,
        attempts: activePuzzle.attempts + 1,
        status: activePuzzle.status === 'solved' ? 'solved' : 'failed',
        lastPracticedAt: Date.now(),
      });
      return false;
    }

    const wasCapture = (() => {
      try {
        const pre = new Chess(boardFen);
        const targetPiece = pre.get(to as Square);
        return Boolean(targetPiece) || (pre.get(from as Square)?.type === 'p' && from[0] !== to[0]);
      } catch {
        return false;
      }
    })();

    // Correct player move!
    setBoardFen(result.nextFen);
    setLastMoved({ from, to });
    const nextIdx = stepIndex + 1;

    if (nextIdx >= activePuzzle.solutionUci.length) {
      if (wasCapture) {
        playChessSound('capture', settings.soundEnabled);
        setTimeout(() => playChessSound('success', settings.soundEnabled), 120);
      } else {
        playChessSound('success', settings.soundEnabled);
      }
      setStepIndex(nextIdx);
      setFeedback('solved');
      void onUpdatePuzzle({
        ...activePuzzle,
        attempts: activePuzzle.attempts + 1,
        status: 'solved',
        lastPracticedAt: Date.now(),
      });
      return true;
    }

    // Play opponent's forced reply automatically
    playChessSound(wasCapture ? 'capture' : 'move', settings.soundEnabled);
    setFeedback('correct-step');
    const oppUci = activePuzzle.solutionUci[nextIdx];
    setTimeout(() => {
      try {
        const sim = new Chess(result.nextFen!);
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
        }
      } catch {
        setFeedback('solved');
      }
    }, 350);

    return true;
  };

  const hintHighlightSquares = useMemo(() => {
    if (!activePuzzle || hintLevel < 2) return [];
    const curUci = activePuzzle.solutionUci[stepIndex];
    return curUci ? [curUci.slice(0, 2)] : [];
  }, [activePuzzle, hintLevel, stepIndex]);

  const hintArrows: BoardArrow[] = useMemo(() => {
    if (!activePuzzle || hintLevel < 3) return [];
    const curUci = activePuzzle.solutionUci[stepIndex];
    if (!curUci) return [];
    return [{ from: curUci.slice(0, 2), to: curUci.slice(2, 4), color: '#10b981', opacity: 0.9 }];
  }, [activePuzzle, hintLevel, stepIndex]);

  if (puzzles.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-[#272f36] bg-[#15191d] p-10 text-center">
        <Sparkles className="mx-auto mb-3 h-9 w-9 text-emerald-400" />
        <h1 className="text-xl font-bold text-white">Personalized Puzzle Trainer</h1>
        <p className="mt-2 text-sm text-slate-400">
          Review any game with Stockfish 19 to automatically turn your blunders, missed wins, and tactical oversights into personalized puzzles.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onGoToAnalyze}
            className="rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            Go to Game Review
          </button>
          <button
            type="button"
            onClick={() => onAddStarterPuzzles(STARTER_PRACTICE_PUZZLES)}
            className="rounded-lg border border-[#2c353d] bg-[#0e1113] px-4 py-2.5 text-xs font-medium text-slate-200 hover:border-emerald-500"
          >
            Load 3 Starter Practice Puzzles
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Personalized Tactical Puzzles</h1>
          <p className="mt-1 text-sm text-slate-400">
            Generated from verified Stockfish blunders, missed checkmates, and tactical oversights.
          </p>
        </div>
        <div className="flex gap-1 rounded-lg border border-[#272f36] bg-[#15191d] p-1 text-xs">
          {(['unsolved', 'all', 'solved'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-md px-3 py-1.5 capitalize transition-colors ${
                filter === f ? 'bg-emerald-600 font-semibold text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Solving Board */}
        <div className="lg:col-span-6">
          {activePuzzle && (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#15191d] px-4 py-2.5 text-xs">
                <span className="font-semibold text-white">
                  Find the best move for {activePuzzle.playerColor === 'w' ? 'White' : 'Black'}
                </span>
                <span className="font-mono text-emerald-400">{activePuzzle.theme}</span>
              </div>

              <Chessboard
                fen={boardFen || activePuzzle.fen}
                orientation={activePuzzle.playerColor}
                interactive={feedback !== 'solved'}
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
              <div>
                <div className="text-xs text-slate-400">Source Position</div>
                <div className="mt-0.5 text-sm font-semibold text-white">{activePuzzle.sourceLabel}</div>
              </div>

              {feedback === 'wrong' && (
                <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2.5 text-xs text-red-200">
                  <XCircle className="h-4 w-4 shrink-0 text-red-400" />
                  <span>Not the strongest tactical move. Try again or reveal a progressive hint.</span>
                </div>
              )}

              {feedback === 'correct-step' && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2.5 text-xs text-emerald-200">
                  Great move! Find the next follow-up in the sequence.
                </div>
              )}

              {feedback === 'solved' && (
                <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3.5 text-xs text-emerald-100">
                  <div className="flex items-center gap-2 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Puzzle Solved!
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
                {feedback === 'solved' && filteredPuzzles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = filteredPuzzles.find((p) => p.id !== activePuzzle.id);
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
                {puzzles.filter((p) => p.status === 'solved').length} / {puzzles.length} solved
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
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] capitalize">
                    {p.status === 'solved' ? 'Solved' : p.status === 'failed' ? 'Retry' : 'New'}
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
