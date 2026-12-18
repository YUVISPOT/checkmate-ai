import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess, type Square } from 'chess.js';
import {
  buildGroundedMoveSet,
  filterInventedMovesFromProse,
  validateVariationAgainstStockfish,
} from './coachGrounding';
import {
  buildEvalChartSeries,
  buildFollowUpSequence,
  buildRetryHints,
  computeCapturedPieces,
  computeTopRecurringWeaknesses,
  evaluateRetryAttempt,
  extractCriticalMoments,
  extractKeyTurningPoints,
  isCriticalMomentClassification,
  isKeyMomentClassification,
  isMistakeReviewClassification,
  isRetryableClassification,
  verifyRetryMoveWithStockfish,
} from './reviewHelpers';
import type { AnalyzedMove, GameRecord, MoveClassification } from './types';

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

test('extractCriticalMoments includes only Brilliant, Great, Mistake, Blunder, and Missed Win', () => {
  const allClassifications: MoveClassification[] = [
    'Book',
    'Best',
    'Excellent',
    'Good',
    'Inaccuracy',
    'Great',
    'Mistake',
    'Brilliant',
    'Blunder',
    'Missed Win',
  ];
  const moves = allClassifications.map((classification, idx) =>
    makeAnalyzedMove({ ply: idx + 1, classification })
  );

  const critical = extractCriticalMoments(moves);
  assert.deepEqual(
    critical.map((m) => m.classification),
    ['Great', 'Mistake', 'Brilliant', 'Blunder', 'Missed Win']
  );
  assert.equal(isCriticalMomentClassification('Inaccuracy'), false);
  assert.equal(isMistakeReviewClassification('Great'), false);
  assert.equal(isMistakeReviewClassification('Missed Win'), true);
});

test('buildRetryHints returns 2 distinct hints identifying piece and origin square', () => {
  const move = makeAnalyzedMove({
    bestMoveUci: 'g1f3',
    bestMoveSan: 'Nf3',
    tacticalMotifs: [
      { type: 'Fork', description: 'Knights can leap toward central outpost.', squares: ['f3'], severity: 'warning' },
    ],
  });
  const [hint1, hint2] = buildRetryHints(move);
  assert.ok(hint1.toLowerCase().includes('knight'));
  assert.ok(hint1.toLowerCase().includes('fork'));
  assert.ok(hint2.toUpperCase().includes('G1'));
  assert.notEqual(hint1, hint2);
});

test('verifyRetryMoveWithStockfish accepts <=25cp alternatives and rejects >25cp drops', async () => {
  const chess = new Chess();
  const fenBefore = chess.fen();
  chess.move('e4');
  const fenAfterE4 = chess.fen();

  const blunderMove = makeAnalyzedMove({
    fenBefore,
    san: 'g4',
    uci: 'g2g4',
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    classification: 'Blunder',
    cpBefore: 35,
    cpAfter: -310,
    cpLoss: 345,
  });

  // Exact best move resolves immediately without calling Stockfish
  let called = false;
  const exactRes = await verifyRetryMoveWithStockfish({
    move: blunderMove,
    attemptUci: 'd2d4',
    attemptSan: 'd4',
    fenAfterAttempt: fenAfterE4,
    analyzePosition: async () => {
      called = true;
      throw new Error('should not call');
    },
  });
  assert.equal(exactRes.solved, true);
  assert.equal(called, false);

  // Original mistake rejected immediately
  const mistakeRes = await verifyRetryMoveWithStockfish({
    move: blunderMove,
    attemptUci: 'g2g4',
    attemptSan: 'g4',
    fenAfterAttempt: fenAfterE4,
    analyzePosition: async () => {
      called = true;
      throw new Error('should not call');
    },
  });
  assert.equal(mistakeRes.solved, false);
  assert.equal(called, false);

  // Alternative within 25cp accepted by live Stockfish
  const altGood = await verifyRetryMoveWithStockfish({
    move: blunderMove,
    attemptUci: 'e2e4',
    attemptSan: 'e4',
    fenAfterAttempt: fenAfterE4,
    analyzePosition: async () => ({
      fen: fenAfterE4,
      depth: 14,
      nodes: 12000,
      nps: 60000,
      bestMoveUci: 'e7e5',
      bestMoveSan: 'e5',
      scoreCp: 15, // cpBefore=35 => 35 - 15 = 20 cp loss <= 25
      mateIn: null,
      lines: [
        {
          multipv: 1,
          depth: 14,
          nodes: 12000,
          nps: 60000,
          scoreCp: 15,
          mateIn: null,
          pvUci: ['e7e5', 'g1f3'],
          pvSan: ['e5', 'Nf3'],
        },
      ],
      engineName: 'Stockfish 19 WASM',
      timestamp: 0,
    }),
  });
  assert.equal(altGood.solved, true);
  assert.equal(altGood.cpLoss, 20);

  // Alternative >25cp rejected with refutation PV
  const altBad = await verifyRetryMoveWithStockfish({
    move: blunderMove,
    attemptUci: 'f2f3',
    attemptSan: 'f3',
    fenAfterAttempt: fenAfterE4,
    analyzePosition: async () => ({
      fen: fenAfterE4,
      depth: 14,
      nodes: 12000,
      nps: 60000,
      bestMoveUci: 'e7e5',
      bestMoveSan: 'e5',
      scoreCp: -90, // cpBefore=35 => 125 cp loss > 25
      mateIn: null,
      lines: [
        {
          multipv: 1,
          depth: 14,
          nodes: 12000,
          nps: 60000,
          scoreCp: -90,
          mateIn: null,
          pvUci: ['e7e5'],
          pvSan: ['e5'],
        },
      ],
      engineName: 'Stockfish 19 WASM',
      timestamp: 0,
    }),
  });
  assert.equal(altBad.solved, false);
  assert.equal(altBad.cpLoss, 125);
  assert.deepEqual(altBad.refutationPvUci, ['e7e5']);
});

