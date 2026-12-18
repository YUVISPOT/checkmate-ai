import {
  buildEngineFallbackExplanation,
  buildEngineFallbackGameLesson,
  buildEngineFallbackTrainingPlan,
} from '../chess/coachFallback';
import type { PlayerStatistics } from '../chess/stats';
import type {
  AnalyzedMove,
  CoachExplanationResponse,
  CoachLevel,
  CoachPersona,
  GameLessonResponse,
  GameRecord,
  TrainingPlan,
} from '../chess/types';

export async function requestCoachExplanation(params: {
  move: AnalyzedMove;
  level: CoachLevel;
  question?: string;
  openingName?: string;
  recurringMistakes?: string[];
  preferEngineOnly?: boolean;
}): Promise<CoachExplanationResponse> {
  const { move, level, question, openingName, recurringMistakes, preferEngineOnly } = params;
  const fallback = buildEngineFallbackExplanation(move, level, question);

  if (preferEngineOnly) {
    return fallback;
  }

  try {
    const res = await fetch('/api/coach/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fen: move.fenBefore,
        fenAfter: move.fenAfter,
        playedSan: move.san,
        bestMoveSan: move.bestMoveSan,
        classification: move.classification,
        cpBefore: move.cpBefore,
        cpAfter: move.cpAfter,
        cpLoss: move.cpLoss,
        wdlBefore: move.wdlBefore,
        wdlAfter: move.wdlAfter,
        phase: move.phase,
        materialDiff: move.materialBefore.diff,
        topLines: move.evalBefore.lines.slice(0, 3).map((l) => ({
          pvSan: l.pvSan,
          scoreCp: l.scoreCp,
          mateIn: l.mateIn,
        })),
        opponentReplyLine: move.evalAfter.lines[0]?.pvSan.slice(0, 5) || [],
        tacticalMotifs: move.tacticalMotifs.map((m) => ({
          type: m.type,
          description: m.description,
        })),
        recurringMistakes,
        level,
        question,
        openingName,
      }),
    });

    if (!res.ok) {
      return {
        ...fallback,
        source: 'engine-fallback',
      };
    }

    const data = (await res.json()) as CoachExplanationResponse;
    return {
      ...fallback,
      ...data,
      candidateComparisons:
        data.candidateComparisons && data.candidateComparisons.length > 0
          ? data.candidateComparisons
          : fallback.candidateComparisons,
      validatedVariations:
        data.validatedVariations && data.validatedVariations.length > 0
          ? data.validatedVariations
          : fallback.validatedVariations,
      source: 'gemini',
    };
  } catch {
    return {
      ...fallback,
      source: 'engine-fallback',
    };
  }
}

export async function requestTrainingPlan(
  stats: PlayerStatistics,
  preferEngineOnly?: boolean
): Promise<{ plan: TrainingPlan; warning?: string }> {
  if (preferEngineOnly || stats.analyzedGames === 0) {
    return { plan: buildEngineFallbackTrainingPlan(stats) };
  }

  try {
    const res = await fetch('/api/coach/training-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stats),
    });

    if (!res.ok) {
      return {
        plan: buildEngineFallbackTrainingPlan(stats),
      };
    }

    const plan = (await res.json()) as TrainingPlan;
    return { plan };
  } catch {
    return {
      plan: buildEngineFallbackTrainingPlan(stats),
    };
  }
}

export async function requestGameLesson(params: {
  game: GameRecord;
  coach: CoachPersona;
  preferEngineOnly?: boolean;
}): Promise<GameLessonResponse> {
  const { game, coach, preferEngineOnly } = params;
  const fallback = buildEngineFallbackGameLesson(game, coach);

  if (preferEngineOnly || !game.analysis) {
    return fallback;
  }

  const playerColor = game.playerPerspective || 'w';
  const accuracy = playerColor === 'w' ? game.analysis.whiteAccuracy : game.analysis.blackAccuracy;
  const acpl = playerColor === 'w' ? game.analysis.whiteAcpl : game.analysis.blackAcpl;
  const flaggedMoves = game.analysis.moves
    .filter(
      (m) =>
        m.color === playerColor &&
        (m.classification === 'Blunder' ||
          m.classification === 'Missed Win' ||
          m.classification === 'Mistake' ||
          m.classification === 'Inaccuracy')
    )
    .sort((a, b) => b.cpLoss - a.cpLoss)
    .slice(0, 8);

  try {
    const res = await fetch('/api/coach/game-lesson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coachName: coach.name,
        coachSpecialty: coach.specialty,
        coachLevel: coach.coachLevel,
        openingName: game.analysis.opening.name,
        playerColor,
        result: game.headers.result,
        accuracy,
        acpl,
        mistakes: flaggedMoves.map((m) => ({
          ply: m.ply,
          moveNumber: m.moveNumber,
          color: m.color,
          playedSan: m.san,
          bestMoveSan: m.bestMoveSan,
          classification: m.classification,
          cpLoss: m.cpLoss,
          fenBefore: m.fenBefore,
          phase: m.phase,
          pvLine: m.evalBefore.lines[0]?.pvSan.slice(0, 4).join(' ') || m.bestMoveSan,
          motifs: m.tacticalMotifs.map((t) => t.description),
        })),
      }),
    });

    if (!res.ok) {
      return fallback;
    }

    const data = (await res.json()) as GameLessonResponse;
    return {
      ...data,
      source: 'gemini',
    };
  } catch {
    return fallback;
  }
}
