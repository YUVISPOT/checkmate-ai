import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { ChessPuzzle, PieceColor } from './types';

export interface LichessPuzzleRaw {
  id: string;
  fen: string; // FEN BEFORE opponent setup move (moves[0])
  movesUci: string[]; // [setupMove, userMove1, oppReply1, userMove2, ...]
  rating: number;
  rd: number;
  themes: string[];
}

export interface HydratedLichessPuzzle extends ChessPuzzle {
  lichessRating: number;
  lichessRd: number;
  lichessThemes: string[];
  setupMoveUci: string;
}

const THEME_LABELS: Record<string, string> = {
  mateIn1: 'Mate in 1',
  mateIn2: 'Mate in 2',
  mateIn3: 'Mate in 3',
  mateIn4: 'Mate in 4',
  backRankMate: 'Back-Rank Mate',
  smotheredMate: 'Smothered Mate',
  arabianMate: 'Arabian Mate',
  anastasiaMate: "Anastasia's Mate",
  fork: 'Fork',
  pin: 'Pin',
  skewer: 'Skewer',
  discoveredAttack: 'Discovered Attack',
  hangingPiece: 'Hanging Piece',
  deflection: 'Deflection',
  attraction: 'Attraction / Decoy',
  sacrifice: 'Sacrifice',
  promotion: 'Promotion',
  underPromotion: 'Underpromotion',
  kingsideAttack: 'Kingside Attack',
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
  short: 'Short',
  long: 'Long',
  veryLong: 'Very Long',
  oneMove: 'One-Move',
  crushing: 'Crushing',
  advantage: 'Advantage',
  equality: 'Equality',
  trappedPiece: 'Trapped Piece',
  xRayAttack: 'X-Ray Attack',
  zugzwang: 'Zugzwang',
  quietMove: 'Quiet Move',
  clearance: 'Clearance',
  interference: 'Interference',
  exposedKing: 'Exposed King',
  doubleCheck: 'Double Check',
  master: 'Master Game',
  superGM: 'Super GM Game',
};

export function formatLichessTheme(theme: string): string {
  if (THEME_LABELS[theme]) return THEME_LABELS[theme];
  return theme
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * Splits a single CSV line handling optional quoted fields cleanly.
 */
function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) {
    return line.split(',');
  }
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

/**
 * Parses a Lichess puzzle CSV supporting:
 * 1) Custom/prompt 4-column format with header: `FEN,Moves,Rating,Themes`
 * 2) Full Lichess DB CSV with header: `PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,...`
 * 3) Headerless Lichess DB CSV rows (9-10 columns or 4 columns starting with a FEN)
 */
export function parseLichessPuzzleCsv(csvText: string): LichessPuzzleRaw[] {
  const lines = csvText.split(/\r?\n/);
  if (lines.length === 0) return [];

  let startIdx = 0;
  let fenIdx = 0;
  let movesIdx = 1;
  let ratingIdx = 2;
  let themesIdx = 3;
  let idIdx = -1;
  let rdIdx = -1;

  // Inspect first non-empty line for header or headerless format
  let firstLine = '';
  while (startIdx < lines.length) {
    const trimmed = lines[startIdx].trim();
    if (trimmed) {
      firstLine = trimmed;
      break;
    }
    startIdx++;
  }
  if (!firstLine) return [];

  const firstCols = splitCsvLine(firstLine).map((c) => c.trim());
  const lowerCols = firstCols.map((c) => c.toLowerCase());
  const hasHeader = lowerCols.includes('fen') && lowerCols.includes('moves');

  if (hasHeader) {
    fenIdx = lowerCols.indexOf('fen');
    movesIdx = lowerCols.indexOf('moves');
    ratingIdx = lowerCols.indexOf('rating');
    themesIdx = lowerCols.indexOf('themes');
    idIdx = lowerCols.indexOf('puzzleid');
    rdIdx = lowerCols.indexOf('ratingdeviation');
    startIdx += 1;
  } else if (firstCols.length >= 8 && !firstCols[0].includes('/')) {
    // Standard headerless Lichess DB row:
    // PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
    idIdx = 0;
    fenIdx = 1;
    movesIdx = 2;
    ratingIdx = 3;
    rdIdx = 4;
    themesIdx = 7;
  }

  const puzzles: LichessPuzzleRaw[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    const cols = splitCsvLine(raw);
    const fen = cols[fenIdx]?.trim();
    const movesStr = cols[movesIdx]?.trim();
    if (!fen || !movesStr || !fen.includes('/')) continue;

    const movesUci = movesStr.split(/\s+/).filter((m) => m.length >= 4);
    if (movesUci.length < 2) continue;

    const parsedRating = ratingIdx >= 0 ? Number(cols[ratingIdx]?.trim()) : 1500;
    const rating = Number.isFinite(parsedRating) && parsedRating > 0 ? parsedRating : 1500;
    const parsedRd = rdIdx >= 0 ? Number(cols[rdIdx]?.trim()) : 80;
    const rd = Number.isFinite(parsedRd) && parsedRd > 0 ? parsedRd : 80;

    const themesRaw = themesIdx >= 0 ? cols[themesIdx]?.trim() || '' : '';
    const themes = themesRaw
      ? themesRaw.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)
      : ['tactic'];

    const id =
      idIdx >= 0 && cols[idIdx]?.trim()
        ? cols[idIdx].trim()
        : `lic_${puzzles.length + 1}`;

    puzzles.push({
      id,
      fen,
      movesUci,
      rating,
      rd,
      themes,
    });
  }

  return puzzles;
}

