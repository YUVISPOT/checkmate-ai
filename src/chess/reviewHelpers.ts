import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { evalToWinPercent, formatEval } from './classification';
import type {
  AnalyzedMove,
  EngineEvaluation,
  GameRecord,
  MoveClassification,
  PieceColor,
  TacticalMotifType,
} from './types';

export interface CapturedPiecesResult {
  /** Black pieces captured by White, ordered Q, R, B, N, P */
  capturedByWhite: PieceSymbol[];
  /** White pieces captured by Black, ordered Q, R, B, N, P */
  capturedByBlack: PieceSymbol[];
  /** Material difference in pawns (positive = White ahead, negative = Black ahead) */
  materialDiff: number;
}

const STARTING_COUNTS: Record<Exclude<PieceSymbol, 'k'>, number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_ORDER: Array<Exclude<PieceSymbol, 'k'>> = ['q', 'r', 'b', 'n', 'p'];

const PIECE_PAWN_VALUES: Record<Exclude<PieceSymbol, 'k'>, number> = {
  q: 9,
  r: 5,
  b: 3,
  n: 3,
  p: 1,
};

export function computeCapturedPieces(fen: string): CapturedPiecesResult {
  const onBoardW: Record<Exclude<PieceSymbol, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  const onBoardB: Record<Exclude<PieceSymbol, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };

  try {
    const chess = new Chess(fen);
    for (const row of chess.board()) {
      for (const cell of row) {
        if (!cell || cell.type === 'k') continue;
        if (cell.color === 'w') onBoardW[cell.type]++;
        else onBoardB[cell.type]++;
      }
    }
  } catch {
    return { capturedByWhite: [], capturedByBlack: [], materialDiff: 0 };
  }

  const capturedByWhite: PieceSymbol[] = [];
  const capturedByBlack: PieceSymbol[] = [];
  let whiteMaterial = 0;
  let blackMaterial = 0;

  for (const type of PIECE_ORDER) {
    whiteMaterial += onBoardW[type] * PIECE_PAWN_VALUES[type];
    blackMaterial += onBoardB[type] * PIECE_PAWN_VALUES[type];

    const missingBlack = Math.max(0, STARTING_COUNTS[type] - onBoardB[type]);
    for (let i = 0; i < missingBlack; i++) {
      capturedByWhite.push(type);
    }

    const missingWhite = Math.max(0, STARTING_COUNTS[type] - onBoardW[type]);
    for (let i = 0; i < missingWhite; i++) {
      capturedByBlack.push(type);
    }
  }

  return {
    capturedByWhite,
    capturedByBlack,
    materialDiff: whiteMaterial - blackMaterial,
  };
}

export function isKeyMomentClassification(c: MoveClassification): boolean {
  return (
    c === 'Brilliant' ||
    c === 'Great' ||
    c === 'Inaccuracy' ||
    c === 'Mistake' ||
    c === 'Blunder' ||
    c === 'Missed Win'
  );
}

export const CRITICAL_MOMENT_CLASSIFICATIONS: ReadonlySet<MoveClassification> = new Set([
  'Brilliant',
  'Great',
  'Mistake',
  'Blunder',
  'Missed Win',
]);

export function isCriticalMomentClassification(c: MoveClassification): boolean {
  return CRITICAL_MOMENT_CLASSIFICATIONS.has(c);
}

export function isMistakeReviewClassification(c: MoveClassification): boolean {
  return c === 'Mistake' || c === 'Blunder' || c === 'Missed Win';
}

export function extractCriticalMoments(moves: AnalyzedMove[]): AnalyzedMove[] {
  return moves.filter((m) => isCriticalMomentClassification(m.classification));
}

export function isRetryableClassification(c: MoveClassification): boolean {
  return c === 'Inaccuracy' || c === 'Mistake' || c === 'Blunder' || c === 'Missed Win';
}

export interface TurningPoint {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  san: string;
  bestMoveSan: string;
  classification: MoveClassification;
  winPctLoss: number;
  cpLoss: number;
  evalAfterLabel: string;
  impactScore: number;
  summary: string;
}

