import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  requestCoachExplanation,
  requestGameLesson,
  requestTrainingPlan,
} from './coachClient';
import { COACH_PERSONAS } from '../chess/coaches';
import { computePlayerStatistics } from '../chess/stats';
import type { AnalyzedMove, GameRecord } from '../chess/types';

function makeMinimalGame(): GameRecord {
  const c = new Chess();
  const fenBefore = c.fen();
  const move = c.move('e4');
  const fenAfter = c.fen();
  const evalObj = {
    fen: fenBefore,
    depth: 12,
    nodes: 1000,
    nps: 10000,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    scoreCp: 25,
    mateIn: null,
    lines: [
      {
        multipv: 1,
        depth: 12,
        nodes: 1000,
        nps: 10000,
        scoreCp: 25,
        mateIn: null,
        pvUci: ['e2e4'],
        pvSan: ['e4'],
      },
    ],
    engineName: 'Stockfish 19 WASM',
    timestamp: 0,
  };
  const analyzedMove: AnalyzedMove = {
    ply: 1,
    moveNumber: 1,
    color: 'w',
    san: move.san,
    uci: 'e2e4',
    from: 'e2',
    to: 'e4',
    fenBefore,
    fenAfter,
    isCapture: false,
    isCheck: false,
    isCheckmate: false,
    evalBefore: evalObj,
    evalAfter: { ...evalObj, fen: fenAfter },
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    cpBefore: 25,
    cpAfter: 25,
    cpLoss: 0,
    winPctBefore: 52,
    winPctAfter: 52,
    winPctLoss: 0,
    accuracy: 100,
    classification: 'Best',
    isBook: false,
    isSacrifice: false,
    phase: 'opening',
    materialBefore: { white: 39, black: 39, diff: 0 },
    materialAfter: { white: 39, black: 39, diff: 0 },
    tacticalMotifs: [],
    shortExplanation: 'Best move.',
    suggestedImprovement: 'Keep playing.',
  };

  return {
    id: 'coach_test_game',
    source: 'pgn',
    pgn: '1. e4 1-0',
    playerPerspective: 'w',
    headers: {
      event: 'Test',
      site: 'Local',
      date: '2026-03-01',
      white: 'Hero',
      black: 'Opp',
      result: '1-0',
    },
    moves: [analyzedMove],
    importedAt: 1000,
    analysis: {
      depth: 12,
      multiPV: 2,
      engineName: 'Stockfish 19 WASM',
      whiteAccuracy: 100,
      blackAccuracy: 100,
      whiteAcpl: 0,
      blackAcpl: 0,
      opening: {
        eco: 'B00',
        name: "King's Pawn",
        bookPly: 0,
        departurePly: 1,
        firstInaccuracyPly: null,
        alternatives: [],
      },
      moves: [analyzedMove],
      counts: {
        white: {
          Brilliant: 0,
          Great: 0,
          Best: 1,
          Excellent: 0,
          Good: 0,
          Book: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
          'Missed Win': 0,
        },
        black: {
          Brilliant: 0,
          Great: 0,
          Best: 0,
          Excellent: 0,
          Good: 0,
          Book: 0,
          Inaccuracy: 0,
          Mistake: 0,
          Blunder: 0,
          'Missed Win': 0,
        },
      },
    },
  };
}

test('coachClient surfaces Gemini HTTP and network error reasons via warning', async () => {
  const prevFetch = globalThis.fetch;
  const game = makeMinimalGame();
  const move = game.analysis!.moves[0];
  const stats = computePlayerStatistics([game]);

  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'Gemini quota exceeded', code: 'RATE_LIMITED' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });

    const explainHttpErr = await requestCoachExplanation({ move, level: 'intermediate' });
    assert.equal(explainHttpErr.source, 'engine-fallback');
    assert.equal(explainHttpErr.warning, 'Gemini quota exceeded');

    const planHttpErr = await requestTrainingPlan(stats);
    assert.equal(planHttpErr.plan.source, 'engine-fallback');
    assert.equal(planHttpErr.warning, 'Gemini quota exceeded');

    const lessonHttpErr = await requestGameLesson({ game, coach: COACH_PERSONAS[0] });
    assert.equal(lessonHttpErr.source, 'engine-fallback');
    assert.equal(lessonHttpErr.warning, 'Gemini quota exceeded');

    globalThis.fetch = async () => {
      throw new Error('Server connection refused');
    };

    const explainNetErr = await requestCoachExplanation({ move, level: 'intermediate' });
    assert.equal(explainNetErr.warning, 'Server connection refused');

    const planNetErr = await requestTrainingPlan(stats);
    assert.equal(planNetErr.warning, 'Server connection refused');

    const lessonNetErr = await requestGameLesson({ game, coach: COACH_PERSONAS[0] });
    assert.equal(lessonNetErr.warning, 'Server connection refused');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('requestCoachExplanation payload contains only Stockfish-proven facts', async () => {
  const prevFetch = globalThis.fetch;
  const game = makeMinimalGame();
  const move = game.analysis!.moves[0];
  let capturedBody: Record<string, unknown> | null = null;

  try {
    globalThis.fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          headline: 'Solid e4',
          explanation: 'e4 matches Stockfish line 1.',
          tacticalIdea: '',
          opponentThreats: '',
          positionalPlan: '',
          suggestedFocus: '',
          validatedMoves: ['e4'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await requestCoachExplanation({ move, level: 'intermediate' });
    if (!capturedBody) {
      assert.fail('Expected fetch to capture request body');
    }
    const sent: Record<string, unknown> = capturedBody;
    assert.ok(Array.isArray(sent.topLines));
    assert.ok(Array.isArray(sent.refutationPv));
    assert.equal(sent.classification, 'Best');
    assert.ok(Array.isArray(sent.detectedTactics));
    assert.equal('openingName' in sent, false);
    assert.equal('recurringMistakes' in sent, false);
    assert.equal('phase' in sent, false);
    assert.equal('materialDiff' in sent, false);
    assert.equal('wdlBefore' in sent, false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