/**
 * Hydrates a raw Lichess puzzle by playing `movesUci[0]` (opponent's setup blunder)
 * on the pre-setup FEN so the board starts cleanly on the user's turn with
 * `opponentLastMove` highlighted and full multi-move SAN + UCI solutions verified.
 */
export function hydrateLichessPuzzle(raw: LichessPuzzleRaw): HydratedLichessPuzzle | null {
  try {
    const chess = new Chess(raw.fen);
    const setupUci = raw.movesUci[0];
    if (!setupUci || setupUci.length < 4) return null;

    const setupMove = chess.move({
      from: setupUci.slice(0, 2) as Square,
      to: setupUci.slice(2, 4) as Square,
      promotion: (setupUci[4] as PieceSymbol) || undefined,
    });
    if (!setupMove) return null;

    const startFen = chess.fen();
    const playerColor: PieceColor = chess.turn();

    const solutionUci: string[] = [];
    const solutionSan: string[] = [];
    for (const uci of raw.movesUci.slice(1)) {
      const m = chess.move({
        from: uci.slice(0, 2) as Square,
        to: uci.slice(2, 4) as Square,
        promotion: (uci[4] as PieceSymbol) || undefined,
      });
      if (!m) break;
      solutionUci.push(`${m.from}${m.to}${m.promotion || ''}`);
      solutionSan.push(m.san);
    }

    while (solutionUci.length > 1 && solutionUci.length % 2 === 0 && !chess.isGameOver()) {
      solutionUci.pop();
      solutionSan.pop();
    }

    if (solutionUci.length === 0) return null;

    const firstFrom = solutionUci[0].slice(0, 2);
    const pieceAtFrom = new Chess(startFen).get(firstFrom as Square);
    const pieceWord = pieceAtFrom
      ? { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[pieceAtFrom.type]
      : 'piece';

    const readableThemes = raw.themes
      .filter((t) => t !== 'short' && t !== 'long' && t !== 'veryLong' && t !== 'oneMove')
      .map(formatLichessTheme);
    const primaryLabel = readableThemes[0] || 'Tactical Motif';

    const mateMatch = raw.themes.find((t) => /^mateIn\d+$/.test(t));
    const mateIn = mateMatch ? Number(mateMatch.replace('mateIn', '')) : null;

    return {
      id: raw.id,
      gameId: 'lichess_csv',
      sourceLabel: `Lichess #${raw.id} · Rating ${raw.rating}`,
      ply: 0,
      fen: startFen,
      playerColor,
      opponentLastMove: {
        from: setupMove.from,
        to: setupMove.to,
        san: setupMove.san,
      },
      solutionUci,
      solutionSan,
      acceptedMovesUci: [solutionUci[0]],
      theme: 'Winning Tactic',
      evalGainCp: mateIn ? 1000 : 300,
      mateIn,
      explanation: `${readableThemes.join(' · ') || 'Tactic'} — Winning continuation: ${solutionSan.join(' ')}.`,
      hints: [
        `Theme clue: ${primaryLabel}. Look for checks, captures, and forcing threats.`,
        `Consider moving your ${pieceWord} on ${firstFrom.toUpperCase()}.`,
        `Play ${solutionSan[0]} to begin the winning sequence.`,
      ],
      status: 'unsolved',
      attempts: 0,
      createdAt: 0,
      lichessRating: raw.rating,
      lichessRd: raw.rd,
      lichessThemes: raw.themes,
      setupMoveUci: setupUci,
    };
  } catch {
    return null;
  }
}

export interface ThemeCount {
  theme: string;
  label: string;
  count: number;
}

export function extractThemeCounts(puzzles: LichessPuzzleRaw[]): ThemeCount[] {
  const counts = new Map<string, number>();
  for (const p of puzzles) {
    for (const t of p.themes) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([theme, count]) => ({
      theme,
      label: formatLichessTheme(theme),
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function selectPuzzleForMode(params: {
  puzzles: LichessPuzzleRaw[];
  mode: 'rated' | 'streak' | 'rush';
  userRating: number;
  themeFilter: string;
  seenIds: Set<string>;
  progressCount: number; // current streak count or rush score
}): LichessPuzzleRaw | null {
  const { puzzles, mode, userRating, themeFilter, seenIds, progressCount } = params;
  if (puzzles.length === 0) return null;

  const themePool =
    themeFilter && themeFilter !== 'all'
      ? puzzles.filter((p) => p.themes.includes(themeFilter))
      : puzzles;
  const basePool = themePool.length > 0 ? themePool : puzzles;

  const unseen = basePool.filter((p) => !seenIds.has(p.id));
  const pool = unseen.length > 0 ? unseen : basePool;

  let targetRating = userRating;
  let band = 180;

  if (mode === 'streak') {
    // Progressive ladder: start around 750 and climb ~60 pts per streak point
    targetRating = Math.min(2450, 750 + progressCount * 65);
    band = 160;
  } else if (mode === 'rush') {
    // Puzzle Rush escalation: fast ramp from 720 upward
    targetRating = Math.min(2400, 720 + progressCount * 55);
    band = 150;
  }

  for (const width of [band, band * 2, band * 4, 3000]) {
    const matched = pool.filter((p) => Math.abs(p.rating - targetRating) <= width);
    if (matched.length > 0) {
      return matched[Math.floor(Math.random() * matched.length)];
    }
  }

  return pool[Math.floor(Math.random() * pool.length)] || null;
}