export function extractKeyTurningPoints(moves: AnalyzedMove[], limit = 4): TurningPoint[] {
  const candidates = moves
    .filter((m) => isKeyMomentClassification(m.classification))
    .map((m) => {
      const bonus =
        m.classification === 'Blunder'
          ? 30
          : m.classification === 'Missed Win'
            ? 28
            : m.classification === 'Brilliant'
              ? 24
              : m.classification === 'Great'
                ? 18
                : m.classification === 'Mistake'
                  ? 12
                  : 0;
      const impactScore = m.winPctLoss + bonus;
      const moveLabel = `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`;
      const summary =
        m.classification === 'Brilliant' || m.classification === 'Great'
          ? `${moveLabel} (${m.classification}) seized momentum`
          : `${moveLabel} (${m.classification}) — best was ${m.bestMoveSan}`;
      return {
        ply: m.ply,
        moveNumber: m.moveNumber,
        color: m.color,
        san: m.san,
        bestMoveSan: m.bestMoveSan,
        classification: m.classification,
        winPctLoss: Number(m.winPctLoss.toFixed(1)),
        cpLoss: m.cpLoss,
        evalAfterLabel: formatEval(m.evalAfter.scoreCp, m.evalAfter.mateIn),
        impactScore,
        summary,
      };
    });

  return candidates
    .sort((a, b) => b.impactScore - a.impactScore || a.ply - b.ply)
    .slice(0, limit)
    .sort((a, b) => a.ply - b.ply);
}

export interface FollowUpStep {
  stepIndex: number;
  fen: string;
  san: string;
  uci: string;
  from: string;
  to: string;
  color: PieceColor;
  moveNumber: number;
}

export function buildFollowUpSequence(
  startFen: string,
  pvUci: string[],
  maxPlies = 6
): FollowUpStep[] {
  const steps: FollowUpStep[] = [];
  if (!startFen || !Array.isArray(pvUci) || pvUci.length === 0) return steps;

  let chess: Chess;
  try {
    chess = new Chess(startFen);
  } catch {
    return steps;
  }

  for (let i = 0; i < Math.min(maxPlies, pvUci.length); i++) {
    const uci = pvUci[i];
    if (!uci || uci.length < 4) break;
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promotion = uci.length > 4 ? (uci[4] as PieceSymbol) : undefined;
    const moveNumber = chess.moveNumber();
    try {
      const res = chess.move({ from, to, promotion: promotion || 'q' });
      if (!res) break;
      steps.push({
        stepIndex: i + 1,
        fen: chess.fen(),
        san: res.san,
        uci: `${res.from}${res.to}${res.promotion || ''}`,
        from: res.from,
        to: res.to,
        color: res.color,
        moveNumber,
      });
    } catch {
      break;
    }
  }

  return steps;
}

const PIECE_WORDS: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function buildRetryHints(move: AnalyzedMove): [string, string] {
  const bestFrom = move.bestMoveUci.slice(0, 2) as Square;
  let pieceWord = 'piece';
  try {
    const c = new Chess(move.fenBefore);
    const piece = c.get(bestFrom);
    if (piece) pieceWord = PIECE_WORDS[piece.type];
  } catch {
    // fallback to generic piece label
  }

  const primaryMotif = move.tacticalMotifs[0]?.type;
  const motifClue = primaryMotif
    ? `Watch for ${primaryMotif.toLowerCase()} opportunities.`
    : move.classification === 'Missed Win'
      ? 'Look for a forcing check, capture, or decisive breakthrough.'
      : move.phase === 'endgame'
        ? 'Focus on king activity, pawn promotion, or piece coordination.'
        : 'Scan for undefended pieces, checks, and stronger piece activity.';

  const hint1 = `Consider activating your ${pieceWord}. ${motifClue}`;
  const hint2 = bestFrom
    ? `Look closely at the ${pieceWord} on ${bestFrom.toUpperCase()} — it has a stronger move.`
    : `Find the strongest move with your ${pieceWord}.`;

  return [hint1, hint2];
}

export interface RetryEvaluationResult {
  status: 'best' | 'acceptable' | 'incorrect';
  feedback: string;
  solved: boolean;
  cpLoss?: number;
  refutationPvUci?: string[];
}

