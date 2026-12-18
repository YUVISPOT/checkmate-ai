import { evalToWinPercent } from './classification';
import type {
  AnalyzedMove,
  GameHeaders,
  GamePhase,
  GameRecord,
  MoveClassification,
  PieceColor,
} from './types';

export type PhaseRatingTier = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'none';

export interface PlayerPhaseInsight {
  tier: PhaseRatingTier;
  accuracy: number | null;
  moveCount: number;
  note: string;
}

export interface PhaseInsightRow {
  key: 'opening' | 'tactics' | 'strategy' | 'endgame';
  label: string;
  white: PlayerPhaseInsight;
  black: PlayerPhaseInsight;
}

export interface ReviewMomentHighlight {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  label: string;
  detail: string;
  classification: MoveClassification;
}

export interface GameReviewReport {
  biggestBlunder: ReviewMomentHighlight | null;
  biggestMistake: ReviewMomentHighlight | null;
  missedWinningOpportunity: ReviewMomentHighlight | null;
  turningPoint: ReviewMomentHighlight | null;
  bestMove: ReviewMomentHighlight | null;
  bestTacticalOpportunity: ReviewMomentHighlight | null;
  openingMistakes: ReviewMomentHighlight[];
  middlegameWeaknesses: ReviewMomentHighlight[];
  endgameMistakes: ReviewMomentHighlight[];
  positionControl: {
    whiteWinningPlies: number;
    balancedPlies: number;
    blackWinningPlies: number;
    summary: string;
  };
}

export const CLASSIFICATION_DISPLAY_ORDER: Array<{
  key: MoveClassification;
  label: string;
}> = [
  { key: 'Brilliant', label: 'Brilliant' },
  { key: 'Great', label: 'Great' },
  { key: 'Book', label: 'Book' },
  { key: 'Best', label: 'Best' },
  { key: 'Excellent', label: 'Excellent' },
  { key: 'Good', label: 'Good' },
  { key: 'Inaccuracy', label: 'Inaccuracy' },
  { key: 'Mistake', label: 'Mistake' },
  { key: 'Missed Win', label: 'Miss' },
  { key: 'Blunder', label: 'Blunder' },
];

export function estimateGameRating(params: {
  accuracy: number;
  acpl: number;
  baseElo?: number;
  blunders: number;
}): number {
  const { accuracy, acpl, baseElo, blunders } = params;
  const anchor = baseElo && baseElo >= 400 && baseElo <= 3200 ? baseElo : 1200;
  // Blend accuracy performance (400..2600) with player's anchor Elo if known
  const perfScore = Math.max(
    350,
    Math.min(2750, 400 + Math.pow(Math.max(0, accuracy) / 100, 1.85) * 2150 - blunders * 45 - Math.min(180, acpl) * 1.1)
  );
  const blended = baseElo ? anchor * 0.45 + perfScore * 0.55 : perfScore;
  return Math.max(300, Math.min(2800, Math.round(blended / 50) * 50));
}

function tierFromStats(accuracy: number, blunders: number, mistakes: number, count: number): PhaseRatingTier {
  if (count === 0) return 'none';
  if (blunders >= 2 || accuracy < 62) return 'blunder';
  if (blunders === 1 || mistakes >= 2 || accuracy < 74) return 'mistake';
  if (mistakes === 1 || accuracy < 83) return 'inaccuracy';
  if (accuracy >= 94) return 'best';
  if (accuracy >= 88) return 'excellent';
  return 'good';
}

