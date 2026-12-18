import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { evalToWinPercent, formatEval } from './classification';
import type { AnalyzedMove, EngineEvaluation, MoveClassification, PieceColor } from './types';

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

export interface RetryEvaluationResult {
  status: 'best' | 'acceptable' | 'incorrect';
  feedback: string;
  solved: boolean;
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
    };
  }

  const moverSign = move.color === 'w' ? 1 : -1;
  const topLine = move.evalBefore.lines[0];
  const topCpMover = topLine
    ? topLine.mateIn !== null
      ? topLine.mateIn * moverSign > 0
        ? 10000
        : -10000
      : (topLine.scoreCp ?? 0) * moverSign
    : move.cpBefore;

  const matchingAlt = move.evalBefore.lines.find((line) => line.pvUci[0] === attemptUci);
  if (matchingAlt) {
    const altCpMover =
      matchingAlt.mateIn !== null
        ? matchingAlt.mateIn * moverSign > 0
          ? 10000
          : -10000
        : (matchingAlt.scoreCp ?? 0) * moverSign;
    const cpGap = Math.max(0, topCpMover - altCpMover);
    const winGap = Math.max(0, evalToWinPercent(topCpMover, null) - evalToWinPercent(altCpMover, null));
    if (cpGap <= 35 || winGap <= 3) {
      return {
        status: 'acceptable',
        feedback: `Good find! ${attemptSan} also keeps the position strong (top choice was ${move.bestMoveSan}).`,
        solved: true,
      };
    }
  }

  if (attemptUci === move.uci) {
    return {
      status: 'incorrect',
      feedback: `${attemptSan} was the move played in the game (${move.classification}). Look for a sharper option!`,
      solved: false,
    };
  }

  return {
    status: 'incorrect',
    feedback: `Not quite — ${attemptSan} doesn't solve the position. Try another candidate move or click Hint.`,
    solved: false,
  };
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
