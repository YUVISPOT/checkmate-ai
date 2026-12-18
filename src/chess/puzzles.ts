import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type {
  AnalyzedMove,
  ChessPuzzle,
  EngineEvaluation,
  GameRecord,
  PuzzleAttemptRecord,
  PuzzleTheme,
} from './types';

function uciToSan(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promotion = (uci[4] as PieceSymbol) || undefined;
    const m = chess.move({ from, to, promotion });
    return m ? m.san : null;
  } catch {
    return null;
  }
}

/**
 * Extracts validated tactical & defensive puzzles from an analyzed game.
 * Supports multiple valid winning moves when MultiPV confirms bounded alternatives,
 * while rejecting overly ambiguous trivial positions.
 */
export function extractPuzzlesFromGame(game: GameRecord): ChessPuzzle[] {
  if (!game.analysis) return [];
  const puzzles: ChessPuzzle[] = [];
  const { moves } = game.analysis;

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const isError =
      move.classification === 'Blunder' ||
      move.classification === 'Missed Win' ||
      move.classification === 'Mistake';

    if (!isError) continue;

    const topLine = move.evalBefore.lines[0];
    const secondLine = move.evalBefore.lines[1];
    if (!topLine || topLine.pvUci.length === 0) continue;

    const moverSign = move.color === 'w' ? 1 : -1;
    const topCp = (topLine.scoreCp ?? 0) * moverSign;
    const topMate = topLine.mateIn !== null ? topLine.mateIn * moverSign : null;
    const acceptedMovesUci: string[] = [topLine.pvUci[0]];

    let isUnambiguous = false;
    if (topMate !== null && topMate > 0) {
      isUnambiguous = true;
      // Accept alternative immediate mates
      for (const alt of move.evalBefore.lines.slice(1)) {
        const altMate = alt.mateIn !== null ? alt.mateIn * moverSign : null;
        if (altMate !== null && altMate > 0 && alt.pvUci[0]) {
          acceptedMovesUci.push(alt.pvUci[0]);
        }
      }
      if (acceptedMovesUci.length > 2) {
        // Multiple trivial mates in an already-decided mop-up
        isUnambiguous = topMate <= 2;
      }
    } else if (secondLine) {
      const secCp = (secondLine.scoreCp ?? 0) * moverSign;
      const gap12 = topCp - secCp;
      if (gap12 >= 130 && move.cpLoss >= 150) {
        isUnambiguous = true;
      } else {
        // Support up to 2 co-equal winning moves if line 3 is significantly worse
        const thirdLine = move.evalBefore.lines[2];
        const thirdCp = thirdLine ? (thirdLine.scoreCp ?? 0) * moverSign : topCp - 200;
        if (gap12 <= 50 && topCp - thirdCp >= 150 && move.cpLoss >= 180 && secondLine.pvUci[0]) {
          acceptedMovesUci.push(secondLine.pvUci[0]);
          isUnambiguous = true;
        }
      }
    } else if (move.cpLoss >= 220) {
      isUnambiguous = true;
    }

    if (!isUnambiguous) continue;

    // Build validated PV sequence (up to 5 half-moves: player, opp, player, opp, player)
    const solutionUci: string[] = [];
    const solutionSan: string[] = [];
    const sim = new Chess(move.fenBefore);
    for (const uci of topLine.pvUci.slice(0, 5)) {
      try {
        const from = uci.slice(0, 2) as Square;
        const to = uci.slice(2, 4) as Square;
        const promotion = (uci[4] as PieceSymbol) || undefined;
        const res = sim.move({ from, to, promotion });
        if (!res) break;
        solutionUci.push(uci);
        solutionSan.push(res.san);
      } catch {
        break;
      }
    }

    // Must end on player's move (odd length: 1, 3, or 5)
    while (solutionUci.length > 1 && solutionUci.length % 2 === 0) {
      solutionUci.pop();
      solutionSan.pop();
    }
    if (solutionUci.length === 0) continue;

    const theme = inferPuzzleTheme(move, topMate, topCp);
    const bestFrom = solutionUci[0].slice(0, 2);
    const pieceAtFrom = new Chess(move.fenBefore).get(bestFrom as Square);
    const pieceWord = pieceAtFrom
      ? { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[pieceAtFrom.type]
      : 'piece';

    const hints = [
      `Focus on ${theme.toLowerCase()}. Look for forcing moves (checks, captures, or key defenses).`,
      `Consider moving your ${pieceWord} from ${bestFrom.toUpperCase()}.`,
      `Play ${solutionSan[0]} to ${
        topMate && topMate > 0
          ? `start a forced mate in ${topMate}`
          : theme === 'Defensive Resource'
            ? 'neutralize the threat and hold the position'
            : 'secure the decisive tactical advantage'
      }.`,
    ];

    const prevMove = i > 0 ? moves[i - 1] : undefined;
    const puzzleId = `puz_${game.id}_${move.ply}`;

    puzzles.push({
      id: puzzleId,
      gameId: game.id,
      sourceLabel: `${game.headers.white} vs ${game.headers.black} (Move ${move.moveNumber}${move.color === 'w' ? '.' : '...'})`,
      ply: move.ply,
      fen: move.fenBefore,
      playerColor: move.color,
      opponentLastMove: prevMove
        ? { from: prevMove.from, to: prevMove.to, san: prevMove.san }
        : undefined,
      solutionUci,
      solutionSan,
      acceptedMovesUci: Array.from(new Set(acceptedMovesUci)),
      verifiedDepth: move.evalBefore.depth,
      theme,
      evalGainCp: move.cpLoss,
      mateIn: topMate && topMate > 0 ? topMate : null,
      explanation: `In the game you played ${move.san} (${move.classification}, -${(move.cpLoss / 100).toFixed(1)}). The ${
        theme === 'Defensive Resource' ? 'only saving resource' : 'winning continuation'
      } is ${solutionSan.join(' ')}.`,
      hints,
      status: 'unsolved',
      attempts: 0,
      solvedCount: 0,
      failedCount: 0,
      totalSolveTimeMs: 0,
      easeFactor: 2.5,
      intervalDays: 0,
      repetitions: 0,
      createdAt: Date.now(),
    });
  }

  return puzzles.slice(0, 14);
}