function summarizeMoves(moves: AnalyzedMove[]): PlayerPhaseInsight {
  if (moves.length === 0) {
    return { tier: 'none', accuracy: null, moveCount: 0, note: 'Not reached' };
  }
  const avgAcc = Number(
    (moves.reduce((acc, m) => acc + m.accuracy, 0) / moves.length).toFixed(1)
  );
  const blunders = moves.filter((m) => m.classification === 'Blunder' || m.classification === 'Missed Win').length;
  const mistakes = moves.filter((m) => m.classification === 'Mistake').length;
  const brilliantOrGreat = moves.filter(
    (m) => m.classification === 'Brilliant' || m.classification === 'Great'
  ).length;

  let tier = tierFromStats(avgAcc, blunders, mistakes, moves.length);
  if (brilliantOrGreat > 0 && blunders === 0 && avgAcc >= 86) {
    tier = 'best';
  }

  let note = `${avgAcc}% accuracy`;
  if (blunders > 0) {
    note = `${blunders} blunder${blunders > 1 ? 's' : ''} (${avgAcc}%)`;
  } else if (mistakes > 0) {
    note = `${mistakes} mistake${mistakes > 1 ? 's' : ''} (${avgAcc}%)`;
  } else if (brilliantOrGreat > 0) {
    note = `Sharp play (${avgAcc}%)`;
  }

  return {
    tier,
    accuracy: avgAcc,
    moveCount: moves.length,
    note,
  };
}

function summarizeTactics(moves: AnalyzedMove[]): PlayerPhaseInsight {
  const tacticalMoves = moves.filter(
    (m) =>
      m.tacticalMotifs.length > 0 ||
      m.classification === 'Brilliant' ||
      m.classification === 'Great' ||
      m.classification === 'Missed Win' ||
      m.classification === 'Blunder' ||
      m.isCapture ||
      m.isCheck
  );
  if (tacticalMoves.length === 0) {
    return summarizeMoves(moves);
  }
  const insight = summarizeMoves(tacticalMoves);
  const wins = tacticalMoves.filter(
    (m) => m.classification === 'Brilliant' || m.classification === 'Great'
  ).length;
  const missed = tacticalMoves.filter(
    (m) => m.classification === 'Missed Win' || m.classification === 'Blunder'
  ).length;

  if (wins > 0 && missed === 0) {
    return { ...insight, note: `${wins} key tactic${wins > 1 ? 's' : ''} found` };
  }
  if (missed > 0) {
    return { ...insight, note: `${missed} tactical slip${missed > 1 ? 's' : ''}` };
  }
  return insight;
}

function filterPhase(moves: AnalyzedMove[], color: PieceColor, phase: GamePhase): AnalyzedMove[] {
  return moves.filter((m) => m.color === color && m.phase === phase);
}

export function computePhaseInsights(moves: AnalyzedMove[]): PhaseInsightRow[] {
  const wMoves = moves.filter((m) => m.color === 'w');
  const bMoves = moves.filter((m) => m.color === 'b');

  return [
    {
      key: 'opening',
      label: 'Opening',
      white: summarizeMoves(filterPhase(moves, 'w', 'opening')),
      black: summarizeMoves(filterPhase(moves, 'b', 'opening')),
    },
    {
      key: 'tactics',
      label: 'Tactics',
      white: summarizeTactics(wMoves),
      black: summarizeTactics(bMoves),
    },
    {
      key: 'strategy',
      label: 'Strategy',
      white: summarizeMoves(filterPhase(moves, 'w', 'middlegame')),
      black: summarizeMoves(filterPhase(moves, 'b', 'middlegame')),
    },
    {
      key: 'endgame',
      label: 'Endgame',
      white: summarizeMoves(filterPhase(moves, 'w', 'endgame')),
      black: summarizeMoves(filterPhase(moves, 'b', 'endgame')),
    },
  ];
}

function moveLabel(m: AnalyzedMove): string {
  return `${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san}`;
}

function toHighlight(m: AnalyzedMove, detail: string): ReviewMomentHighlight {
  return {
    ply: m.ply,
    moveNumber: m.moveNumber,
    color: m.color,
    label: moveLabel(m),
    detail,
    classification: m.classification,
  };
}

