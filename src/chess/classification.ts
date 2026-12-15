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
 * Converts Stockfish scoreCp + mateIn (already from mover's perspective)
 * into Win Probability [0, 100].
 */
export function evalToWinPercent(scoreCpMover: number, mateInMover: number | null): number {
  if (mateInMover !== null) {
    return mateInMover > 0 ? 100 : 0;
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
  secondBestCpMover: number | null;
  materialSacrificed: boolean;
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
    secondBestCpMover,
    materialSacrificed,
    thresholds,
  } = input;

  const winPctBefore = evalToWinPercent(cpBeforeMover, mateInBeforeMover);
  const winPctAfter = evalToWinPercent(cpAfterMover, mateInAfterMover);
  const winPctLoss = Math.max(0, winPctBefore - winPctAfter);

  const clampedBefore =
    mateInBeforeMover !== null ? (mateInBeforeMover > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, cpBeforeMover));
  const clampedAfter =
    mateInAfterMover !== null ? (mateInAfterMover > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, cpAfterMover));
  const cpLoss = Math.max(0, clampedBefore - clampedAfter);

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

  const isBest = playedUci === bestMoveUci;
  const accuracy = isBest ? 100 : winLossToAccuracy(winPctLoss);

  // Check Missed Win: had clear winning edge (>= 78% win prob or mate) and dropped substantially without winning
  const hadClearWin = winPctBefore >= 78 || (mateInBeforeMover !== null && mateInBeforeMover > 0);
  const stillWinning = winPctAfter >= 85 || (mateInAfterMover !== null && mateInAfterMover > 0);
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

  // Objective threshold checks for errors (requires meaningful win-probability drop as well as CP loss)
  if (!isBest && (winPctLoss >= 18 || (cpLoss >= thresholds.blunderCp && winPctLoss >= 7))) {
    return {
      classification: 'Blunder',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  if (!isBest && (winPctLoss >= 9 || (cpLoss >= thresholds.mistakeCp && winPctLoss >= 4))) {
    return {
      classification: 'Mistake',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  if (!isBest && (winPctLoss >= 4.5 || (cpLoss >= thresholds.inaccuracyCp && winPctLoss >= 2.2))) {
    return {
      classification: 'Inaccuracy',
      cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      accuracy,
    };
  }

  // Objective Brilliant check: sacrifices material, maintains/improves non-losing position, and is top move (cpLoss <= 15)
  if (
    materialSacrificed &&
    cpLoss <= 15 &&
    cpAfterMover >= -30 &&
    winPctBefore < 92 // Not already an overwhelming +10 blowout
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

  // Objective Great Move check: played the best move and the 2nd best engine option was significantly worse (>= 12% win prob gap or >= 110cp)
  if (isBest && secondBestCpMover !== null) {
    const secondWinPct = cpToWinPercent(secondBestCpMover);
    const gapWinPct = winPctAfter - secondWinPct;
    const gapCp = cpAfterMover - secondBestCpMover;
    if ((gapWinPct >= 12 || gapCp >= 110) && winPctBefore >= 20 && winPctBefore <= 88) {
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

  if (isBest || cpLoss <= 10) {
    return {
      classification: 'Best',
      cpLoss: isBest ? 0 : cpLoss,
      winPctBefore,
      winPctAfter,
      winPctLoss: isBest ? 0 : winPctLoss,
      accuracy: isBest ? 100 : accuracy,
    };
  }

  if (cpLoss <= 25 && winPctLoss <= 2) {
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
