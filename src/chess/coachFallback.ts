import { Chess } from 'chess.js';
import { formatEval } from './classification';
import type {
  AnalyzedMove,
  CoachCandidateComparison,
  CoachExplanationResponse,
  CoachLevel,
  CoachPersona,
  CoachValidatedVariation,
  GameLessonItem,
  GameLessonResponse,
  GameRecord,
  TrainingPlan,
} from './types';
import type { PlayerStatistics } from './stats';

function validateVariationFromFen(startFen: string, movesSan: string[]): { movesSan: string[]; movesUci: string[] } {
  const validSan: string[] = [];
  const validUci: string[] = [];
  try {
    const chess = new Chess(startFen);
    for (const san of movesSan.slice(0, 6)) {
      const res = chess.move(san);
      if (!res) break;
      validSan.push(res.san);
      validUci.push(`${res.from}${res.to}${res.promotion || ''}`);
    }
  } catch {
    return { movesSan: [], movesUci: [] };
  }
  return { movesSan: validSan, movesUci: validUci };
}

/**
 * Deterministic engine-grounded coaching fallback when running offline
 * or when Gemini API is unavailable/quota-limited.
 * Uses only real Stockfish evaluation data and chess.js tactical motifs.
 */
export function buildEngineFallbackExplanation(
  move: AnalyzedMove,
  level: CoachLevel,
  question?: string
): CoachExplanationResponse {
  const bestLine = move.evalBefore.lines[0]?.pvSan.slice(0, 4).join(' ') || move.bestMoveSan;
  const oppReply = move.evalAfter.lines[0]?.pvSan.slice(0, 4).join(' ') || move.evalAfter.bestMoveSan;
  const motifText = move.tacticalMotifs.map((m) => m.description).join(' ');
  const cpDelta = (move.cpLoss / 100).toFixed(2);

  let headline = `${move.san} is ${move.classification}`;
  if (move.classification === 'Best' || move.classification === 'Great' || move.classification === 'Brilliant') {
    headline = `${move.san} finds the strongest continuation`;
  } else if (move.classification === 'Book') {
    headline = `${move.san} follows established opening theory`;
  }

  let explanation = '';
  if (move.classification === 'Book') {
    explanation = `${move.san} is classified as ${move.classification} with Stockfish top line ${bestLine}.`;
  } else if (move.cpLoss <= 15) {
    explanation = `${move.san} (${move.classification}) aligns closely with Stockfish's top choice ${move.bestMoveSan} (${bestLine}), evaluating at ${(move.cpAfter / 100).toFixed(2)} pawns.`;
  } else {
    if (level === 'beginner') {
      explanation = `${move.san} is a ${move.classification} costing ${cpDelta} pawns. ${motifText || `Stockfish recommends ${move.bestMoveSan} (${bestLine}).`}`;
    } else if (level === 'intermediate') {
      explanation = `${move.san} is a ${move.classification} losing ${move.cpLoss} cp. ${motifText || `Stockfish's top line is ${bestLine}.`}`;
    } else {
      explanation = `${move.san} (${move.classification}): eval moves from ${(move.cpBefore / 100).toFixed(2)} to ${(move.cpAfter / 100).toFixed(2)} (${move.cpLoss} cp loss). ${motifText || ''} Top Stockfish line: ${bestLine}.`;
    }
  }

  if (question) {
    explanation = `Answering "${question}": ${explanation}`;
  }

  const opponentThreats =
    oppReply
      ? `Stockfish refutation PV: ${oppReply}.`
      : 'No forcing refutation PV reported by Stockfish.';

  const positionalPlan =
    move.bestMoveSan && move.bestMoveSan !== move.san
      ? `Stockfish prefers ${bestLine} over ${move.san}.`
      : `Top Stockfish continuation: ${bestLine}.`;

  const candidateComparisons: CoachCandidateComparison[] = move.evalBefore.lines
    .slice(0, 3)
    .filter((l) => l.pvSan[0])
    .map((l, idx) => ({
      moveSan: l.pvSan[0],
      evalLabel: formatEval(l.scoreCp ?? 0, l.mateIn),
      summary:
        idx === 0
          ? `Engine #1 choice (${l.pvSan.slice(0, 4).join(' ')})`
          : `Alternative #${idx + 1} (${l.pvSan.slice(0, 3).join(' ')})`,
    }));

  const validatedVariations: CoachValidatedVariation[] = [];
  if (move.evalBefore.lines[0]?.pvSan.length) {
    const check = validateVariationFromFen(move.fenBefore, move.evalBefore.lines[0].pvSan);
    if (check.movesUci.length > 0) {
      validatedVariations.push({
        label: `Best Line (${check.movesSan[0]})`,
        ...check,
      });
    }
  }
  if (move.cpLoss >= 50 && move.evalAfter.lines[0]?.pvSan.length) {
    const check = validateVariationFromFen(move.fenAfter, move.evalAfter.lines[0].pvSan);
    if (check.movesUci.length > 0) {
      validatedVariations.push({
        label: `Refutation after ${move.san}`,
        ...check,
      });
    }
  }

  return {
    headline,
    explanation: explanation.trim(),
    tacticalIdea:
      move.tacticalMotifs[0]?.description ||
      (move.bestMoveSan !== move.san
        ? `Top Stockfish move is ${move.bestMoveSan} (${bestLine}).`
        : `Follows Stockfish top line (${bestLine}).`),
    opponentThreats,
    positionalPlan,
    candidateComparisons,
    validatedVariations,
    suggestedFocus:
      move.tacticalMotifs[0]?.type
        ? `Detected tactic: ${move.tacticalMotifs[0].type} (${move.tacticalMotifs[0].description}).`
        : oppReply
          ? `Watch the Stockfish refutation line starting with ${move.evalAfter.lines[0]?.pvSan[0] || move.evalAfter.bestMoveSan}.`
          : `Compare ${move.bestMoveSan} against ${move.san}.`,
    validatedMoves: move.bestMoveSan ? [move.bestMoveSan] : [],
    source: 'engine-fallback',
  };
}