function inferPuzzleTheme(
  move: AnalyzedMove,
  mateIn: number | null,
  bestCpMover: number
): PuzzleTheme {
  if (mateIn !== null && mateIn > 0) return 'Missed Checkmate';
  // Defensive puzzle: position was near-equal or slightly worse before move, best move holds (>= -100cp), played move collapsed
  if (bestCpMover <= 120 && move.cpAfter <= -200 && move.cpLoss >= 180) {
    return 'Defensive Resource';
  }
  if (move.tacticalMotifs.some((m) => m.type === 'Fork')) return 'Fork & Double Attack';
  if (move.tacticalMotifs.some((m) => m.type === 'Hanging Piece' || m.type === 'Missed Capture')) {
    return 'Hanging Piece';
  }
  if (move.classification === 'Blunder') return 'Blunder Punish';
  return 'Winning Tactic';
}

export type AnalyzeFn = (opts: {
  fen: string;
  depth: number;
  multiPV: number;
  signal?: AbortSignal;
}) => Promise<EngineEvaluation>;

/**
 * Verifies an alternative player move at any step of a puzzle using Stockfish,
 * returning whether the move preserves the tactical/defensive objective and the
 * full remaining continuation line (ending on a player move or game-over).
 */
export async function verifyAlternativePuzzleMove(params: {
  fenBefore: string;
  playedUci: string;
  expectedUci: string;
  playerColor: GameRecord['playerPerspective'];
  remainingMovesNeeded: number;
  preVerifiedAccepted?: string[];
  analyzePosition: AnalyzeFn;
  depth?: number;
}): Promise<{
  accepted: boolean;
  continuationUci: string[];
}> {
  const {
    fenBefore,
    playedUci,
    expectedUci,
    playerColor,
    remainingMovesNeeded,
    preVerifiedAccepted,
    analyzePosition,
    depth = 14,
  } = params;

  const sim = new Chess(fenBefore);
  let nextFen: string;
  try {
    const moveRes = sim.move({
      from: playedUci.slice(0, 2) as Square,
      to: playedUci.slice(2, 4) as Square,
      promotion: (playedUci[4] as PieceSymbol) || 'q',
    });
    if (!moveRes) {
      return { accepted: false, continuationUci: [] };
    }
    if (sim.isCheckmate()) {
      return { accepted: true, continuationUci: [playedUci] };
    }
    nextFen = sim.fen();
  } catch {
    return { accepted: false, continuationUci: [] };
  }

  const targetLength = Math.max(1, remainingMovesNeeded);
  const isPreVerified = Boolean(
    playedUci === expectedUci || preVerifiedAccepted?.includes(playedUci)
  );

  const evalBefore = await analyzePosition({
    fen: fenBefore,
    depth,
    multiPV: 3,
  });

  const moverSign = playerColor === 'w' ? 1 : -1;
  const topLine = evalBefore.lines[0];
  const topCp = (topLine?.scoreCp ?? evalBefore.scoreCp ?? 0) * moverSign;
  const rawTopMate = topLine ? topLine.mateIn : evalBefore.mateIn;
  const topMate = rawTopMate !== null ? rawTopMate * moverSign : null;

  const matchedLine = evalBefore.lines.find((l) => l.pvUci[0] === playedUci);
  let altCp = 0;
  let altMate: number | null = null;
  let afterPvUci: string[] = [];

  if (matchedLine) {
    altCp = (matchedLine.scoreCp ?? 0) * moverSign;
    altMate = matchedLine.mateIn !== null ? matchedLine.mateIn * moverSign : null;
    afterPvUci = matchedLine.pvUci.slice(1);
  } else if (sim.isDraw()) {
    altCp = 0;
    altMate = null;
    afterPvUci = [];
  } else {
    const evalAfter = await analyzePosition({
      fen: nextFen,
      depth: Math.max(12, depth - 1),
      multiPV: 1,
    });
    altCp = (evalAfter.scoreCp ?? 0) * moverSign;
    altMate = evalAfter.mateIn !== null ? evalAfter.mateIn * moverSign : null;
    afterPvUci =
      evalAfter.lines[0]?.pvUci ||
      (evalAfter.bestMoveUci ? [evalAfter.bestMoveUci] : []);
  }

  let accepted = isPreVerified;
  if (!accepted) {
    if (altMate !== null && altMate > 0) {
      accepted = true;
    } else if (topMate !== null && topMate > 0) {
      accepted = false;
    } else if (topCp > 120) {
      accepted = topCp - altCp <= 55 && altCp >= 110;
    } else {
      accepted = topCp - altCp <= 50 && altCp >= -100;
    }
  }

  if (!accepted) {
    return { accepted: false, continuationUci: [] };
  }

  const continuationUci: string[] = [playedUci];
  let pvQueue = [...afterPvUci];

  while (continuationUci.length < targetLength && !sim.isGameOver()) {
    if (pvQueue.length === 0) {
      const extEval = await analyzePosition({
        fen: sim.fen(),
        depth: Math.max(12, depth - 2),
        multiPV: 1,
      });
      const extPv =
        extEval.lines[0]?.pvUci ||
        (extEval.bestMoveUci ? [extEval.bestMoveUci] : []);
      if (extPv.length === 0) break;
      pvQueue = [...extPv];
    }

    const nextUci = pvQueue.shift()!;
    try {
      const stepMove = sim.move({
        from: nextUci.slice(0, 2) as Square,
        to: nextUci.slice(2, 4) as Square,
        promotion: (nextUci[4] as PieceSymbol) || undefined,
      });
      if (!stepMove) break;
      continuationUci.push(`${stepMove.from}${stepMove.to}${stepMove.promotion || ''}`);
    } catch {
      break;
    }
  }

  while (continuationUci.length > 1 && continuationUci.length % 2 === 0 && !sim.isGameOver()) {
    continuationUci.pop();
  }

  return { accepted: true, continuationUci };
}