export function evaluateRetryAttempt(params: {
  move: AnalyzedMove;
  attemptUci: string;
  attemptSan: string;
}): RetryEvaluationResult {
  const { move, attemptUci, attemptSan } = params;

  if (attemptUci === move.bestMoveUci) {
    return {
      status: 'best',
      feedback: `Excellent! ${attemptSan} is the engine's top move (${formatEval(move.evalBefore.scoreCp, move.evalBefore.mateIn)}).`,
      solved: true,
      cpLoss: 0,
    };
  }

  const moverSign = move.color === 'w' ? 1 : -1;
  const topLine = move.evalBefore.lines[0];
  const topCpMover = topLine
    ? topLine.mateIn !== null
      ? topLine.mateIn * moverSign > 0
        ? 1000
        : -1000
      : Math.max(-1000, Math.min(1000, (topLine.scoreCp ?? 0) * moverSign))
    : Math.max(-1000, Math.min(1000, move.cpBefore));

  const matchingAlt = move.evalBefore.lines.find((line) => line.pvUci[0] === attemptUci);
  if (matchingAlt) {
    const altCpMover =
      matchingAlt.mateIn !== null
        ? matchingAlt.mateIn * moverSign > 0
          ? 1000
          : -1000
        : Math.max(-1000, Math.min(1000, (matchingAlt.scoreCp ?? 0) * moverSign));
    const cpGap = Math.max(0, Math.round(topCpMover - altCpMover));
    if (cpGap <= 25) {
      return {
        status: 'acceptable',
        feedback: `Good find! ${attemptSan} is within ${cpGap} cp of the best move (${move.bestMoveSan}).`,
        solved: true,
        cpLoss: cpGap,
      };
    }
  }

  if (attemptUci === move.uci) {
    return {
      status: 'incorrect',
      feedback: `${attemptSan} was the move played in the game (${move.classification}). Find a better move!`,
      solved: false,
      cpLoss: move.cpLoss,
    };
  }

  return {
    status: 'incorrect',
    feedback: `Not quite — ${attemptSan} doesn't solve the position. Try another candidate move or use a hint.`,
    solved: false,
  };
}

export type RetryAnalyzeFn = (opts: {
  fen: string;
  depth: number;
  multiPV: number;
  signal?: AbortSignal;
  useCache?: boolean;
}) => Promise<EngineEvaluation>;

/**
 * Verifies any legal move played during Retry / Guided Review against live Stockfish.
 * Accepts the move if it matches the best move, delivers checkmate, or loses <= 25 centipawns.
 */
export async function verifyRetryMoveWithStockfish(params: {
  move: AnalyzedMove;
  attemptUci: string;
  attemptSan: string;
  fenAfterAttempt: string;
  analyzePosition: RetryAnalyzeFn;
  depth?: number;
  signal?: AbortSignal;
}): Promise<RetryEvaluationResult> {
  const { move, attemptUci, attemptSan, fenAfterAttempt, analyzePosition, depth = 14, signal } = params;

  if (attemptUci === move.bestMoveUci) {
    return {
      status: 'best',
      feedback: `Excellent! ${attemptSan} is Stockfish's top move (${formatEval(move.evalBefore.scoreCp, move.evalBefore.mateIn)}).`,
      solved: true,
      cpLoss: 0,
    };
  }

  if (attemptUci === move.uci) {
    return {
      status: 'incorrect',
      feedback: `${attemptSan} was the move played in the game (${move.classification}, -${move.cpLoss} cp). Find a better move!`,
      solved: false,
      cpLoss: move.cpLoss,
      refutationPvUci: move.evalAfter.lines[0]?.pvUci,
    };
  }

  try {
    const afterChess = new Chess(fenAfterAttempt);
    if (afterChess.isCheckmate()) {
      return {
        status: 'best',
        feedback: `Checkmate! ${attemptSan} wins immediately.`,
        solved: true,
        cpLoss: 0,
      };
    }
  } catch {
    return {
      status: 'incorrect',
      feedback: `Invalid position after ${attemptSan}.`,
      solved: false,
    };
  }

  const moverSign = move.color === 'w' ? 1 : -1;
  const mateBeforeMover =
    move.evalBefore.mateIn !== null ? move.evalBefore.mateIn * moverSign : null;
  const clampedBefore =
    mateBeforeMover !== null
      ? mateBeforeMover > 0
        ? 1000
        : -1000
      : Math.max(-1000, Math.min(1000, move.evalBefore.scoreCp * moverSign));

  const evalAfter = await analyzePosition({
    fen: fenAfterAttempt,
    depth: Math.max(12, Math.min(16, depth)),
    multiPV: 1,
    signal,
    useCache: true,
  });

  const mateAfterMover = evalAfter.mateIn !== null ? evalAfter.mateIn * moverSign : null;
  const clampedAfter =
    mateAfterMover !== null
      ? mateAfterMover > 0
        ? 1000
        : -1000
      : Math.max(-1000, Math.min(1000, evalAfter.scoreCp * moverSign));

  const cpLoss = Math.max(0, Math.round(clampedBefore - clampedAfter));

  if (cpLoss <= 25) {
    return {
      status: cpLoss === 0 ? 'best' : 'acceptable',
      feedback: `Accepted! ${attemptSan} loses only ${cpLoss} cp (≤ 25 cp threshold). Top engine choice was ${move.bestMoveSan}.`,
      solved: true,
      cpLoss,
    };
  }

  const refutationSan = evalAfter.lines[0]?.pvSan.slice(0, 3).join(' ') || evalAfter.bestMoveSan;
  return {
    status: 'incorrect',
    feedback: `${attemptSan} loses ${cpLoss} cp${refutationSan ? ` (opponent plays ${refutationSan})` : ''}. Find a move within 25 cp of best.`,
    solved: false,
    cpLoss,
    refutationPvUci: evalAfter.lines[0]?.pvUci,
  };
}