export function buildEngineFallbackTrainingPlan(stats: PlayerStatistics): TrainingPlan {
  const topWeakness = stats.weaknesses.tacticalWeaknesses[0]?.name || 'Hanging Piece';
  const worstOp = stats.worstOpening
    ? `Review your ${stats.worstOpening.eco} (${stats.worstOpening.name}) games (${stats.worstOpening.winRate}% score).`
    : 'Build a consistent repertoire for both White and Black.';

  const phaseIsEndgame = stats.weaknesses.endgameIssues >= stats.weaknesses.openingIssues;
  const phaseFocus = phaseIsEndgame ? 'Endgame' : 'Opening';
  const phaseTheme = phaseIsEndgame ? 'endgame' : 'opening';

  const normalizedWeakness = topWeakness.toLowerCase();
  let primaryTheme = 'hangingPiece';
  let primaryThemeSlug = 'hanging-piece';
  if (normalizedWeakness.includes('fork')) {
    primaryTheme = 'fork';
    primaryThemeSlug = 'fork';
  } else if (normalizedWeakness.includes('pin')) {
    primaryTheme = 'pin';
    primaryThemeSlug = 'pin';
  } else if (normalizedWeakness.includes('skewer')) {
    primaryTheme = 'skewer';
    primaryThemeSlug = 'skewer';
  } else if (normalizedWeakness.includes('back rank')) {
    primaryTheme = 'backRankMate';
    primaryThemeSlug = 'back-rank mate';
  } else if (normalizedWeakness.includes('mate')) {
    primaryTheme = 'mateIn2';
    primaryThemeSlug = 'checkmate';
  } else if (normalizedWeakness.includes('discovered')) {
    primaryTheme = 'discoveredAttack';
    primaryThemeSlug = 'discovered-attack';
  }

  return {
    id: `plan_${Date.now()}`,
    generatedAt: Date.now(),
    source: 'engine-fallback',
    summary:
      stats.analyzedGames > 0
        ? `Across ${stats.analyzedGames} analyzed games (${stats.avgAccuracy}% avg accuracy, ${stats.avgAcpl} ACPL), your biggest opportunity is reducing ${topWeakness.toLowerCase()} errors (${stats.blundersPerGame} blunders/game).`
        : 'Import and analyze at least one game to unlock weakness-tailored training metrics. Meanwhile, practice targeted tactical drills below.',
    primaryWeakness: topWeakness,
    openingRecommendation: worstOp,
    tasks: [
      {
        id: 'task_puzzles',
        title: `Drill 5 ${primaryThemeSlug} puzzles`,
        category: 'Tactics',
        description: `Launch a pre-filtered ${topWeakness.toLowerCase()} session in Puzzle Trainer and auto-complete this task.`,
        targetCount: 5,
        completed: false,
        puzzleTheme: primaryTheme,
        progressCount: 0,
      },
      {
        id: 'task_blunder_check',
        title: 'Drill 3 Checkmate & Fork Tactics',
        category: 'Calculation',
        description: 'Sharpen your forcing-move scan by solving 3 multi-move tactical shots.',
        targetCount: 3,
        completed: false,
        puzzleTheme: 'fork',
        progressCount: 0,
      },
      {
        id: 'task_opening',
        title: 'Drill 3 Opening Tactic Puzzles',
        category: 'Opening',
        description: worstOp,
        targetCount: 3,
        completed: false,
        puzzleTheme: 'opening',
        progressCount: 0,
      },
      {
        id: 'task_phase',
        title: `Drill 3 ${phaseFocus} Puzzles`,
        category: phaseIsEndgame ? 'Endgame' : 'Opening',
        description: `Build conversion precision with 3 rated ${phaseFocus.toLowerCase()} tactical positions.`,
        targetCount: 3,
        completed: false,
        puzzleTheme: phaseTheme,
        progressCount: 0,
      },
    ],
  };
}

