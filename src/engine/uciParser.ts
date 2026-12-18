import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { EngineLine, PieceColor } from '../chess/types';

export interface ParsedUciInfo {
  depth: number;
  seldepth?: number;
  multipv: number;
  nodes: number;
  nps: number;
  scoreCpWhite: number | null;
  mateInWhite: number | null;
  wdlWhite?: [number, number, number];
  pvUci: string[];
  isUpperOrLowerBound: boolean;
}

export function pvUciToSan(fen: string, pvUci: string[], maxMoves = 8): string[] {
  const result: string[] = [];
  try {
    const chess = new Chess(fen);
    for (const uci of pvUci.slice(0, maxMoves)) {
      const from = uci.slice(0, 2) as Square;
      const to = uci.slice(2, 4) as Square;
      const promotion = (uci[4] as PieceSymbol) || undefined;
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      result.push(move.san);
    }
  } catch {
    return result;
  }
  return result;
}

export function normalizeWdlForColor(
  wdlWhite: [number, number, number] | undefined,
  color: PieceColor
): [number, number, number] | undefined {
  if (!wdlWhite) return undefined;
  return color === 'w' ? wdlWhite : [wdlWhite[2], wdlWhite[1], wdlWhite[0]];
}

export function parseUciInfoLine(line: string, fenTurn: 'w' | 'b'): ParsedUciInfo | null {
  if (!line.startsWith('info ')) return null;
  // Ignore currmove/string-only status lines without score
  if (!line.includes(' score ')) return null;
  const isMateZeroLine = /\bscore mate 0\b/.test(line);
  if (!line.includes(' pv ') && !isMateZeroLine) return null;

  const tokens = line.trim().split(/\s+/);
  let depth = 0;
  let seldepth: number | undefined;
  let multipv = 1;
  let nodes = 0;
  let nps = 0;
  let rawCp: number | null = null;
  let rawMate: number | null = null;
  let wdlRaw: [number, number, number] | undefined;
  let pvUci: string[] = [];
  let isUpperOrLowerBound = false;

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'depth' && tokens[i + 1]) {
      depth = Number(tokens[++i]) || 0;
    } else if (tok === 'seldepth' && tokens[i + 1]) {
      seldepth = Number(tokens[++i]) || undefined;
    } else if (tok === 'multipv' && tokens[i + 1]) {
      multipv = Number(tokens[++i]) || 1;
    } else if (tok === 'nodes' && tokens[i + 1]) {
      nodes = Number(tokens[++i]) || 0;
    } else if (tok === 'nps' && tokens[i + 1]) {
      nps = Number(tokens[++i]) || 0;
    } else if (tok === 'score') {
      const kind = tokens[i + 1];
      const val = Number(tokens[i + 2]);
      if (kind === 'cp' && Number.isFinite(val)) {
        rawCp = val;
        i += 2;
      } else if (kind === 'mate' && Number.isFinite(val)) {
        rawMate = val === 0 ? -1 : val;
        i += 2;
      }
      if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') {
        isUpperOrLowerBound = true;
        i++;
      }
    } else if (tok === 'wdl' && tokens[i + 3]) {
      const w = Number(tokens[i + 1]);
      const d = Number(tokens[i + 2]);
      const l = Number(tokens[i + 3]);
      if (Number.isFinite(w) && Number.isFinite(d) && Number.isFinite(l) && w >= 0 && d >= 0 && l >= 0) {
        wdlRaw = [w, d, l];
      }
      i += 3;
    } else if (tok === 'pv') {
      pvUci = tokens.slice(i + 1).filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));
      break;
    }
  }

  if (depth <= 0 || (pvUci.length === 0 && !isMateZeroLine)) return null;

  const sign = fenTurn === 'w' ? 1 : -1;
  const scoreCpWhite = rawCp !== null ? rawCp * sign : null;
  const mateInWhite = rawMate !== null ? rawMate * sign : null;
  const wdlWhite: [number, number, number] | undefined = wdlRaw
    ? fenTurn === 'w'
      ? wdlRaw
      : [wdlRaw[2], wdlRaw[1], wdlRaw[0]]
    : undefined;

  return {
    depth,
    seldepth,
    multipv,
    nodes,
    nps,
    scoreCpWhite,
    mateInWhite,
    wdlWhite,
    pvUci,
    isUpperOrLowerBound,
  };
}

export function buildEngineLine(parsed: ParsedUciInfo, fen: string): EngineLine {
  return {
    multipv: parsed.multipv,
    depth: parsed.depth,
    nodes: parsed.nodes,
    nps: parsed.nps,
    scoreCp:
      parsed.scoreCpWhite !== null
        ? parsed.scoreCpWhite
        : parsed.mateInWhite !== null
          ? parsed.mateInWhite > 0
            ? 10000
            : -10000
          : 0,
    mateIn: parsed.mateInWhite,
    wdl: parsed.wdlWhite,
    pvUci: parsed.pvUci,
    pvSan: pvUciToSan(fen, parsed.pvUci, 8),
  };
}