/**
 * Re-verifies a puzzle at higher Stockfish depth across the full multi-move sequence,
 * identifying multiple valid winning moves and rejecting ambiguous positions.
 */
export async function verifyPuzzleWithStockfish(
  puzzle: ChessPuzzle,
  analyzePosition: AnalyzeFn,
  depth = 18
): Promise<{
  valid: boolean;
  ambiguous: boolean;
  puzzle: ChessPuzzle;
}> {
  const targetDepth = puzzle.evalGainCp >= 300 || puzzle.mateIn ? Math.max(20, depth + 2) : Math.max(16, depth);
  const evalRoot = await analyzePosition({
    fen: puzzle.fen,
    depth: targetDepth,
    multiPV: 3,
  });

  if (evalRoot.lines.length === 0 || !evalRoot.bestMoveUci) {
    return { valid: false, ambiguous: false, puzzle };
  }

  const moverSign = puzzle.playerColor === 'w' ? 1 : -1;
  const topLine = evalRoot.lines[0];
  const topCp = (topLine.scoreCp ?? 0) * moverSign;
  const topMate = topLine.mateIn !== null ? topLine.mateIn * moverSign : null;

  // Collect all co-optimal / clearly winning first moves
  const accepted: string[] = [evalRoot.bestMoveUci];
  for (const line of evalRoot.lines.slice(1)) {
    const uci = line.pvUci[0];
    if (!uci) continue;
    const altCp = (line.scoreCp ?? 0) * moverSign;
    const altMate = line.mateIn !== null ? line.mateIn * moverSign : null;
    if (topMate !== null && topMate > 0) {
      if (altMate !== null && altMate > 0) accepted.push(uci);
    } else if (topCp - altCp <= 45 && altCp >= 120) {
      accepted.push(uci);
    }
  }

  // If all 3 top lines are winning by huge margins and none is mate, position is ambiguous
  const thirdLine = evalRoot.lines[2];
  const thirdCp = thirdLine ? (thirdLine.scoreCp ?? 0) * moverSign : topCp - 300;
  const ambiguous = accepted.length >= 3 && topMate === null && topCp - thirdCp < 80;
  if (ambiguous) {
    return { valid: false, ambiguous: true, puzzle };
  }

  // Verify every move in the full solution sequence along top PV
  const verifiedUci: string[] = [];
  const verifiedSan: string[] = [];
  const sim = new Chess(puzzle.fen);

  for (let step = 0; step < Math.min(5, topLine.pvUci.length); step++) {
    let nextUci = topLine.pvUci[step];
    // Re-check deep continuation steps after opponent replies when line is shorter
    if (step >= 2 && step % 2 === 0 && verifiedUci.length === step) {
      const subEval = await analyzePosition({
        fen: sim.fen(),
        depth: Math.max(14, targetDepth - 2),
        multiPV: 1,
      });
      if (subEval.bestMoveUci) nextUci = subEval.bestMoveUci;
    }

    try {
      const moveObj = sim.move({
        from: nextUci.slice(0, 2) as Square,
        to: nextUci.slice(2, 4) as Square,
        promotion: (nextUci[4] as PieceSymbol) || undefined,
      });
      if (!moveObj) break;
      verifiedUci.push(`${moveObj.from}${moveObj.to}${moveObj.promotion || ''}`);
      verifiedSan.push(moveObj.san);
      if (sim.isCheckmate()) break;
    } catch {
      break;
    }
  }

  while (verifiedUci.length > 1 && verifiedUci.length % 2 === 0) {
    verifiedUci.pop();
    verifiedSan.pop();
  }

  if (verifiedUci.length === 0) {
    return { valid: false, ambiguous: false, puzzle };
  }

  const updated: ChessPuzzle = {
    ...puzzle,
    solutionUci: verifiedUci,
    solutionSan: verifiedSan,
    acceptedMovesUci: Array.from(new Set(accepted)),
    verifiedDepth: evalRoot.depth,
    mateIn: topMate && topMate > 0 ? topMate : puzzle.mateIn,
  };

  return { valid: true, ambiguous: false, puzzle: updated };
}

