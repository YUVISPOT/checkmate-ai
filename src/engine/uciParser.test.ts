import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { buildEngineLine, parseUciInfoLine } from './uciParser';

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

test('parseUciInfoLine normalizes mate scores for Black to move', () => {
  const line = 'info depth 12 multipv 1 score mate 2 nodes 1200 nps 50000 pv d8h4 g2g3 h4g3';
  const parsed = parseUciInfoLine(line, 'b');
  assert.ok(parsed);
  // Black has mate in 2 -> White mateIn is -2
  assert.equal(parsed.mateInWhite, -2);
});