export interface RecurringWeaknessDrill {
  id: string;
  title: string;
  categoryLabel: string;
  count: number;
  description: string;
  drillMoves: AnalyzedMove[];
}

function makeSyntheticDrillMove(params: {
  idSeed: number;
  fenBefore: string;
  bestMoveUci: string;
  playedUci: string;
  classification: MoveClassification;
  motifType: TacticalMotifType;
  motifDescription: string;
  phase: AnalyzedMove['phase'];
  pvRestUci?: string[];
}): AnalyzedMove | null {
  try {
    const before = new Chess(params.fenBefore);
    const color = before.turn();
    const moveNumber = before.moveNumber();
    const bestCheck = new Chess(params.fenBefore).move({
      from: params.bestMoveUci.slice(0, 2) as Square,
      to: params.bestMoveUci.slice(2, 4) as Square,
      promotion: (params.bestMoveUci[4] as PieceSymbol) || 'q',
    });
    const playedCheck = before.move({
      from: params.playedUci.slice(0, 2) as Square,
      to: params.playedUci.slice(2, 4) as Square,
      promotion: (params.playedUci[4] as PieceSymbol) || 'q',
    });
    if (!bestCheck || !playedCheck) return null;

    const fullPvUci = [params.bestMoveUci, ...(params.pvRestUci || [])];
    const fullPvSan: string[] = [];
    const simPv = new Chess(params.fenBefore);
    for (const u of fullPvUci) {
      const m = simPv.move({
        from: u.slice(0, 2) as Square,
        to: u.slice(2, 4) as Square,
        promotion: (u[4] as PieceSymbol) || 'q',
      });
      if (!m) break;
      fullPvSan.push(m.san);
    }

    const fenAfter = before.fen();
    const moverSign = color === 'w' ? 1 : -1;
    const scoreCpBefore = 240 * moverSign;
    const scoreCpAfter = -180 * moverSign;

    const evalBefore: EngineEvaluation = {
      fen: params.fenBefore,
      depth: 16,
      nodes: 10000,
      nps: 50000,
      bestMoveUci: params.bestMoveUci,
      bestMoveSan: bestCheck.san,
      scoreCp: scoreCpBefore,
      mateIn: null,
      lines: [
        {
          multipv: 1,
          depth: 16,
          nodes: 10000,
          nps: 50000,
          scoreCp: scoreCpBefore,
          mateIn: null,
          pvUci: fullPvUci,
          pvSan: fullPvSan,
        },
      ],
      engineName: 'Stockfish 19 WASM',
      timestamp: 0,
    };

    const evalAfter: EngineEvaluation = {
      fen: fenAfter,
      depth: 16,
      nodes: 10000,
      nps: 50000,
      bestMoveUci: '',
      bestMoveSan: '',
      scoreCp: scoreCpAfter,
      mateIn: null,
      lines: [],
      engineName: 'Stockfish 19 WASM',
      timestamp: 0,
    };

    return {
      ply: 900 + params.idSeed,
      moveNumber,
      color,
      san: playedCheck.san,
      uci: params.playedUci,
      from: playedCheck.from,
      to: playedCheck.to,
      fenBefore: params.fenBefore,
      fenAfter,
      evalBefore,
      evalAfter,
      bestMoveUci: params.bestMoveUci,
      bestMoveSan: bestCheck.san,
      cpBefore: 240,
      cpAfter: -180,
      cpLoss: 420,
      winPctBefore: 72,
      winPctAfter: 30,
      winPctLoss: 42,
      accuracy: 25,
      classification: params.classification,
      isBook: false,
      isCapture: Boolean(playedCheck.captured),
      isCheck: before.inCheck(),
      isCheckmate: before.isCheckmate(),
      phase: params.phase,
      materialBefore: { white: 39, black: 39, diff: 0 },
      materialAfter: { white: 39, black: 39, diff: 0 },
      tacticalMotifs: [
        {
          type: params.motifType,
          description: params.motifDescription,
          squares: [params.bestMoveUci.slice(2, 4)],
          severity: 'warning',
        },
      ],
      shortExplanation: params.motifDescription,
      suggestedImprovement: `Play ${bestCheck.san} instead.`,
    };
  } catch {
    return null;
  }
}