export function validatePuzzleMove(
  fen: string,
  moveFrom: string,
  moveTo: string,
  promotion: PieceSymbol = 'q',
  expectedUci: string,
  acceptedMovesUci?: string[]
): {
  validChessMove: boolean;
  isSolution: boolean;
  isAlternativeSolution: boolean;
  san: string | null;
  nextFen: string | null;
  uci: string;
} {
  try {
    const chess = new Chess(fen);
    const attempt = chess.move({
      from: moveFrom as Square,
      to: moveTo as Square,
      promotion,
    });
    if (!attempt) {
      return {
        validChessMove: false,
        isSolution: false,
        isAlternativeSolution: false,
        san: null,
        nextFen: null,
        uci: '',
      };
    }
    const uci = `${attempt.from}${attempt.to}${attempt.promotion || ''}`;
    const matchesPrimary = uci === expectedUci || chess.isCheckmate();
    const matchesAlt = Boolean(!matchesPrimary && acceptedMovesUci?.includes(uci));
    return {
      validChessMove: true,
      isSolution: matchesPrimary || matchesAlt,
      isAlternativeSolution: matchesAlt,
      san: attempt.san,
      nextFen: chess.fen(),
      uci,
    };
  } catch {
    return {
      validChessMove: false,
      isSolution: false,
      isAlternativeSolution: false,
      san: null,
      nextFen: null,
      uci: '',
    };
  }
}

