import type { ClassificationThresholds, MoveClassification } from './types';

export const DEFAULT_THRESHOLDS: ClassificationThresholds = {
  inaccuracyCp: 50,
  mistakeCp: 120,
  blunderCp: 250,
};

/**
 * Converts centipawns (from a player's perspective) into Win Probability [0, 100]
 * using the standard logistic win-expectancy curve.
 */
export function cpToWinPercent(cp: number): number {
  const clamped = Math.max(-2000, Math.min(2000, cp));
  const win = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.max(0, Math.min(100, win));
}

/**
 * Converts Stockfish WDL permille [win, draw, loss] (already oriented to the player)
 * into expected score [0, 100] = (W + 0.5 * D) / total * 100.
 */
export function wdlToWinPercent(wdl: [number, number, number]): number {
  const total = wdl[0] + wdl[1] + wdl[2];
  if (total <= 0) return 50;
  const pct = ((wdl[0] + 0.5 * wdl[1]) / total) * 100;
  return Math.max(0, Math.min(100, Number(pct.toFixed(2))));
}

/**
 * Converts Stockfish scoreCp + mateIn + optional WDL (from mover's perspective)
 * into Win Probability [0, 100]. Prefers actual Stockfish WDL when available.
 */
export function evalToWinPercent(
  scoreCpMover: number,
  mateInMover: number | null,
  wdlMover?: [number, number, number]
): number {
  if (mateInMover !== null) {
    return mateInMover > 0 ? 100 : 0;
  }
  if (wdlMover && wdlMover[0] + wdlMover[1] + wdlMover[2] > 0) {
    return wdlToWinPercent(wdlMover);
  }
  return cpToWinPercent(scoreCpMover);
}

/**
 * Open, transparent Checkmate AI Accuracy formula (distinct from Chess.com CAPS).
 * Computes move accuracy [0, 100] from Win Probability Loss.
 */
export function winLossToAccuracy(winPctLoss: number): number {
  if (winPctLoss <= 0) return 100;
  const raw = 103.1668 * Math.exp(-0.04354 * winPctLoss) - 3.1669;
  return Math.max(0, Math.min(100, Number(raw.toFixed(1))));
}

export interface ClassificationInput {
  isBook: boolean;
  playedUci: string;
  bestMoveUci: string;
  cpBeforeMover: number;
  cpAfterMover: number;
  mateInBeforeMover: number | null;
  mateInAfterMover: number | null;
  wdlBeforeMover?: [number, number, number];
  wdlAfterMover?: [number, number, number];
  secondBestCpMover: number | null;
  secondBestWdlMover?: [number, number, number];
  materialSacrificed: boolean;
  isCheckmate?: boolean;
  thresholds: ClassificationThresholds;
}

export interface ClassificationResult {
  classification: MoveClassification;
  cpLoss: number;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
  accuracy: number;
}

