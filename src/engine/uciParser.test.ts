import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { buildEngineLine, normalizeWdlForColor, parseUciInfoLine } from './uciParser';
import { evalToWinPercent, wdlToWinPercent } from '../chess/classification';

test('parseUciInfoLine normalizes White-to-move centipawns and WDL', () => {
  const fen = new Chess().fen();
  const line =
    'info depth 18 seldepth 24 multipv 1 score cp 34 wdl 210 680 110 nodes 125000 nps 950000 pv e2e4 e7e5 g1f3';
  const parsed = parseUciInfoLine(line, 'w');
  assert.ok(parsed);
  assert.equal(parsed.depth, 18);
  assert.equal(parsed.multipv, 1);
  assert.equal(parsed.scoreCpWhite, 34);
  assert.deepEqual(parsed.wdlWhite, [210, 680, 110]);

  const built = buildEngineLine(parsed, fen);
  assert.deepEqual(built.pvSan, ['e4', 'e5', 'Nf3']);
});

test('parseUciInfoLine flips Black-to-move scores and WDL to White perspective', () => {
  const chess = new Chess();
  chess.move('e4');
  const fen = chess.fen();
  const line =
    'info depth 16 multipv 2 score cp -45 wdl 100 500 400 nodes 80000 nps 800000 pv c7c5 g1f3';
  const parsed = parseUciInfoLine(line, 'b');
  assert.ok(parsed);
  // Black sees -45cp -> White is +45cp
  assert.equal(parsed.scoreCpWhite, 45);
  // Black sees WDL 100/500/400 -> White sees 400/500/100
  assert.deepEqual(parsed.wdlWhite, [400, 500, 100]);

  const built = buildEngineLine(parsed, fen);
  assert.deepEqual(built.pvSan, ['c5', 'Nf3']);
});

test('parseUciInfoLine normalizes mate scores including mate 0 and ignores upperbound', () => {
  const line = 'info depth 12 multipv 1 score mate 2 nodes 1200 nps 50000 pv d8h4 g2g3 h4g3';
  const parsed = parseUciInfoLine(line, 'b');
  assert.ok(parsed);
  // Black has mate in 2 -> White mateIn is -2
  assert.equal(parsed.mateInWhite, -2);

  // mate 0 indicates mover is already mated
  const mateZero = parseUciInfoLine('info depth 1 score mate 0 nodes 10 nps 100', 'w');
  assert.ok(mateZero);
  assert.equal(mateZero.mateInWhite, -1);
  assert.equal(mateZero.scoreCpWhite, null);
  assert.equal(buildEngineLine(mateZero, new Chess().fen()).scoreCp, -10000);

  const bound = parseUciInfoLine(
    'info depth 14 multipv 1 score cp 120 lowerbound nodes 5000 nps 10000 pv e2e4',
    'w'
  );
  assert.ok(bound);
  assert.equal(bound.isUpperOrLowerBound, true);
});

test('WDL perspective conversion and evalToWinPercent accuracy', () => {
  assert.deepEqual(normalizeWdlForColor([700, 200, 100], 'w'), [700, 200, 100]);
  assert.deepEqual(normalizeWdlForColor([700, 200, 100], 'b'), [100, 200, 700]);
  assert.equal(wdlToWinPercent([1000, 0, 0]), 100);
  assert.equal(wdlToWinPercent([0, 1000, 0]), 50);
  assert.equal(wdlToWinPercent([700, 200, 100]), 80);

  // evalToWinPercent prefers WDL when present
  assert.equal(evalToWinPercent(0, null, [700, 200, 100]), 80);
  // Fallback when WDL is missing
  assert.equal(Math.round(evalToWinPercent(0, null, undefined)), 50);
  assert.equal(evalToWinPercent(10000, 1, undefined), 100);
  assert.equal(evalToWinPercent(-10000, -1, undefined), 0);
});
