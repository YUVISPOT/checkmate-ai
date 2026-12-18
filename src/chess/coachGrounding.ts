import { Chess } from 'chess.js';

export interface StockfishLineInput {
  pvSan?: string[];
  scoreCp?: number | null;
  mateIn?: number | null;
}

export interface GroundedMoveSet {
  /** Exact SAN strings proven by Stockfish (and normalized base forms without +/#) */
  exactSans: Set<string>;
  /** Normalized forms without trailing + or # */
  normalizedSans: Set<string>;
  /** Top 3 first-move SANs from Stockfish lines */
  topLineFirstMoves: Set<string>;
  /** Stockfish top 3 PV sequences (up to 8 plies) */
  topLineSequences: string[][];
  /** Stockfish refutation PV sequence (up to 8 plies, starting after played move) */
  refutationSequence: string[];
}

export function normalizeSanToken(san: string): string {
  return san.replace(/^\d+\.+\s*/, '').trim().replace(/[+#!?]+$/g, '');
}

export function buildGroundedMoveSet(params: {
  playedSan?: string;
  bestMoveSan?: string;
  topLines?: StockfishLineInput[];
  refutationPv?: string[];
}): GroundedMoveSet {
  const exactSans = new Set<string>();
  const normalizedSans = new Set<string>();
  const topLineFirstMoves = new Set<string>();
  const topLineSequences: string[][] = [];
  const refutationSequence: string[] = [];

  const register = (raw?: string) => {
    if (!raw || typeof raw !== 'string') return;
    const cleaned = raw.replace(/^\d+\.+\s*/, '').trim().replace(/[!?]+$/g, '');
    if (!cleaned) return;
    exactSans.add(cleaned);
    const norm = normalizeSanToken(cleaned);
    if (norm) normalizedSans.add(norm);
  };

  register(params.playedSan);
  register(params.bestMoveSan);

  const lines = Array.isArray(params.topLines) ? params.topLines.slice(0, 3) : [];
  for (const line of lines) {
    const pv = Array.isArray(line?.pvSan)
      ? line.pvSan.slice(0, 8).map((s) => String(s).trim()).filter(Boolean)
      : [];
    if (pv.length > 0) {
      topLineSequences.push(pv);
      const firstNorm = normalizeSanToken(pv[0]);
      if (firstNorm) topLineFirstMoves.add(firstNorm);
      for (const s of pv) register(s);
    }
  }

  if (Array.isArray(params.refutationPv)) {
    for (const s of params.refutationPv.slice(0, 8)) {
      const cleaned = String(s).trim();
      if (!cleaned) continue;
      refutationSequence.push(cleaned);
      register(cleaned);
    }
  }

  return {
    exactSans,
    normalizedSans,
    topLineFirstMoves,
    topLineSequences,
    refutationSequence,
  };
}

function isMoveInGroundedSet(token: string, grounded: GroundedMoveSet): boolean {
  const norm = normalizeSanToken(token);
  return grounded.exactSans.has(token) || grounded.normalizedSans.has(norm);
}

/**
 * Validates a variation proposed by the AI exclusively against Stockfish's proven
 * top 3 lines (from `fen`) or refutation PV (from `fenAfter`), returning UCI moves
 * only if the sequence is a non-empty prefix of a Stockfish-proven line.
 */
export function validateVariationAgainstStockfish(params: {
  fen: string;
  fenAfter?: string;
  rawMovesSan: string[];
  grounded: GroundedMoveSet;
}): { movesSan: string[]; movesUci: string[]; startsFromAfterFen: boolean } {
  const cleanedRaw = (Array.isArray(params.rawMovesSan) ? params.rawMovesSan : [])
    .map((m) => (typeof m === 'string' ? m.replace(/^\d+\.+\s*/, '').trim() : ''))
    .filter(Boolean)
    .slice(0, 8);

  if (cleanedRaw.length === 0) {
    return { movesSan: [], movesUci: [], startsFromAfterFen: false };
  }

  const normalizedInput = cleanedRaw.map(normalizeSanToken);

  const matchesSequencePrefix = (seq: string[]): boolean => {
    if (seq.length === 0 || normalizedInput.length > seq.length) return false;
    return normalizedInput.every((m, idx) => normalizeSanToken(seq[idx]) === m);
  };

  let targetFen = params.fen;
  let startsFromAfterFen = false;

  const matchedTop = params.grounded.topLineSequences.some(matchesSequencePrefix);
  if (!matchedTop) {
    if (params.fenAfter && matchesSequencePrefix(params.grounded.refutationSequence)) {
      targetFen = params.fenAfter;
      startsFromAfterFen = true;
    } else {
      return { movesSan: [], movesUci: [], startsFromAfterFen: false };
    }
  }

  const movesSan: string[] = [];
  const movesUci: string[] = [];
  try {
    const chess = new Chess(targetFen);
    for (const san of cleanedRaw) {
      const moveRes = chess.move(san);
      if (!moveRes) break;
      movesSan.push(moveRes.san);
      movesUci.push(`${moveRes.from}${moveRes.to}${moveRes.promotion || ''}`);
    }
  } catch {
    return { movesSan: [], movesUci: [], startsFromAfterFen: false };
  }

  return { movesSan, movesUci, startsFromAfterFen };
}

const SQUARE_CONTEXT_RE =
  /(?:square|squares|on|to|from|at|the|via|into|onto|over|controls?|occup(?:y|ies)|attack(?:s|ing)?|defend(?:s|ing)?|weakens?)$/i;

/**
 * Removes or neutralizes any chess move notation in generated prose that is NOT
 * present in Stockfish's proven move set (Top 3 lines, Refutation PV, or played move).
 */
export function filterInventedMovesFromProse(text: string, grounded: GroundedMoveSet): string {
  if (!text || typeof text !== 'string') return '';

  // 1. Unambiguous chess notation: piece moves, pawn captures, promotions, castling, pawn checks/mates
  const unambiguousMoveRe =
    /(?<![A-Za-z0-9_])(?:\d+\.{1,3}\s*)?(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][18]=[QRBN][+#]?|[a-h][1-8][+#])(?![A-Za-z0-9_])/g;

  let scrubbed = text.replace(unambiguousMoveRe, (match) => {
    const stripped = match.replace(/^\d+\.{1,3}\s*/, '').trim();
    if (isMoveInGroundedSet(stripped, grounded)) {
      return match;
    }
    return 'another move';
  });

  // 2. Potential bare pawn moves (e.g. e4, d5) when not clearly used as a board square descriptor
  const barePawnRe = /\b(\d+\.{1,3}\s*)?([a-h][1-8])\b/g;
  scrubbed = scrubbed.replace(barePawnRe, (match, moveNum: string | undefined, coord: string, offset: number) => {
    if (isMoveInGroundedSet(coord, grounded)) {
      return match;
    }
    if (moveNum) {
      return 'another move';
    }
    const prefix = scrubbed.slice(Math.max(0, offset - 24), offset).trimEnd();
    if (SQUARE_CONTEXT_RE.test(prefix)) {
      return match;
    }
    return 'another move';
  });

  return scrubbed.replace(/\s{2,}/g, ' ').trim();
}