export function computeGameReviewReport(
  analysis: NonNullable<GameRecord['analysis']>
): GameReviewReport {
  const moves = analysis.moves;

  const blunders = moves
    .filter((m) => m.classification === 'Blunder')
    .sort((a, b) => b.winPctLoss - a.winPctLoss || b.cpLoss - a.cpLoss);
  const biggestBlunder = blunders[0]
    ? toHighlight(
        blunders[0],
        `Cost ${blunders[0].winPctLoss.toFixed(1)}% win prob (-${(blunders[0].cpLoss / 100).toFixed(1)}). Best: ${blunders[0].bestMoveSan}`
      )
    : null;

  const mistakes = moves
    .filter((m) => m.classification === 'Mistake')
    .sort((a, b) => b.winPctLoss - a.winPctLoss || b.cpLoss - a.cpLoss);
  const biggestMistake = mistakes[0]
    ? toHighlight(
        mistakes[0],
        `Lost ${mistakes[0].winPctLoss.toFixed(1)}% win prob (-${mistakes[0].cpLoss}cp). Best: ${mistakes[0].bestMoveSan}`
      )
    : null;

  const missedWins = moves
    .filter((m) => m.classification === 'Missed Win')
    .sort((a, b) => b.winPctLoss - a.winPctLoss || b.cpLoss - a.cpLoss);
  const missedWinningOpportunity = missedWins[0]
    ? toHighlight(
        missedWins[0],
        `Dropped from ${missedWins[0].winPctBefore.toFixed(0)}% win prob. Winning move: ${missedWins[0].bestMoveSan}`
      )
    : null;

  const swingCandidates = moves
    .filter(
      (m) =>
        m.classification !== 'Book' &&
        (m.winPctLoss >= 8 || m.classification === 'Brilliant' || m.classification === 'Great')
    )
    .sort((a, b) => {
      const aScore = a.winPctLoss + (a.classification === 'Brilliant' || a.classification === 'Great' ? 18 : 0);
      const bScore = b.winPctLoss + (b.classification === 'Brilliant' || b.classification === 'Great' ? 18 : 0);
      return bScore - aScore;
    });
  const turningPoint = swingCandidates[0]
    ? toHighlight(
        swingCandidates[0],
        swingCandidates[0].classification === 'Brilliant' || swingCandidates[0].classification === 'Great'
          ? `${swingCandidates[0].classification} move shifted the game decisively`
          : `Largest evaluation swing (-${swingCandidates[0].winPctLoss.toFixed(1)}% win prob); ${swingCandidates[0].bestMoveSan} kept balance`
      )
    : null;

  const topPositive = moves
    .filter(
      (m) =>
        m.classification === 'Brilliant' ||
        m.classification === 'Great' ||
        m.classification === 'Best'
    )
    .sort((a, b) => {
      const rank = (c: MoveClassification) => (c === 'Brilliant' ? 3 : c === 'Great' ? 2 : 1);
      const diff = rank(b.classification) - rank(a.classification);
      if (diff !== 0) return diff;
      const aGap = a.evalBefore.lines[1]?.scoreCp !== undefined ? Math.abs(a.cpAfter - (a.evalBefore.lines[1].scoreCp ?? 0)) : 0;
      const bGap = b.evalBefore.lines[1]?.scoreCp !== undefined ? Math.abs(b.cpAfter - (b.evalBefore.lines[1].scoreCp ?? 0)) : 0;
      return bGap - aGap || a.ply - b.ply;
    });
  const bestMove = topPositive[0]
    ? toHighlight(
        topPositive[0],
        topPositive[0].shortExplanation || `${topPositive[0].classification} choice at move ${topPositive[0].moveNumber}`
      )
    : null;

  const tacticalMove = moves.find(
    (m) =>
      m.classification === 'Brilliant' ||
      m.classification === 'Great' ||
      m.classification === 'Missed Win' ||
      m.tacticalMotifs.some((t) => t.type !== 'Material Sacrifice')
  );
  const bestTacticalOpportunity = tacticalMove
    ? toHighlight(
        tacticalMove,
        tacticalMove.tacticalMotifs[0]?.description ||
          `${tacticalMove.classification} tactical moment (engine line: ${tacticalMove.bestMoveSan})`
      )
    : null;

  const errorSet = new Set<MoveClassification>(['Inaccuracy', 'Mistake', 'Blunder', 'Missed Win']);
  const toPhaseErrors = (phase: GamePhase) =>
    moves
      .filter((m) => m.phase === phase && errorSet.has(m.classification))
      .map((m) =>
        toHighlight(m, `${m.classification} (-${m.cpLoss}cp) — best ${m.bestMoveSan}`)
      );

  const openingMistakes = toPhaseErrors('opening');
  const middlegameWeaknesses = toPhaseErrors('middlegame');
  const endgameMistakes = toPhaseErrors('endgame');

  let whiteWinningPlies = 0;
  let balancedPlies = 0;
  let blackWinningPlies = 0;
  for (const m of moves) {
    const whiteWinPct = evalToWinPercent(m.evalAfter.scoreCp, m.evalAfter.mateIn, m.evalAfter.wdl);
    if (whiteWinPct >= 62) whiteWinningPlies++;
    else if (whiteWinPct <= 38) blackWinningPlies++;
    else balancedPlies++;
  }

  let summary = 'Balanced back-and-forth contest.';
  if (whiteWinningPlies > blackWinningPlies * 2 && whiteWinningPlies >= 5) {
    summary = `White held winning control for ${whiteWinningPlies} of ${moves.length} plies.`;
  } else if (blackWinningPlies > whiteWinningPlies * 2 && blackWinningPlies >= 5) {
    summary = `Black held winning control for ${blackWinningPlies} of ${moves.length} plies.`;
  } else if (whiteWinningPlies >= 4 && blackWinningPlies >= 4) {
    summary = `Both sides held winning edges (White ${whiteWinningPlies} plies, Black ${blackWinningPlies} plies).`;
  }

  return {
    biggestBlunder,
    biggestMistake,
    missedWinningOpportunity,
    turningPoint,
    bestMove,
    bestTacticalOpportunity,
    openingMistakes,
    middlegameWeaknesses,
    endgameMistakes,
    positionControl: {
      whiteWinningPlies,
      balancedPlies,
      blackWinningPlies,
      summary,
    },
  };
}

