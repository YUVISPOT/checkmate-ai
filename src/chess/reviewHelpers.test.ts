import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  buildEvalChartSeries,
  buildFollowUpSequence,
  computeCapturedPieces,
  evaluateRetryAttempt,
  extractKeyTurningPoints,
  isKeyMomentClassification,
  isRetryableClassification,
} from './reviewHelpers';
import type { AnalyzedMove, MoveClassification } from './types';

function makeAnalyzedMove(overrides: Partial<AnalyzedMove>): AnalyzedMove {
  const startFen = new Chess().fen();
  const baseEval = {
    fen: startFen,
    depth: 16,
    nodes: 5000,
    nps: 25000,
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    scoreCp: 35,
    mateIn: null,
    lines: [
      {
        multipv: 1,
        depth: 16,
        nodes: 5000,
        nps: 25000,
        scoreCp: 35,
        mateIn: null,
        pvUci: ['d2d4', 'd7d5', 'c2c4'],
        pvSan: ['d4', 'd5', 'c4'],
      },
      {
        multipv: 2,
        depth: 16,
        nodes: 5000,
        nps: 25000,
        scoreCp: 20,
        mateIn: null,
        pvUci: ['e2e4', 'e7e5'],
        pvSan: ['e4', 'e5'],
      },
    ],
    engineName: 'Stockfish 19 WASM',
    timestamp: 0,
  };
  const balanced = { white: 39, black: 39, diff: 0 };
  return {
    ply: 1,
    moveNumber: 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    from: 'e2',
    to: 'e4',
    fenBefore: startFen,
    fenAfter: startFen,
    evalBefore: baseEval,
    evalAfter: baseEval,
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    cpBefore: 35,
    cpAfter: 20,
    cpLoss: 15,
    winPctBefore: 53,
    winPctAfter: 51,
    winPctLoss: 2,
    accuracy: 96,
    classification: 'Best',
    isBook: false,
    isCapture: false,
    isCheck: false,
    isCheckmate: false,
    phase: 'opening',
    materialBefore: balanced,
    materialAfter: balanced,
    tacticalMotifs: [],
    shortExplanation: 'Solid move.',
    suggestedImprovement: 'Keep developing.',
    ...overrides,
  };
}

test('computeCapturedPieces calculates missing pieces sorted Q,R,B,N,P and material diff', () => {
  const start = computeCapturedPieces(new Chess().fen());
  assert.deepEqual(start.capturedByWhite, []);
  assert.deepEqual(start.capturedByBlack, []);
  assert.equal(start.materialDiff, 0);

  // White lost a rook and pawn; Black lost a queen
  const fen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPP1/1NBQKBNR w Kkq - 0 1';
  const res = computeCapturedPieces(fen);
  assert.deepEqual(res.capturedByWhite, ['q']);
  assert.deepEqual(res.capturedByBlack, ['r', 'p']);
  assert.equal(res.materialDiff, 3); // +9 for missing black Q, -6 for missing white R+P
});

test('classification flags for key moments and retryable moves', () => {
  const retryable: MoveClassification[] = ['Inaccuracy', 'Mistake', 'Blunder', 'Missed Win'];
  const nonRetryable: MoveClassification[] = ['Brilliant', 'Great', 'Book', 'Best', 'Excellent', 'Good'];
  for (const c of retryable) {
    assert.equal(isRetryableClassification(c), true);
    assert.equal(isKeyMomentClassification(c), true);
  }
  for (const c of nonRetryable) {
    assert.equal(isRetryableClassification(c), false);
  }
  assert.equal(isKeyMomentClassification('Brilliant'), true);
  assert.equal(isKeyMomentClassification('Great'), true);
  assert.equal(isKeyMomentClassification('Best'), false);
});