test('computeTopRecurringWeaknesses returns top 3 weaknesses with legal playable drills', () => {
  const m1 = makeAnalyzedMove({
    ply: 5,
    classification: 'Blunder',
    uci: 'g2g4',
    san: 'g4',
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    tacticalMotifs: [{ type: 'Hanging Piece', description: 'Drops material', squares: ['g4'], severity: 'critical' }],
  });
  const m2 = makeAnalyzedMove({
    ply: 7,
    classification: 'Mistake',
    uci: 'a2a3',
    san: 'a3',
    bestMoveUci: 'd2d4',
    bestMoveSan: 'd4',
    tacticalMotifs: [{ type: 'Hanging Piece', description: 'Drops material', squares: ['a3'], severity: 'warning' }],
  });

  const game: GameRecord = {
    id: 'w_test',
    source: 'pgn',
    pgn: '1. d4 d5 1-0',
    playerPerspective: 'w',
    headers: {
      event: 'Test',
      site: 'Local',
      date: '2026-03-01',
      white: 'W',
      black: 'B',
      result: '1-0',
    },
    moves: [m1, m2],
    importedAt: 1,
    analysis: {
      depth: 14,
      multiPV: 2,
      engineName: 'Stockfish 19 WASM',
      whiteAccuracy: 70,
      blackAccuracy: 80,
      whiteAcpl: 90,
      blackAcpl: 60,
      opening: { eco: 'A00', name: 'Test', bookPly: 0, departurePly: 1, firstInaccuracyPly: null, alternatives: [] },
      moves: [m1, m2],
      counts: {
        white: {
          Brilliant: 0, Great: 0, Best: 0, Excellent: 0, Good: 0, Book: 0, Inaccuracy: 0, Mistake: 1, Blunder: 1, 'Missed Win': 0,
        },
        black: {
          Brilliant: 0, Great: 0, Best: 0, Excellent: 0, Good: 0, Book: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0, 'Missed Win': 0,
        },
      },
    },
  };

  const weaknesses = computeTopRecurringWeaknesses(game, [game]);
  assert.equal(weaknesses.length, 3);
  assert.equal(weaknesses[0].id, 'Hanging Piece');
  assert.equal(weaknesses[0].count, 2);
  for (const w of weaknesses) {
    assert.ok(w.drillMoves.length >= 1);
    for (const dm of w.drillMoves) {
      const c = new Chess(dm.fenBefore);
      const played = c.move({
        from: dm.bestMoveUci.slice(0, 2) as Square,
        to: dm.bestMoveUci.slice(2, 4) as Square,
      });
      assert.ok(played, `Drill move ${dm.bestMoveUci} must be legal in ${dm.fenBefore}`);
    }
  }
});

test('coachGrounding strictly blocks invented moves in variations and prose', () => {
  const c = new Chess();
  const fenBefore = c.fen();
  c.move('h4');
  const fenAfter = c.fen();

  const grounded = buildGroundedMoveSet({
    playedSan: 'h4',
    bestMoveSan: 'd4',
    topLines: [
      { pvSan: ['d4', 'd5', 'c4'], scoreCp: 35, mateIn: null },
      { pvSan: ['e4', 'e5'], scoreCp: 20, mateIn: null },
      { pvSan: ['Nf3', 'd5'], scoreCp: 15, mateIn: null },
    ],
    refutationPv: ['e5', 'g3', 'Qxh4'],
  });

  // Variation matching Stockfish top line is accepted
  const validTop = validateVariationAgainstStockfish({
    fen: fenBefore,
    fenAfter,
    rawMovesSan: ['d4', 'd5'],
    grounded,
  });
  assert.deepEqual(validTop.movesSan, ['d4', 'd5']);

  // Invented variation legal on board (Nc3) but NOT in Stockfish top 3 lines is rejected
  const inventedVar = validateVariationAgainstStockfish({
    fen: fenBefore,
    fenAfter,
    rawMovesSan: ['Nc3', 'e5'],
    grounded,
  });
  assert.equal(inventedVar.movesUci.length, 0);

  // Prose containing an invented move Qa4 or Nb5 gets scrubbed while keeping Stockfish moves d4 and Qxh4
  const scrubbed = filterInventedMovesFromProse(
    'Instead of Qa4 or 2. Nb5, play d4 because Qxh4 wins.',
    grounded
  );
  assert.ok(!scrubbed.includes('Qa4'));
  assert.ok(!scrubbed.includes('Nb5'));
  assert.ok(scrubbed.includes('d4'));
  assert.ok(scrubbed.includes('Qxh4'));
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