/**
 * Updates puzzle stats and SM-2 spaced repetition schedule after a solve attempt.
 */
export function recordPuzzleAttempt(
  puzzle: ChessPuzzle,
  solved: boolean,
  solveTimeMs: number,
  now = Date.now()
): ChessPuzzle {
  const safeTime = Math.max(0, Math.round(solveTimeMs));
  const prevEase = puzzle.easeFactor ?? 2.5;
  const prevInterval = puzzle.intervalDays ?? 0;
  const prevReps = puzzle.repetitions ?? 0;

  // SM-2 quality rating [0..5]
  const quality = solved ? (safeTime <= 12000 ? 5 : safeTime <= 35000 ? 4 : 3) : 1;

  let nextReps = prevReps;
  let nextInterval = prevInterval;
  if (solved) {
    if (prevReps === 0) nextInterval = 1;
    else if (prevReps === 1) nextInterval = 6;
    else nextInterval = Math.max(1, Math.round(prevInterval * prevEase));
    nextReps = prevReps + 1;
  } else {
    nextReps = 0;
    nextInterval = 1;
  }

  const nextEase = Math.max(
    1.3,
    Number((prevEase + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))).toFixed(2))
  );

  // Schedule due in 10 minutes on miss so user can reinforce, or nextInterval days on solve
  const nextReviewAt = solved ? now + nextInterval * 86400000 : now + 10 * 60 * 1000;

  const entry: PuzzleAttemptRecord = {
    timestamp: now,
    solved,
    solveTimeMs: safeTime,
  };
  const history = [...(puzzle.solveHistory || []), entry].slice(-50);

  const solvedCount = (puzzle.solvedCount ?? 0) + (solved ? 1 : 0);
  const failedCount = (puzzle.failedCount ?? 0) + (solved ? 0 : 1);
  const totalSolveTimeMs = (puzzle.totalSolveTimeMs ?? 0) + safeTime;
  const bestSolveTimeMs =
    solved && (puzzle.bestSolveTimeMs === undefined || safeTime < puzzle.bestSolveTimeMs)
      ? safeTime
      : puzzle.bestSolveTimeMs;

  return {
    ...puzzle,
    attempts: puzzle.attempts + 1,
    solvedCount,
    failedCount,
    totalSolveTimeMs,
    bestSolveTimeMs,
    lastSolveTimeMs: safeTime,
    solveHistory: history,
    easeFactor: nextEase,
    intervalDays: nextInterval,
    repetitions: nextReps,
    nextReviewAt,
    status: solved ? 'solved' : puzzle.status === 'solved' ? 'solved' : 'failed',
    lastPracticedAt: now,
  };
}

export function isPuzzleDue(puzzle: ChessPuzzle, now = Date.now()): boolean {
  if (puzzle.status !== 'solved') return true;
  if (!puzzle.nextReviewAt) return true;
  return puzzle.nextReviewAt <= now;
}

