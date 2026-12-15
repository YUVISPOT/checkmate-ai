import { Chess } from 'chess.js';
import type { GameHeaders, GameRecord, GameSource, PieceColor } from './types';

export interface ParsedPgnResult {
  ok: true;
  game: GameRecord;
}

export interface ParsedPgnError {
  ok: false;
  error: string;
}

export function categorizeTimeControl(tc?: string): GameHeaders['timeCategory'] {
  if (!tc || tc === '-' || tc === '?') return 'unknown';
  if (tc.includes('/')) return 'correspondence';
  const parts = tc.split('+');
  const base = Number(parts[0]);
  const inc = Number(parts[1] || 0);
  if (!Number.isFinite(base)) return 'unknown';
  const estimatedSeconds = base + inc * 40;
  if (estimatedSeconds < 180) return 'bullet';
  if (estimatedSeconds < 600) return 'blitz';
  if (estimatedSeconds < 1500) return 'rapid';
  return 'classical';
}

export function splitMultiPgn(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split whenever a new [Event "..."] tag starts after a blank line or move text
  const chunks: string[] = [];
  const lines = normalized.split('\n');
  let current: string[] = [];
  let seenMoves = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[Event ') && seenMoves && current.length > 0) {
      chunks.push(current.join('\n').trim());
      current = [line];
      seenMoves = false;
    } else {
      current.push(line);
      if (trimmed && !trimmed.startsWith('[')) {
        seenMoves = true;
      }
    }
  }
  if (current.length > 0) {
    chunks.push(current.join('\n').trim());
  }
  return chunks.filter(Boolean);
}

export function parsePgnGame(
  rawPgn: string,
  options?: {
    source?: GameSource;
    playerUsername?: string;
    perspective?: PieceColor;
    idPrefix?: string;
  }
): ParsedPgnResult | ParsedPgnError {
  const trimmed = rawPgn.trim();
  if (!trimmed) {
    return { ok: false, error: 'PGN text is empty. Paste valid chess notation or upload a .pgn file.' };
  }

  // Detect unsupported variants early
  const variantMatch = trimmed.match(/\[Variant\s+"([^"]+)"\]/i);
  if (variantMatch && !/^standard$/i.test(variantMatch[1])) {
    return {
      ok: false,
      error: `Variant "${variantMatch[1]}" is not supported. Checkmate AI analyzes Standard Chess games only (Chess960 and variants are unsupported).`,
    };
  }

  const chess = new Chess();
  try {
    chess.loadPgn(trimmed, { strict: false });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid PGN syntax';
    return {
      ok: false,
      error: `Could not parse PGN notation: ${message}. Check for illegal moves or malformed headers.`,
    };
  }

  const history = chess.history({ verbose: true });
  if (history.length === 0) {
    return {
      ok: false,
      error: 'The PGN contains no valid chess moves to analyze.',
    };
  }

  const rawHeaders = chess.getHeaders();
  const resultRaw = rawHeaders.Result;
  const result: GameHeaders['result'] =
    resultRaw === '1-0' || resultRaw === '0-1' || resultRaw === '1/2-1/2' ? resultRaw : '*';

  const white = rawHeaders.White || 'White';
  const black = rawHeaders.Black || 'Black';
  const whiteElo = rawHeaders.WhiteElo ? Number(rawHeaders.WhiteElo) : undefined;
  const blackElo = rawHeaders.BlackElo ? Number(rawHeaders.BlackElo) : undefined;
  const timeControl = rawHeaders.TimeControl;

  const headers: GameHeaders = {
    event: rawHeaders.Event || 'Casual Game',
    site: rawHeaders.Site || 'Local Import',
    date: rawHeaders.Date || new Date().toISOString().slice(0, 10),
    white,
    black,
    whiteElo: Number.isFinite(whiteElo) ? whiteElo : undefined,
    blackElo: Number.isFinite(blackElo) ? blackElo : undefined,
    result,
    termination: rawHeaders.Termination,
    timeControl,
    timeCategory: categorizeTimeControl(timeControl),
    eco: rawHeaders.ECO,
    opening: rawHeaders.Opening,
    url: rawHeaders.Link || rawHeaders.Site?.startsWith('http') ? rawHeaders.Link || rawHeaders.Site : undefined,
    variant: variantMatch?.[1],
  };

  let playerPerspective: PieceColor = options?.perspective || 'w';
  if (options?.playerUsername) {
    const u = options.playerUsername.toLowerCase();
    if (black.toLowerCase() === u) playerPerspective = 'b';
    else if (white.toLowerCase() === u) playerPerspective = 'w';
  }

  const moves: GameRecord['moves'] = [];
  const replay = new Chess();
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    const fenBefore = replay.fen();
    const moveRes = replay.move(m.san);
    const fenAfter = replay.fen();
    const uci = `${moveRes.from}${moveRes.to}${moveRes.promotion || ''}`;
    moves.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: moveRes.color,
      san: moveRes.san,
      uci,
      from: moveRes.from,
      to: moveRes.to,
      fenBefore,
      fenAfter,
      isCapture: Boolean(moveRes.captured),
      isCheck: replay.inCheck(),
      isCheckmate: replay.isCheckmate(),
    });
  }

  const id = `${options?.idPrefix || 'game'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    ok: true,
    game: {
      id,
      source: options?.source || 'pgn',
      importedAt: Date.now(),
      pgn: trimmed,
      headers,
      playerPerspective,
      moves,
    },
  };
}

export const SAMPLE_PGNS: Array<{ label: string; description: string; pgn: string }> = [
  {
    label: 'Morphy vs Allies (Opera Game, 1858)',
    description: 'Classic rapid development & tactical sacrifice showcase (17 moves)',
    pgn: `[Event "Paris Opera"]
[Site "Paris FRA"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[ECO "C41"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`,
  },
  {
    label: 'Tactical Blunder & Endgame Conversion',
    description: 'Short club game with clear opening inaccuracy and knight fork tactic',
    pgn: `[Event "Club Rapid 10+0"]
[Site "Local Sample"]
[Date "2026.02.14"]
[White "Player_White"]
[Black "Player_Black"]
[WhiteElo "1420"]
[BlackElo "1445"]
[TimeControl "600+0"]
[Result "0-1"]
[Termination "Normal"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 Nf6 5. d3 d6 6. Bg5 h6 7. Bh4 g5 8. Bg3 Bg4 9. h3 Bh5 10. Qd2 Bxf3 11. gxf3 Nd4 12. Qd1 Nh5 13. Bh2 Qf6 14. Nd5 Nxf3+ 15. Kf1 Nxh2+ 16. Kg2 Qxf2# 0-1`,
  },
];