export function buildEngineFallbackGameLesson(
  game: GameRecord,
  coach: CoachPersona
): GameLessonResponse {
  const analysis = game.analysis;
  const playerColor = game.playerPerspective || 'w';
  if (!analysis) {
    return {
      coachName: coach.name,
      summary: 'Run Stockfish analysis first so I can review your moves accurately.',
      turningPoint: 'Not yet analyzed.',
      keyTakeaway: 'Always review finished games to spot recurring tactical patterns.',
      mistakes: [],
      source: 'engine-fallback',
    };
  }

  const playerMoves = analysis.moves.filter((m) => m.color === playerColor);
  const accuracy = playerColor === 'w' ? analysis.whiteAccuracy : analysis.blackAccuracy;
  const errorMoves = playerMoves
    .filter(
      (m) =>
        m.classification === 'Blunder' ||
        m.classification === 'Missed Win' ||
        m.classification === 'Mistake' ||
        m.classification === 'Inaccuracy'
    )
    .sort((a, b) => b.cpLoss - a.cpLoss)
    .slice(0, 8);

  const mistakes: GameLessonItem[] = errorMoves.map((m) => {
    const line = m.evalBefore.lines[0]?.pvSan.slice(0, 4).join(' ') || m.bestMoveSan;
    const motif = m.tacticalMotifs[0]?.description;
    return {
      ply: m.ply,
      moveNumber: m.moveNumber,
      color: m.color,
      playedSan: m.san,
      bestMoveSan: m.bestMoveSan,
      classification: m.classification,
      cpLoss: m.cpLoss,
      fenBefore: m.fenBefore,
      whatWentWrong:
        motif ||
        `Playing ${m.san} lost ${(m.cpLoss / 100).toFixed(1)} pawns of evaluation in the ${m.phase}.`,
      betterPlan: `${m.bestMoveSan} kept control of the position (${line}).`,
      habitTip:
        m.phase === 'opening'
          ? 'Before moving a piece twice in the opening, check if your king is castled and all minor pieces are active.'
          : m.phase === 'endgame'
            ? 'In the endgame, verify king opposition and passed-pawn races before trading.'
            : 'Pause for a 3-second check: what checks, captures, and threats does my opponent have after this move?',
    };
  });

  const biggest = mistakes[0];
  const counts = playerColor === 'w' ? analysis.counts.white : analysis.counts.black;

  return {
    coachName: coach.name,
    summary:
      mistakes.length === 0
        ? `Strong game! You finished with ${accuracy}% accuracy and zero significant errors against ${coach.name}.`
        : `You played at ${accuracy}% accuracy with ${counts.Blunder} blunder(s), ${counts.Mistake} mistake(s), and ${counts.Inaccuracy} inaccuracy(ies). Let's walk through the exact moments where the evaluation swung.`,
    turningPoint: biggest
      ? `Move ${biggest.moveNumber}${biggest.color === 'w' ? '.' : '...'} ${biggest.playedSan} (-${(biggest.cpLoss / 100).toFixed(1)} pawns) — ${biggest.bestMoveSan} was the key resource.`
      : 'You maintained solid control throughout the game.',
    keyTakeaway: biggest
      ? biggest.habitTip
      : `Keep challenging stronger opponents like ${coach.name} or test yourself at the next Elo tier.`,
    mistakes,
    source: 'engine-fallback',
  };
}
