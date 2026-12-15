import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type { AnalyzedMove, ChessPuzzle, GameRecord, PuzzleTheme } from './types';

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
 * Extracts validated tactical puzzles from an analyzed game.
 * Only creates puzzles where Stockfish confirms a clear best move (unambiguous solution).
 */
export function extractPuzzlesFromGame(game: GameRecord): ChessPuzzle[] {
  if (!game.analysis) return [];
  const puzzles: ChessPuzzle[] = [];
  const { moves } = game.analysis;

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    // Extract from player's mistakes/blunders/missed wins, or if game is a generic PGN, extract from both sides when tactical
    const isBlunderOrMiss =
      move.classification === 'Blunder' ||
      move.classification === 'Missed Win' ||
      move.classification === 'Mistake';

    if (!isBlunderOrMiss) continue;

    const topLine = move.evalBefore.lines[0];
    const secondLine = move.evalBefore.lines[1];
    if (!topLine || topLine.pvUci.length === 0) continue;

    // Validate unambiguous solution: best move must be clearly superior to 2nd best
    // (either forced mate, or >= 150cp better than 2nd best line, or >= 200cp swing over played move when MultiPV=1)
    let isUnambiguous = false;
    const moverSign = move.color === 'w' ? 1 : -1;
    const topCp = (topLine.scoreCp ?? 0) * moverSign;
    const topMate = topLine.mateIn !== null ? topLine.mateIn * moverSign : null;

    if (topMate !== null && topMate > 0) {
      isUnambiguous = true;
    } else if (secondLine) {
      const secCp = (secondLine.scoreCp ?? 0) * moverSign;
      const secMate = secondLine.mateIn !== null ? secondLine.mateIn * moverSign : null;
      if (secMate !== null && secMate > 0) {
        isUnambiguous = false; // Multiple mates available
      } else if (topCp - secCp >= 130 && move.cpLoss >= 150) {
        isUnambiguous = true;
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

    const theme = inferPuzzleTheme(move, topMate);
    const bestFrom = solutionUci[0].slice(0, 2);
    const pieceAtFrom = new Chess(move.fenBefore).get(bestFrom as Square);
    const pieceWord = pieceAtFrom
      ? { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[pieceAtFrom.type]
      : 'piece';

    const hints = [
      `Focus on ${theme.toLowerCase()}. Look for forcing moves (checks, captures, or threats).`,
      `Consider moving your ${pieceWord} from ${bestFrom.toUpperCase()}.`,
      `Play ${solutionSan[0]} to ${topMate && topMate > 0 ? `start a forced mate in ${topMate}` : 'secure the decisive tactical advantage'}.`,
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
      theme,
      evalGainCp: move.cpLoss,
      mateIn: topMate && topMate > 0 ? topMate : null,
      explanation: `In the game you played ${move.san} (${move.classification}, -${(move.cpLoss / 100).toFixed(1)}). The winning continuation is ${solutionSan.join(' ')}.`,
      hints,
      status: 'unsolved',
      attempts: 0,
      createdAt: Date.now(),
    });
  }

  // Also check if opponent blundered right before a player's missed punishment -> already covered if player missed punishment!
  return puzzles.slice(0, 12);
}

function inferPuzzleTheme(move: AnalyzedMove, mateIn: number | null): PuzzleTheme {
  if (mateIn !== null && mateIn > 0) return 'Missed Checkmate';
  if (move.tacticalMotifs.some((m) => m.type === 'Fork')) return 'Fork & Double Attack';
  if (move.tacticalMotifs.some((m) => m.type === 'Hanging Piece' || m.type === 'Missed Capture')) {
    return 'Hanging Piece';
  }
  if (move.cpBefore < -80 && move.cpAfter < -250) return 'Defensive Resource';
  if (move.classification === 'Blunder') return 'Blunder Punish';
  return 'Winning Tactic';
}

export function validatePuzzleMove(
  fen: string,
  moveFrom: string,
  moveTo: string,
  promotion: PieceSymbol = 'q',
  expectedUci: string
): { validChessMove: boolean; isSolution: boolean; san: string | null; nextFen: string | null; uci: string } {
  try {
    const chess = new Chess(fen);
    const attempt = chess.move({
      from: moveFrom as Square,
      to: moveTo as Square,
      promotion,
    });
    if (!attempt) {
      return { validChessMove: false, isSolution: false, san: null, nextFen: null, uci: '' };
    }
    const uci = `${attempt.from}${attempt.to}${attempt.promotion || ''}`;
    const isSolution = uci === expectedUci || chess.isCheckmate();
    return {
      validChessMove: true,
      isSolution,
      san: attempt.san,
      nextFen: chess.fen(),
      uci,
    };
  } catch {
    return { validChessMove: false, isSolution: false, san: null, nextFen: null, uci: '' };
  }
}

export function getSanFromUci(fen: string, uci: string): string {
  return uciToSan(fen, uci) || uci;
}
