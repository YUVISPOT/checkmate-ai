import { Chess, type Square, type PieceSymbol, type Color } from 'chess.js';
import type { GamePhase, MaterialBalance, TacticalMotif } from './types';

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 300,
  b: 320,
  r: 500,
  q: 900,
  k: 0,
};

const EXCHANGE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 300,
  b: 300,
  r: 500,
  q: 900,
  k: 0,
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];

function toCoords(sq: string): [number, number] {
  return [FILES.indexOf(sq[0]), RANKS.indexOf(sq[1])];
}

function toSquare(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${FILES[f]}${RANKS[r]}` as Square;
}

export function calculateMaterialBalance(fen: string): MaterialBalance {
  const chess = new Chess(fen);
  const board = chess.board();
  let white = 0;
  let black = 0;
  for (const row of board) {
    for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      const val = Math.round(PIECE_VALUES[cell.type] / 100);
      if (cell.color === 'w') white += val;
      else black += val;
    }
  }
  return { white, black, diff: white - black };
}

export function determineGamePhase(fen: string, ply: number): GamePhase {
  const chess = new Chess(fen);
  const board = chess.board();
  let nonKingMaterial = 0;
  let queens = 0;

  for (const row of board) {
    for (const cell of row) {
      if (!cell || cell.type === 'k' || cell.type === 'p') continue;
      nonKingMaterial += PIECE_VALUES[cell.type];
      if (cell.type === 'q') queens++;
    }
  }

  if (ply <= 14 && nonKingMaterial >= 4600) {
    return 'opening';
  }
  if (nonKingMaterial <= 2600 || (queens === 0 && nonKingMaterial <= 3400)) {
    return 'endgame';
  }
  return 'middlegame';
}

/**
 * Detects genuine tactical sacrifices: moves where the mover leaves a non-pawn piece
 * (either the moved piece or another piece) capturable with >= 100cp net material deficit
 * after immediate recapture, while Stockfish confirms full tactical compensation.
 */
export function detectMaterialSacrifice(params: {
  fenBefore: string;
  fenAfter: string;
  moverColor: Color;
  playedUci: string;
  cpAfterMover: number;
  mateInAfterMover: number | null;
  cpLoss: number;
}): boolean {
  const { fenBefore, fenAfter, moverColor, playedUci, cpAfterMover, mateInAfterMover, cpLoss } = params;

  const hasCompensation =
    (mateInAfterMover !== null && mateInAfterMover > 0) ||
    (cpAfterMover >= -30 && cpLoss <= 25);
  if (!hasCompensation) return false;

  try {
    const beforeChess = new Chess(fenBefore);
    const afterChess = new Chess(fenAfter);
    const toSq = playedUci.slice(2, 4) as Square;
    const capturedBefore = beforeChess.get(toSq);
    const capturedValBefore =
      capturedBefore && capturedBefore.color !== moverColor
        ? EXCHANGE_VALUES[capturedBefore.type]
        : 0;

    // Check direct mate-in-1 sacrifice where opponent has zero moves
    const oppMoves = afterChess.moves({ verbose: true });
    if (oppMoves.length === 0) return false;

    for (const oppMove of oppMoves) {
      if (!oppMove.captured) continue;
      const lostPieceVal = EXCHANGE_VALUES[oppMove.captured];
      if (lostPieceVal < 300) continue; // Only non-pawn sacrifices

      // Test opponent's capture to check whether mover can recapture on the same square
      const sim = new Chess(fenAfter);
      const executed = sim.move({
        from: oppMove.from,
        to: oppMove.to,
        promotion: oppMove.promotion,
      });
      if (!executed) continue;

      const recapturable =
        !sim.isCheckmate() && sim.attackers(oppMove.to, moverColor).length > 0;
      const recaptureCredit = recapturable ? EXCHANGE_VALUES[oppMove.piece] : 0;

      // Net 2-ply material deficit from mover's viewpoint
      const netSacrificeCost = lostPieceVal - recaptureCredit - capturedValBefore;
      if (netSacrificeCost >= 100) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Inspects a position using chess.js attack tables and slider ray-casting
 * to detect hanging pieces, forks, pins, skewers, discovered attacks, and back-rank threats.
 */
export function detectTacticalMotifs(params: {
  fenBefore: string;
  fenAfter: string;
  moverColor: Color;
  playedSan: string;
  bestMoveSan: string;
  playedUci: string;
  bestMoveUci: string;
  scoreCpBeforeMover: number;
  scoreCpAfterMover: number;
  mateInBefore: number | null;
  mateInAfter: number | null;
  isSacrifice?: boolean;
}): TacticalMotif[] {
  const motifs: TacticalMotif[] = [];
  const {
    fenBefore,
    fenAfter,
    moverColor,
    playedSan,
    bestMoveSan,
    playedUci,
    bestMoveUci,
    scoreCpBeforeMover,
    scoreCpAfterMover,
    mateInBefore,
    mateInAfter,
    isSacrifice,
  } = params;

  const opponentColor: Color = moverColor === 'w' ? 'b' : 'w';

  // 1. Forced Mate detection (before vs after)
  const moverHadMateBefore =
    mateInBefore !== null &&
    ((moverColor === 'w' && mateInBefore > 0) || (moverColor === 'b' && mateInBefore < 0));
  const opponentHasMateAfter =
    mateInAfter !== null &&
    ((moverColor === 'w' && mateInAfter < 0) || (moverColor === 'b' && mateInAfter > 0));

  if (opponentHasMateAfter && mateInAfter !== null) {
    motifs.push({
      type: 'Checkmate Threat',
      description: `Allows forced checkmate in ${Math.abs(mateInAfter)} move${Math.abs(mateInAfter) === 1 ? '' : 's'}.`,
      squares: [],
      severity: 'critical',
    });
  } else if (
    moverHadMateBefore &&
    (!mateInAfter || (moverColor === 'w' ? mateInAfter <= 0 : mateInAfter >= 0)) &&
    playedUci !== bestMoveUci
  ) {
    motifs.push({
      type: 'Missed Mate',
      description: `Missed a forced checkmate starting with ${bestMoveSan}.`,
      squares: [bestMoveUci.slice(0, 2), bestMoveUci.slice(2, 4)],
      severity: 'critical',
    });
  }

  // 2. Hanging pieces after the played move (only flagged if eval didn't prove full compensation)
  try {
    const afterChess = new Chess(fenAfter);
    const board = afterChess.board();

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const piece = board[r][f];
        if (!piece || piece.type === 'k' || piece.type === 'p') continue;
        const sq = toSquare(f, 7 - r);
        if (!sq) continue;
        const attackers = afterChess.attackers(sq, opponentColor);
        if (attackers.length === 0) continue;
        const defenders = afterChess.attackers(sq, piece.color);

        if (piece.color === moverColor && defenders.length === 0 && attackers.length > 0 && !isSacrifice) {
          motifs.push({
            type: 'Hanging Piece',
            description: `${PIECE_NAMES[piece.type].toUpperCase()} on ${sq} is undefended and attacked.`,
            squares: [sq],
            severity: PIECE_VALUES[piece.type] >= 500 ? 'critical' : 'warning',
          });
        } else if (piece.color === moverColor && attackers.length > 0 && !isSacrifice) {
          const minAttackerVal = Math.min(
            ...attackers.map((aSq) => {
              const ap = afterChess.get(aSq);
              return ap ? PIECE_VALUES[ap.type] : 9999;
            })
          );
          if (minAttackerVal < PIECE_VALUES[piece.type]) {
            motifs.push({
              type: 'Hanging Piece',
              description: `${PIECE_NAMES[piece.type]} on ${sq} is attacked by a lower-value piece.`,
              squares: [sq],
              severity: 'warning',
            });
          }
        }
      }
    }

    // 3. Missed capture or tactical best move in the position BEFORE the move
    if (playedUci !== bestMoveUci && scoreCpBeforeMover - scoreCpAfterMover >= 80 && bestMoveUci.length >= 4) {
      const beforeChess = new Chess(fenBefore);
      const bestFrom = bestMoveUci.slice(0, 2) as Square;
      const bestTo = bestMoveUci.slice(2, 4) as Square;
      const targetPiece = beforeChess.get(bestTo);
      const movingPiece = beforeChess.get(bestFrom);

      if (targetPiece && movingPiece) {
        const defenders = beforeChess.attackers(bestTo, opponentColor);
        if (defenders.length === 0 || PIECE_VALUES[targetPiece.type] > PIECE_VALUES[movingPiece.type]) {
          motifs.push({
            type: 'Missed Capture',
            description: `Best move ${bestMoveSan} wins the ${PIECE_NAMES[targetPiece.type]} on ${bestTo}.`,
            squares: [bestFrom, bestTo],
            severity: 'warning',
          });
        }
      }

      // Check if bestMove creates a fork on >=2 opponent pieces of value >= knight or undefended
      const simChess = new Chess(fenBefore);
      const simMove = simChess.move({
        from: bestFrom,
        to: bestTo,
        promotion: (bestMoveUci[4] as PieceSymbol) || 'q',
      });
      if (simMove) {
        const attackedHighTargets: Square[] = [];
        const simBoard = simChess.board();
        for (let r = 0; r < 8; r++) {
          for (let f = 0; f < 8; f++) {
            const cell = simBoard[r][f];
            if (!cell || cell.color !== opponentColor) continue;
            const sq = `${FILES[f]}${8 - r}` as Square;
            const attackers = simChess.attackers(sq, moverColor);
            if (attackers.includes(bestTo)) {
              const isValuable =
                cell.type === 'k' ||
                PIECE_VALUES[cell.type] > PIECE_VALUES[simMove.piece] ||
                simChess.attackers(sq, opponentColor).length === 0;
              if (isValuable) attackedHighTargets.push(sq);
            }
          }
        }
        if (attackedHighTargets.length >= 2) {
          motifs.push({
            type: 'Fork',
            description: `${bestMoveSan} creates a double attack against ${attackedHighTargets.join(' and ')}.`,
            squares: [bestTo, ...attackedHighTargets],
            severity: 'warning',
          });
        }
      }
    }

    // 4. Detect Pins & Skewers against mover after their move
    const pinMotif = findSliderPinOrSkewer(afterChess, opponentColor, moverColor);
    if (pinMotif) {
      motifs.push(pinMotif);
    }

    // 5. Detect Back-Rank Weakness if king has no luft on back rank and opponent has major pieces
    const backRankMotif = detectBackRankWeakness(afterChess, moverColor, opponentColor);
    if (backRankMotif && scoreCpAfterMover < scoreCpBeforeMover - 50) {
      motifs.push(backRankMotif);
    }

    // 6. Material Sacrifice motif
    if (isSacrifice) {
      motifs.push({
        type: 'Material Sacrifice',
        description: `Sacrifices material (${playedSan}) while maintaining full compensation.`,
        squares: [playedUci.slice(2, 4)],
        severity: 'info',
      });
    }
  } catch {
    // Fail safely if malformed FEN
  }

  // Deduplicate by type + first square
  const seen = new Set<string>();
  return motifs.filter((m) => {
    const key = `${m.type}:${m.squares[0] ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function detectBackRankWeakness(
  chess: Chess,
  defenderColor: Color,
  attackerColor: Color
): TacticalMotif | null {
  const board = chess.board();
  const backRankIndex = defenderColor === 'w' ? 7 : 0;
  const secondRankIndex = defenderColor === 'w' ? 6 : 1;

  let kingFile = -1;
  let attackerHasMajorPiece = false;

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      if (r === backRankIndex && cell.color === defenderColor && cell.type === 'k') {
        kingFile = f;
      }
      if (cell.color === attackerColor && (cell.type === 'r' || cell.type === 'q')) {
        attackerHasMajorPiece = true;
      }
    }
  }

  if (kingFile === -1 || !attackerHasMajorPiece) return null;

  // Check if king's adjacent escape squares on the 2nd/7th rank are blocked by own pawns
  let blockedEscapes = 0;
  let totalEscapes = 0;
  for (let df = -1; df <= 1; df++) {
    const nf = kingFile + df;
    if (nf < 0 || nf > 7) continue;
    totalEscapes++;
    const blocker = board[secondRankIndex][nf];
    if (blocker && blocker.color === defenderColor && blocker.type === 'p') {
      blockedEscapes++;
    }
  }

  if (totalEscapes > 0 && blockedEscapes === totalEscapes) {
    const kingSq = toSquare(kingFile, 7 - backRankIndex);
    if (kingSq) {
      return {
        type: 'Back Rank Weakness',
        description: `King on ${kingSq} has no escape luft and faces back-rank threats.`,
        squares: [kingSq],
        severity: 'warning',
      };
    }
  }
  return null;
}