const FALLBACK_DRILL_SPECS: Record<
  string,
  {
    title: string;
    categoryLabel: string;
    description: string;
    fenBefore: string;
    bestMoveUci: string;
    playedUci: string;
    classification: MoveClassification;
    motifType: TacticalMotifType;
    motifDescription: string;
    phase: AnalyzedMove['phase'];
    pvRestUci?: string[];
  }
> = {
  'Hanging Piece': {
    title: 'Hanging Pieces & Loose Targets',
    categoryLabel: 'Tactic',
    description: 'Spot undefended pieces and verify every piece is protected before moving.',
    fenBefore: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 5',
    bestMoveUci: 'd7d6',
    playedUci: 'c6a5',
    classification: 'Mistake',
    motifType: 'Hanging Piece',
    motifDescription: 'Leaving central pawns/pieces poorly coordinated creates tactical targets.',
    phase: 'opening',
  },
  Fork: {
    title: 'Forks & Double Attacks',
    categoryLabel: 'Tactic',
    description: 'Look for knight and queen checks or central breaks attacking two pieces at once.',
    fenBefore: 'r1bq1rk1/pppp1ppp/2n5/2b1p3/4P3/2NP1N2/PPP2PPP/R1BQKB1R w KQ - 0 7',
    bestMoveUci: 'f3e5',
    playedUci: 'c1e3',
    classification: 'Missed Win',
    motifType: 'Fork',
    motifDescription: 'Nxe5 followed by d4 forks Black’s minor pieces in the center.',
    phase: 'opening',
    pvRestUci: ['c6e5', 'd3d4'],
  },
  'Back Rank Weakness': {
    title: 'Back-Rank Safety & Luft',
    categoryLabel: 'King Safety',
    description: 'Create escape squares for your king and spot back-rank mate threats.',
    fenBefore: '3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1',
    bestMoveUci: 'd1d8',
    playedUci: 'g1f1',
    classification: 'Missed Win',
    motifType: 'Back Rank Weakness',
    motifDescription: 'Rxd8# exploits the unguarded back rank.',
    phase: 'endgame',
  },
  Endgame: {
    title: 'Endgame Technique & Conversion',
    categoryLabel: 'Endgame',
    description: 'Activate your king and calculate pawn breakthroughs accurately in the endgame.',
    fenBefore: '8/5pk1/6p1/4P3/5K2/8/6PP/8 w - - 0 1',
    bestMoveUci: 'f4e4',
    playedUci: 'g2g4',
    classification: 'Mistake',
    motifType: 'Hanging Piece',
    motifDescription: 'Centralizing the king keeps control of key squares.',
    phase: 'endgame',
  },
  Middlegame: {
    title: 'Middlegame Calculation',
    categoryLabel: 'Calculation',
    description: 'Check opponent forcing replies before committing to sharp middlegame moves.',
    fenBefore: 'r2q1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/2KR1B1R w - - 0 10',
    bestMoveUci: 'g2g4',
    playedUci: 'f1c4',
    classification: 'Mistake',
    motifType: 'Discovered Attack',
    motifDescription: 'Maintaining central control before launching flank play.',
    phase: 'middlegame',
  },
  Opening: {
    title: 'Opening Principles & Development',
    categoryLabel: 'Opening',
    description: 'Develop minor pieces rapidly, fight for the center, and castle early.',
    fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
    bestMoveUci: 'f1b5',
    playedUci: 'd2d3',
    classification: 'Mistake',
    motifType: 'Pin',
    motifDescription: 'Active development fights for central control immediately.',
    phase: 'opening',
  },
};