test('extractKeyTurningPoints selects highest impact moments ordered by ply', () => {
  const moves = [
    makeAnalyzedMove({ ply: 1, classification: 'Book', winPctLoss: 0 }),
    makeAnalyzedMove({ ply: 6, moveNumber: 3, color: 'b', san: 'Nxe4', bestMoveSan: 'd6', classification: 'Inaccuracy', winPctLoss: 6 }),
    makeAnalyzedMove({ ply: 11, moveNumber: 6, color: 'w', san: 'Qh5', bestMoveSan: 'Qh5', classification: 'Brilliant', winPctLoss: 0 }),
    makeAnalyzedMove({ ply: 18, moveNumber: 9, color: 'b', san: 'Ke7', bestMoveSan: 'Bd7', classification: 'Blunder', winPctLoss: 34, cpLoss: 450 }),
    makeAnalyzedMove({ ply: 23, moveNumber: 12, color: 'w', san: 'Nf3', bestMoveSan: 'Rxe7+', classification: 'Missed Win', winPctLoss: 22, cpLoss: 300 }),
  ];

  const top3 = extractKeyTurningPoints(moves, 3);
  assert.equal(top3.length, 3);
  assert.deepEqual(
    top3.map((t) => t.ply),
    [11, 18, 23]
  );
  assert.equal(top3[1].classification, 'Blunder');
});

test('buildFollowUpSequence generates valid legal step states from UCI PV', () => {
  const startFen = new Chess().fen();
  const seq = buildFollowUpSequence(startFen, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 3);
  assert.equal(seq.length, 3);
  assert.equal(seq[0].san, 'e4');
  assert.equal(seq[0].color, 'w');
  assert.equal(seq[1].san, 'e5');
  assert.equal(seq[1].color, 'b');
  assert.equal(seq[2].san, 'Nf3');
  assert.equal(seq[2].moveNumber, 2);

  // Stops cleanly on illegal move
  const broken = buildFollowUpSequence(startFen, ['e2e4', 'e2e5'], 4);
  assert.equal(broken.length, 1);
});

test('evaluateRetryAttempt grades best, acceptable alternative, and incorrect attempts', () => {
  const blunderMove = makeAnalyzedMove({
    ply: 5,
    san: 'g4',
    uci: 'g2g4',
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    classification: 'Blunder',
    cpBefore: 35,
    cpAfter: -310,
    cpLoss: 345,
  });

  const exact = evaluateRetryAttempt({ move: blunderMove, attemptUci: 'd2d4', attemptSan: 'd4' });
  assert.equal(exact.status, 'best');
  assert.equal(exact.solved, true);

  const alt = evaluateRetryAttempt({ move: blunderMove, attemptUci: 'e2e4', attemptSan: 'e4' });
  assert.equal(alt.status, 'acceptable');
  assert.equal(alt.solved, true);

  const sameBlunder = evaluateRetryAttempt({ move: blunderMove, attemptUci: 'g2g4', attemptSan: 'g4' });
  assert.equal(sameBlunder.status, 'incorrect');
  assert.equal(sameBlunder.solved, false);

  const otherWrong = evaluateRetryAttempt({ move: blunderMove, attemptUci: 'h2h3', attemptSan: 'h3' });
  assert.equal(otherWrong.status, 'incorrect');
  assert.equal(otherWrong.solved, false);
});

test('buildEvalChartSeries normalizes centipawns and win percentages cleanly', () => {
  const moves = [
    makeAnalyzedMove({
      ply: 1,
      evalAfter: {
        ...makeAnalyzedMove({}).evalAfter,
        scoreCp: 150,
        mateIn: null,
      },
    }),
    makeAnalyzedMove({
      ply: 2,
      color: 'b',
      san: 'Qh4#',
      evalAfter: {
        ...makeAnalyzedMove({}).evalAfter,
        scoreCp: -10000,
        mateIn: -1,
      },
    }),
  ];

  const series = buildEvalChartSeries(moves);
  assert.equal(series.length, 2);
  assert.equal(series[0].evalPawns, 1.5);
  assert.ok(series[0].whiteWinPct > 60);
  assert.equal(series[1].evalPawns, -10);
  assert.equal(series[1].whiteWinPct, 0);
  assert.equal(series[1].evalLabel, '-M1');
});