export function buildCoachHeadline(
  analysis: NonNullable<GameRecord['analysis']>,
  headers: GameHeaders
): string {
  const { whiteAccuracy, blackAccuracy, counts, moves } = analysis;
  const wBlunders = counts.white.Blunder + counts.white['Missed Win'];
  const bBlunders = counts.black.Blunder + counts.black['Missed Win'];
  const wBrill = counts.white.Brilliant + counts.white.Great;
  const bBrill = counts.black.Brilliant + counts.black.Great;

  const earlyBrill = moves.find(
    (m) => m.ply <= 20 && (m.classification === 'Brilliant' || m.classification === 'Great')
  );
  if (earlyBrill) {
    return `Opening tactic for the win! ${earlyBrill.moveNumber}${earlyBrill.color === 'w' ? '.' : '...'} ${earlyBrill.san} set the tone early.`;
  }

  if (headers.result === '1-0' && whiteAccuracy >= 90 && wBlunders === 0) {
    return `Clinical game by ${headers.white}! ${whiteAccuracy}% accuracy with zero blunders.`;
  }
  if (headers.result === '0-1' && blackAccuracy >= 90 && bBlunders === 0) {
    return `Clinical game by ${headers.black}! ${blackAccuracy}% accuracy with zero blunders.`;
  }

  if (wBrill + bBrill >= 2) {
    return `Sharp tactical battle! ${wBrill + bBrill} brilliant or great moves decided the momentum.`;
  }

  const firstBlunder = moves.find((m) => m.classification === 'Blunder' || m.classification === 'Missed Win');
  if (firstBlunder) {
    return `A critical turning point on move ${firstBlunder.moveNumber} (${firstBlunder.san}) swung the evaluation — let's review it!`;
  }

  if (whiteAccuracy >= 85 && blackAccuracy >= 85) {
    return `Balanced, high-accuracy chess (${whiteAccuracy}% vs ${blackAccuracy}%). Let's check the subtle improvements.`;
  }

  return `Full Stockfish review ready! Step through each move to see best alternatives and tactical ideas.`;
}

export function getNextKeyMomentPly(moves: AnalyzedMove[], currentPly: number): number | null {
  const keyTypes = new Set<MoveClassification>([
    'Brilliant',
    'Great',
    'Inaccuracy',
    'Mistake',
    'Blunder',
    'Missed Win',
  ]);
  const next = moves.find((m) => m.ply > currentPly && keyTypes.has(m.classification));
  if (next) return next.ply;
  const first = moves.find((m) => keyTypes.has(m.classification));
  return first ? first.ply : null;
}