export interface PuzzleAnalyticsSummary {
  total: number;
  solvedCount: number;
  dueCount: number;
  totalAttempts: number;
  successRatePct: number;
  avgSolveTimeMs: number;
  failedThemes: Array<{
    theme: PuzzleTheme;
    failures: number;
    attempts: number;
    failRatePct: number;
  }>;
  repeatedMistakePuzzles: ChessPuzzle[];
  improvementOverTime: {
    olderSuccessPct: number | null;
    recentSuccessPct: number | null;
    olderAvgMs: number | null;
    recentAvgMs: number | null;
  };
}

export function computePuzzleAnalytics(
  puzzles: ChessPuzzle[],
  now = Date.now()
): PuzzleAnalyticsSummary {
  const solvedCount = puzzles.filter((p) => p.status === 'solved').length;
  const dueCount = puzzles.filter((p) => isPuzzleDue(p, now)).length;

  let totalAttempts = 0;
  let totalWins = 0;
  let totalTime = 0;
  const themeMap = new Map<PuzzleTheme, { failures: number; attempts: number }>();
  const allEvents: PuzzleAttemptRecord[] = [];

  for (const p of puzzles) {
    const history = p.solveHistory || [];
    const attempts = history.length > 0 ? history.length : p.attempts;
    const wins =
      history.length > 0
        ? history.filter((h) => h.solved).length
        : p.solvedCount ?? (p.status === 'solved' ? 1 : 0);
    const failures =
      history.length > 0
        ? history.filter((h) => !h.solved).length
        : p.failedCount ?? (p.status === 'failed' ? Math.max(1, attempts) : 0);

    totalAttempts += attempts;
    totalWins += wins;
    totalTime += p.totalSolveTimeMs ?? 0;

    if (attempts > 0) {
      const curr = themeMap.get(p.theme) || { failures: 0, attempts: 0 };
      curr.attempts += attempts;
      curr.failures += failures;
      themeMap.set(p.theme, curr);
    }

    for (const ev of history) {
      allEvents.push(ev);
    }
  }

  allEvents.sort((a, b) => a.timestamp - b.timestamp);
  let olderSuccessPct: number | null = null;
  let recentSuccessPct: number | null = null;
  let olderAvgMs: number | null = null;
  let recentAvgMs: number | null = null;

  if (allEvents.length >= 4) {
    const mid = Math.floor(allEvents.length / 2);
    const older = allEvents.slice(0, mid);
    const recent = allEvents.slice(mid);
    olderSuccessPct = Math.round(
      (older.filter((e) => e.solved).length / older.length) * 100
    );
    recentSuccessPct = Math.round(
      (recent.filter((e) => e.solved).length / recent.length) * 100
    );
    olderAvgMs = Math.round(
      older.reduce((acc, e) => acc + e.solveTimeMs, 0) / older.length
    );
    recentAvgMs = Math.round(
      recent.reduce((acc, e) => acc + e.solveTimeMs, 0) / recent.length
    );
  }

  const failedThemes = Array.from(themeMap.entries())
    .filter(([, v]) => v.failures > 0)
    .map(([theme, v]) => ({
      theme,
      failures: v.failures,
      attempts: v.attempts,
      failRatePct: Math.round((v.failures / Math.max(1, v.attempts)) * 100),
    }))
    .sort((a, b) => b.failures - a.failures || b.failRatePct - a.failRatePct);

  const repeatedMistakePuzzles = puzzles.filter(
    (p) => (p.failedCount ?? 0) >= 2 || (p.status === 'failed' && p.attempts >= 2)
  );

  return {
    total: puzzles.length,
    solvedCount,
    dueCount,
    totalAttempts,
    successRatePct: totalAttempts > 0 ? Math.round((totalWins / totalAttempts) * 100) : 0,
    avgSolveTimeMs: totalAttempts > 0 ? Math.round(totalTime / totalAttempts) : 0,
    failedThemes,
    repeatedMistakePuzzles,
    improvementOverTime: {
      olderSuccessPct,
      recentSuccessPct,
      olderAvgMs,
      recentAvgMs,
    },
  };
}

export function getSanFromUci(fen: string, uci: string): string {
  return uciToSan(fen, uci) || uci;
}