const MOTIF_TITLES: Record<string, { title: string; description: string }> = {
  'Hanging Piece': {
    title: 'Hanging Pieces & Undefended Targets',
    description: 'Leaving pieces undefended or overlooking loose opponent pieces.',
  },
  Fork: {
    title: 'Forks & Double Attacks',
    description: 'Missing or allowing simultaneous attacks on two valuable pieces.',
  },
  Pin: {
    title: 'Pins Along Files & Diagonals',
    description: 'Allowing pieces to get pinned to higher-value pieces or missing pins.',
  },
  Skewer: {
    title: 'Skewers & Line Tactics',
    description: 'Missing or allowing long-range line tactics through aligned pieces.',
  },
  'Discovered Attack': {
    title: 'Discovered Attacks',
    description: 'Overlooking hidden line openers when moving a piece away.',
  },
  'Missed Capture': {
    title: 'Missed Captures & Free Material',
    description: 'Passing up winning material captures verified by Stockfish.',
  },
  'Checkmate Threat': {
    title: 'King Safety & Mate Threats',
    description: 'Leaving the king exposed to forced mating nets.',
  },
  'Missed Mate': {
    title: 'Missed Forced Checkmates',
    description: 'Missing forcing checkmate sequences in winning positions.',
  },
  'Back Rank Weakness': {
    title: 'Back-Rank Vulnerability',
    description: 'Allowing back-rank mating threats due to lack of escape squares.',
  },
  'Material Sacrifice': {
    title: 'Tactical Sacrifices',
    description: 'Evaluating forcing sacrifices and defensive counter-sacrifices.',
  },
};

/**
 * Computes the top 3 recurring weaknesses from the reviewed game (enriched by
 * any other analyzed games in history) and attaches playable drill positions for each.
 */