export function classifyMove(input: ClassificationInput): ClassificationResult {
  const {
    isBook,
    playedUci,
    bestMoveUci,
    cpBeforeMover,
    cpAfterMover,
    mateInBeforeMover,
    mateInAfterMover,
    wdlBeforeMover,
    wdlAfterMover,
    secondBestCpMover,
    secondBestWdlMover,
    materialSacrificed,
    isCheckmate = false,
    thresholds,
  } = input;

  const winPctBefore = evalToWinPercent(cpBeforeMover, mateInBeforeMover, wdlBeforeMover);
  const winPctAfter = isCheckmate
    ? 100
    : evalToWinPercent(cpAfterMover, mateInAfterMover, wdlAfterMover);
  const winPctLoss = isCheckmate ? 0 : Math.max(0, Number((winPctBefore - winPctAfter).toFixed(2)));

  const clampedBefore =
    mateInBeforeMover !== null ? (mateInBeforeMover > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, cpBeforeMover));
  const clampedAfter =
    isCheckmate
      ? 1000
      : mateInAfterMover !== null
        ? mateInAfterMover > 0
          ? 1000
          : -1000
        : Math.max(-1000, Math.min(1000, cpAfterMover));
  const cpLoss = isCheckmate ? 0 : Math.max(0, clampedBefore - clampedAfter);

  if (isBook) {
    return {
      classification: 'Book',
      cpLoss: 0,
      winPctBefore,
      winPctAfter,
      winPctLoss: 0,
      accuracy: 100,
    };
  }

  // Delivering checkmate on the board is always top quality
  if (isCheckmate) {
    return {
      classification: materialSacrificed ? 'Brilliant' : 'Best',
      cpLoss: 0,
      winPctBefore,
      winPctAfter: 100,
      winPctLoss: 0,
      accuracy: 100,
    };
  }

  const isBest = Boolean(bestMoveUci) && playedUci === bestMoveUci;
  const accuracy = isBest ? 100 : winLossToAccuracy(winPctLoss);

  // Position remains overwhelmingly winning even if a faster forced mate wasn't taken
  const overwhelminglyWinningAfter =
    (mateInAfterMover !== null && mateInAfterMover > 0) ||
    cpAfterMover >= 550 ||
    winPctAfter >= 90;

  // Check Missed Win: had clear winning edge (>= 78% win prob or mate) and dropped out of a winning position
  const hadClearWin = winPctBefore >= 78 || (mateInBeforeMover !== null && mateInBeforeMover > 0);
  const stillWinning =
    winPctAfter >= 85 ||
    cpAfterMover >= 500 ||
    (mateInAfterMover !== null && mateInAfterMover > 0);

  if (!isBest && hadClearWin && !stillWinning && winPctLoss >= 14) {
    return {
      classification: 'Missed Win',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  // Objective threshold checks for errors (guarded against false-flagging moves that stay +5.5 or better)
  if (
    !isBest &&
    !overwhelminglyWinningAfter &&
    (winPctLoss >= 18 || (cpLoss >= thresholds.blunderCp && winPctLoss >= 7))
  ) {
    return {
      classification: 'Blunder',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  if (
    !isBest &&
    !overwhelminglyWinningAfter &&
    (winPctLoss >= 9 || (cpLoss >= thresholds.mistakeCp && winPctLoss >= 4))
  ) {
    return {
      classification: 'Mistake',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  if (
    !isBest &&
    !(mateInAfterMover !== null && mateInAfterMover > 0) &&
    cpAfterMover < 750 &&
    (winPctLoss >= 4.5 || (cpLoss >= thresholds.inaccuracyCp && winPctLoss >= 2.2))
  ) {
    return {
      classification: 'Inaccuracy',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  // Objective Brilliant check: sacrifices material, maintains/improves non-losing position, and is near-best (cpLoss <= 15)
  const nonLosingAfter =
    (mateInAfterMover !== null && mateInAfterMover > 0) || cpAfterMover >= -30;
  if (
    materialSacrificed &&
    cpLoss <= 15 &&
    nonLosingAfter &&
    winPctBefore < 92 // Not already an overwhelming blowout
  ) {
    return {
      classification: 'Brilliant',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy: Math.max(accuracy, 99),
    };
  }

  // Objective Great Move check: played best move and 2nd best option was significantly worse (>= 12% win prob gap or >= 110cp),
  // including crucial defensive saves (winPctBefore >= 8).
  if (isBest && secondBestCpMover !== null) {
    const secondMate = secondBestCpMover >= 9000 ? 1 : secondBestCpMover <= -9000 ? -1 : null;
    const secondWinPct = evalToWinPercent(secondBestCpMover, secondMate, secondBestWdlMover);
    const gapWinPct = winPctAfter - secondWinPct;
    const gapCp = clampedAfter - Math.max(-1000, Math.min(1000, secondBestCpMover));
    if ((gapWinPct >= 12 || gapCp >= 110) && winPctBefore >= 8 && winPctBefore <= 90) {
      return {
        classification: 'Great',
        cpLoss: 0,
        winPctBefore,
        winPctAfter,
        winPctLoss: 0,
        accuracy: 100,
      };
    }
  }

  if (isBest || (cpLoss <= 10 && winPctLoss <= 1)) {
    return {
      classification: 'Best',
      cpLoss: isBest ? 0 : cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss: isBest ? 0 : winPctLoss,
      accuracy: isBest ? 100 : accuracy,
    };
  }

  if (cpLoss <= 25 && winPctLoss <= 2.5) {
    return {
      classification: 'Excellent',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  return {
    classification: 'Good',
    cpLoss,
    winPctBefore,
    winPctAfter,
    winPctLoss,
    accuracy,
  };
}

export function formatEval(scoreCpWhite: number, mateInWhite: number | null): string {
  if (mateInWhite !== null) {
    return mateInWhite > 0 ? `M${mateInWhite}` : `-M${Math.abs(mateInWhite)}`;
  }
  const tenths = Math.round(scoreCpWhite / 10);
  const pawns = tenths / 10;
  const sign = pawns > 0 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}