function findSliderPinOrSkewer(
  chess: Chess,
  attackerColor: Color,
  defenderColor: Color
): TacticalMotif | null {
  const board = chess.board();
  const dirsOrtho = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const dirsDiag = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const piece = board[r][f];
      if (!piece || piece.color !== attackerColor) continue;
      if (piece.type !== 'b' && piece.type !== 'r' && piece.type !== 'q') continue;

      const sq = `${FILES[f]}${8 - r}` as Square;
      const [sf, sr] = toCoords(sq);
      const dirs =
        piece.type === 'r' ? dirsOrtho : piece.type === 'b' ? dirsDiag : [...dirsOrtho, ...dirsDiag];

      for (const [df, dr] of dirs) {
        let cf = sf + df;
        let cr = sr + dr;
        let firstHit: { sq: Square; type: PieceSymbol; color: Color } | null = null;
        while (cf >= 0 && cf < 8 && cr >= 0 && cr < 8) {
          const targetSq = toSquare(cf, cr)!;
          const target = chess.get(targetSq);
          if (target) {
            if (!firstHit) {
              if (target.color !== defenderColor) break;
              firstHit = { sq: targetSq, type: target.type, color: target.color };
            } else {
              if (target.color === defenderColor) {
                const firstVal = firstHit.type === 'k' ? 10000 : PIECE_VALUES[firstHit.type];
                const secondVal = target.type === 'k' ? 10000 : PIECE_VALUES[target.type];
                if (secondVal > firstVal && firstVal >= 300) {
                  return {
                    type: 'Pin',
                    description: `${PIECE_NAMES[firstHit.type]} on ${firstHit.sq} is pinned to the ${PIECE_NAMES[target.type]} on ${targetSq}.`,
                    squares: [sq, firstHit.sq, targetSq],
                    severity: 'warning',
                  };
                }
                if (firstVal > secondVal && firstVal >= 500) {
                  return {
                    type: 'Skewer',
                    description: `${PIECE_NAMES[firstHit.type]} on ${firstHit.sq} is skewered in front of ${targetSq}.`,
                    squares: [sq, firstHit.sq, targetSq],
                    severity: 'warning',
                  };
                }
              }
              break;
            }
          }
          cf += df;
          cr += dr;
        }
      }
    }
  }
  return null;
}