export function computeTopRecurringWeaknesses(
  currentGame: GameRecord,
  allGames: GameRecord[] = []
): RecurringWeaknessDrill[] {
  type Bucket = {
    key: string;
    title: string;
    categoryLabel: string;
    description: string;
    score: number;
    count: number;
    currentMoves: AnalyzedMove[];
    historyMoves: AnalyzedMove[];
  };

  const buckets = new Map<string, Bucket>();

  const addOccurrence = (
    key: string,
    title: string,
    categoryLabel: string,
    description: string,
    move: AnalyzedMove,
    isCurrentGame: boolean
  ) => {
    const existing = buckets.get(key) || {
      key,
      title,
      categoryLabel,
      description,
      score: 0,
      count: 0,
      currentMoves: [],
      historyMoves: [],
    };
    existing.count += 1;
    existing.score += isCurrentGame ? 4 : 1;
    if (isCurrentGame) {
      if (!existing.currentMoves.some((m) => m.ply === move.ply)) {
        existing.currentMoves.push(move);
      }
    } else if (existing.historyMoves.length < 4) {
      existing.historyMoves.push(move);
    }
    buckets.set(key, existing);
  };

  const ingestGame = (g: GameRecord, isCurrent: boolean) => {
    if (!g.analysis) return;
    const errorMoves = g.analysis.moves.filter(
      (m) =>
        isMistakeReviewClassification(m.classification) ||
        (isCurrent && m.classification === 'Inaccuracy')
    );

    for (const m of errorMoves) {
      if (!isCurrent && m.color !== g.playerPerspective) continue;

      if (m.tacticalMotifs.length > 0) {
        for (const motif of m.tacticalMotifs) {
          const meta = MOTIF_TITLES[motif.type] || {
            title: motif.type,
            description: motif.description,
          };
          addOccurrence(
            motif.type,
            meta.title,
            'Tactic',
            meta.description,
            m,
            isCurrent
          );
        }
      } else if (m.classification === 'Missed Win') {
        addOccurrence(
          'Missed Win',
          'Converting Winning Positions',
          'Conversion',
          'Failing to find the forcing continuation when holding a winning edge.',
          m,
          isCurrent
        );
      } else if (m.phase === 'opening') {
        addOccurrence(
          'Opening',
          'Opening Principles & Development',
          'Opening',
          'Early inaccuracies or mistakes leaving theory or weakening the center.',
          m,
          isCurrent
        );
      } else if (m.phase === 'endgame') {
        addOccurrence(
          'Endgame',
          'Endgame Technique & Conversion',
          'Endgame',
          'Evaluation drops during king-and-pawn or reduced-material endgames.',
          m,
          isCurrent
        );
      } else {
        addOccurrence(
          'Middlegame',
          'Middlegame Calculation',
          'Calculation',
          'Strategic or calculation errors in complex middlegame positions.',
          m,
          isCurrent
        );
      }
    }
  };

  ingestGame(currentGame, true);
  for (const g of allGames) {
    if (g.id !== currentGame.id) {
      ingestGame(g, false);
    }
  }

  const ranked = Array.from(buckets.values())
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, 3);

  const results: RecurringWeaknessDrill[] = ranked.map((b) => {
    const drillMoves = [...b.currentMoves, ...b.historyMoves]
      .filter((m) => isRetryableClassification(m.classification) && Boolean(m.bestMoveUci))
      .slice(0, 4);

    if (drillMoves.length === 0) {
      const spec = FALLBACK_DRILL_SPECS[b.key] || FALLBACK_DRILL_SPECS['Hanging Piece'];
      const synthetic = makeSyntheticDrillMove({ idSeed: 1, ...spec });
      if (synthetic) drillMoves.push(synthetic);
    }

    return {
      id: b.key,
      title: b.title,
      categoryLabel: b.categoryLabel,
      count: b.count,
      description: b.description,
      drillMoves,
    };
  });

  // Ensure 3 actionable items even in a clean/short game
  const fallbackKeys = ['Hanging Piece', 'Fork', 'Endgame'];
  let seed = 10;
  for (const fk of fallbackKeys) {
    if (results.length >= 3) break;
    if (results.some((r) => r.id === fk)) continue;
    const spec = FALLBACK_DRILL_SPECS[fk];
    const synthetic = makeSyntheticDrillMove({ idSeed: seed++, ...spec });
    if (synthetic) {
      results.push({
        id: fk,
        title: spec.title,
        categoryLabel: spec.categoryLabel,
        count: 0,
        description: spec.description,
        drillMoves: [synthetic],
      });
    }
  }

  return results.slice(0, 3);
}

export interface EvalChartPoint {
  ply: number;
  label: string;
  evalPawns: number;
  whiteWinPct: number;
  evalLabel: string;
  classification?: MoveClassification;
}

export function buildEvalChartSeries(moves: AnalyzedMove[]): EvalChartPoint[] {
  return moves.map((m) => {
    const rawWhite =
      m.evalAfter.mateIn !== null
        ? m.evalAfter.mateIn > 0
          ? 10
          : -10
        : Math.max(-10, Math.min(10, m.evalAfter.scoreCp / 100));
    const whiteWinPct = evalToWinPercent(m.evalAfter.scoreCp, m.evalAfter.mateIn, m.evalAfter.wdl);
    return {
      ply: m.ply,
      label: `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`,
      evalPawns: Number(rawWhite.toFixed(2)),
      whiteWinPct: Number(whiteWinPct.toFixed(1)),
      evalLabel: formatEval(m.evalAfter.scoreCp, m.evalAfter.mateIn),
      classification: m.classification,
    };
  });
}

export function buildLiveEvalChartSeries(
  evals: EngineEvaluation[],
  moves: Array<{ ply: number; moveNumber: number; color: PieceColor; san: string }>
): EvalChartPoint[] {
  if (evals.length <= 1) return [];
  return evals.slice(1).map((ev, idx) => {
    const m = moves[idx];
    const rawWhite =
      ev.mateIn !== null
        ? ev.mateIn > 0
          ? 10
          : -10
        : Math.max(-10, Math.min(10, ev.scoreCp / 100));
    const whiteWinPct = evalToWinPercent(ev.scoreCp, ev.mateIn, ev.wdl);
    return {
      ply: m ? m.ply : idx + 1,
      label: m ? `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}` : `Ply ${idx + 1}`,
      evalPawns: Number(rawWhite.toFixed(2)),
      whiteWinPct: Number(whiteWinPct.toFixed(1)),
      evalLabel: formatEval(ev.scoreCp, ev.mateIn),
    };
  });
}
