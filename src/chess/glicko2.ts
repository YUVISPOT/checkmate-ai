/**
 * Glicko-2 rating system implementation (Prof. Mark E. Glickman).
 * Used for adaptive puzzle rating updates after each rated attempt.
 */

export interface Glicko2Rating {
  rating: number;
  rd: number;
  vol: number;
  updatedAt: number;
}

export const DEFAULT_GLICKO2_RATING: Glicko2Rating = {
  rating: 1500,
  rd: 350,
  vol: 0.06,
  updatedAt: 0,
};

const GLICKO2_SCALE = 173.7178;
const DEFAULT_TAU = 0.5;
const CONVERGENCE_TOLERANCE = 0.000001;

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function E(mu: number, muJ: number, phiJ: number): number {
  return 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
}

/**
 * Updates a player's Glicko-2 rating after a single puzzle attempt.
 * `score`: `1` for solved cleanly on first try, `0` for wrong attempt.
 */
export function updateGlicko2(
  player: Glicko2Rating,
  opponentRating: number,
  opponentRd = 75,
  score: 0 | 1,
  now = Date.now(),
  tau = DEFAULT_TAU
): { next: Glicko2Rating; delta: number } {
  const mu = (player.rating - 1500) / GLICKO2_SCALE;
  const phi = Math.max(0.05, Math.min(350 / GLICKO2_SCALE, player.rd / GLICKO2_SCALE));
  const sigma = Math.max(0.01, Math.min(0.25, player.vol));

  const muJ = (opponentRating - 1500) / GLICKO2_SCALE;
  const phiJ = Math.max(0.05, opponentRd / GLICKO2_SCALE);

  const gPhiJ = g(phiJ);
  const eVal = E(mu, muJ, phiJ);

  const v = 1 / (gPhiJ * gPhiJ * eVal * (1 - eVal));
  const delta = v * gPhiJ * (score - eVal);

  // Iterative Illinois algorithm for new volatility sigma'
  const a = Math.log(sigma * sigma);
  const f = (x: number): number => {
    const ex = Math.exp(x);
    const phiSq = phi * phi;
    const dSq = delta * delta;
    const num1 = ex * (dSq - phiSq - v - ex);
    const den1 = 2 * Math.pow(phiSq + v + ex, 2);
    return num1 / den1 - (x - a) / (tau * tau);
  };

  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0 && k < 50) {
      k += 1;
    }
    B = a - k * tau;
  }

  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > CONVERGENCE_TOLERANCE && guard < 100) {
    guard++;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }

  const newSigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * gPhiJ * (score - eVal);

  const nextRating = Math.max(100, Math.min(3500, Math.round(GLICKO2_SCALE * newMu + 1500)));
  const nextRd = Math.max(30, Math.min(350, Math.round(GLICKO2_SCALE * newPhi)));

  return {
    next: {
      rating: nextRating,
      rd: nextRd,
      vol: Number(newSigma.toFixed(6)),
      updatedAt: now,
    },
    delta: nextRating - Math.round(player.rating),
  };
}
