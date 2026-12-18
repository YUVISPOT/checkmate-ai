import { Chess } from 'chess.js';
import type { OpeningInfo } from './types';
import {
  LICHESS_EXACT_FENS_TSV,
  LICHESS_OPENING_LABELS_TSV,
  LICHESS_PREFIX_FENS_TSV,
} from './openingsData';

export const DEFAULT_MAX_BOOK_PLY = 16;

export interface ExactOpeningEntry {
  eco: string;
  name: string;
  ply: number;
  continuations: string[];
}

export interface PrefixOpeningEntry {
  eco: string;
  name: string;
  plies: Set<number>;
  shortestEntryPly: number;
  continuations: string[];
}

export interface OpeningDatabase {
  exactByFen: Map<string, ExactOpeningEntry>;
  prefixByFen: Map<string, PrefixOpeningEntry>;
}

/**
 * Normalizes a FEN string to its 4 transposition-relevant fields:
 * [piece placement, side to move, castling availability, en passant target square].
 */
export function normalizeOpeningFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return fen.trim();
  return `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
}

/**
 * Builds a normalized-FEN opening lookup directly from Lichess chess-openings TSV text(s)
 * formatted as `eco\tname\tpgn` (optional header row allowed).
 */
export function buildOpeningDatabaseFromTsv(tsvSources: string | string[]): OpeningDatabase {
  const sources = Array.isArray(tsvSources) ? tsvSources : [tsvSources];
  const exactByFen = new Map<string, ExactOpeningEntry>();
  const prefixByFen = new Map<string, PrefixOpeningEntry>();
  const contsByFen = new Map<string, Set<string>>();

  for (const tsv of sources) {
    const lines = tsv.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === 'eco\tname\tpgn') continue;
      const parts = trimmed.split('\t');
      if (parts.length < 3) continue;
      const [eco, name, pgn] = parts;
      if (!eco || !name || !pgn) continue;

      const parsed = new Chess();
      try {
        parsed.loadPgn(pgn);
      } catch {
        continue;
      }
      const sanHistory = parsed.history();
      if (sanHistory.length === 0) continue;

      const walk = new Chess();
      for (let i = 0; i < sanHistory.length; i++) {
        const fenBefore = normalizeOpeningFen(walk.fen());
        const san = sanHistory[i];
        let nextSet = contsByFen.get(fenBefore);
        if (!nextSet) {
          nextSet = new Set<string>();
          contsByFen.set(fenBefore, nextSet);
        }
        nextSet.add(san);

        walk.move(san);
        const fenAfter = normalizeOpeningFen(walk.fen());
        const stepPly = i + 1;

        const existingPrefix = prefixByFen.get(fenAfter);
        if (!existingPrefix) {
          prefixByFen.set(fenAfter, {
            eco,
            name,
            plies: new Set([stepPly]),
            shortestEntryPly: sanHistory.length,
            continuations: [],
          });
        } else {
          existingPrefix.plies.add(stepPly);
          if (sanHistory.length < existingPrefix.shortestEntryPly) {
            existingPrefix.eco = eco;
            existingPrefix.name = name;
            existingPrefix.shortestEntryPly = sanHistory.length;
          }
        }
      }

      const terminalFen = normalizeOpeningFen(walk.fen());
      exactByFen.set(terminalFen, {
        eco,
        name,
        ply: sanHistory.length,
        continuations: [],
      });
    }
  }

  for (const [fen, entry] of exactByFen) {
    const next = contsByFen.get(fen);
    if (next) entry.continuations = [...next].slice(0, 6);
  }
  for (const [fen, entry] of prefixByFen) {
    const next = contsByFen.get(fen);
    if (next) entry.continuations = [...next].slice(0, 6);
  }

  return { exactByFen, prefixByFen };
}

function buildDefaultOpeningDatabase(): OpeningDatabase {
  const labels: Array<[string, string]> = [];
  for (const line of LICHESS_OPENING_LABELS_TSV.split('\n')) {
    if (!line) continue;
    const tabIdx = line.indexOf('\t');
    if (tabIdx === -1) continue;
    labels.push([line.slice(0, tabIdx), line.slice(tabIdx + 1)]);
  }

  const exactByFen = new Map<string, ExactOpeningEntry>();
  for (const line of LICHESS_EXACT_FENS_TSV.split('\n')) {
    if (!line) continue;
    const [fen, plyStr, labelIdxStr, contStr] = line.split('\t');
    const ply = Number(plyStr);
    const label = labels[Number(labelIdxStr)];
    if (!fen || !label || !Number.isFinite(ply)) continue;
    exactByFen.set(fen, {
      eco: label[0],
      name: label[1],
      ply,
      continuations: contStr ? contStr.split(' ').filter(Boolean) : [],
    });
  }

  const prefixByFen = new Map<string, PrefixOpeningEntry>();
  for (const line of LICHESS_PREFIX_FENS_TSV.split('\n')) {
    if (!line) continue;
    const [fen, pliesStr, labelIdxStr, contStr] = line.split('\t');
    const label = labels[Number(labelIdxStr)];
    if (!fen || !label || !pliesStr) continue;
    const plies = new Set<number>();
    for (const p of pliesStr.split(',')) {
      const n = Number(p);
      if (Number.isFinite(n)) plies.add(n);
    }
    prefixByFen.set(fen, {
      eco: label[0],
      name: label[1],
      plies,
      shortestEntryPly: plies.size > 0 ? Math.min(...plies) : 0,
      continuations: contStr ? contStr.split(' ').filter(Boolean) : [],
    });
  }

  return { exactByFen, prefixByFen };
}

let cachedDefaultDb: OpeningDatabase | null = null;

export function getDefaultOpeningDatabase(): OpeningDatabase {
  if (!cachedDefaultDb) {
    cachedDefaultDb = buildDefaultOpeningDatabase();
  }
  return cachedDefaultDb;
}

export interface DetectOpeningOptions {
  maxBookPly?: number;
  database?: OpeningDatabase;
}

/**
 * Detects opening ECO, name, matched book plies (up to ~16 plies by default),
 * first theory departure ply, and theoretical continuations via normalized FEN lookup.
 */
export function detectOpening(
  sanMoves: string[],
  headerEco?: string,
  headerOpening?: string,
  options?: DetectOpeningOptions
): OpeningInfo {
  const maxBookPly = Math.max(1, options?.maxBookPly ?? DEFAULT_MAX_BOOK_PLY);
  const db = options?.database ?? getDefaultOpeningDatabase();
  const chess = new Chess();
  const scanLimit = Math.min(sanMoves.length, maxBookPly);

  let bestExact: ExactOpeningEntry | null = null;
  let bestPrefix: PrefixOpeningEntry | null = null;
  let lastBookPly = 0;
  let lastBookFen: string | null = null;
  const bookPlies: number[] = [];
  let firstDeparturePly: number | null = null;

  for (let i = 0; i < scanLimit; i++) {
    const ply = i + 1;
    try {
      chess.move(sanMoves[i]);
    } catch {
      if (firstDeparturePly === null) {
        firstDeparturePly = ply;
      }
      break;
    }

    const fen = normalizeOpeningFen(chess.fen());
    const exact = db.exactByFen.get(fen);
    const exactMatches = Boolean(exact && exact.ply === ply);
    const prefix = db.prefixByFen.get(fen);
    const prefixMatches = Boolean(prefix && prefix.plies.has(ply));

    if (exactMatches || prefixMatches) {
      bookPlies.push(ply);
      lastBookPly = ply;
      lastBookFen = fen;
      if (exactMatches && exact) {
        bestExact = exact;
      } else if (prefixMatches && prefix) {
        bestPrefix = prefix;
      }
    } else if (firstDeparturePly === null) {
      firstDeparturePly = ply;
    }
  }

  let alternatives: string[] = [];
  if (lastBookFen) {
    const continuations =
      db.exactByFen.get(lastBookFen)?.continuations ??
      db.prefixByFen.get(lastBookFen)?.continuations ??
      [];
    const nextPlayedSan = sanMoves[lastBookPly];
    alternatives = continuations
      .filter((moveSan) => moveSan !== nextPlayedSan)
      .slice(0, 4);
  }

  const eco = bestExact?.eco || bestPrefix?.eco || headerEco || 'A00';
  const name = bestExact?.name || bestPrefix?.name || headerOpening || 'Unclassified Opening';

  // If moves exited book earlier, that ply is the departure.
  // Otherwise if the game continued past the tracked opening window, departure begins at lastBookPly + 1.
  const departurePly =
    firstDeparturePly !== null
      ? lastBookPly > 0 || sanMoves.length > 0
        ? firstDeparturePly
        : null
      : sanMoves.length > lastBookPly && lastBookPly > 0
        ? lastBookPly + 1
        : null;

  return {
    eco,
    name,
    bookPly: lastBookPly,
    bookPlies,
    departurePly,
    firstInaccuracyPly: null,
    alternatives,
  };
}
