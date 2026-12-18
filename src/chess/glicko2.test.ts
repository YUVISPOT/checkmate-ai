import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_GLICKO2_RATING, updateGlicko2 } from './glicko2';

test('Glicko-2 increases rating and narrows RD after solving an equal or higher puzzle', () => {
  const res = updateGlicko2(DEFAULT_GLICKO2_RATING, 1600, 80, 1);
  assert.ok(res.next.rating > 1500, `expected rating > 1500, got ${res.next.rating}`);
  assert.ok(res.delta > 0, `expected positive delta, got ${res.delta}`);
  assert.ok(res.next.rd < DEFAULT_GLICKO2_RATING.rd, 'RD should decrease after game');
  assert.ok(res.next.rd >= 30 && res.next.rd <= 350);
});

test('Glicko-2 lowers rating after missing a lower-rated puzzle', () => {
  const res = updateGlicko2(DEFAULT_GLICKO2_RATING, 1300, 75, 0);
  assert.ok(res.next.rating < 1500, `expected rating < 1500, got ${res.next.rating}`);
  assert.ok(res.delta < 0, `expected negative delta, got ${res.delta}`);
});

test('Glicko-2 remains finite and stable over 30 mixed puzzle results', () => {
  let current = { ...DEFAULT_GLICKO2_RATING };
  for (let i = 0; i < 30; i++) {
    const score: 0 | 1 = i % 3 === 0 ? 0 : 1;
    const opp = 1400 + (i % 5) * 80;
    const out = updateGlicko2(current, opp, 75, score);
    assert.ok(Number.isFinite(out.next.rating));
    assert.ok(Number.isFinite(out.next.rd));
    assert.ok(Number.isFinite(out.next.vol));
    current = out.next;
  }
  assert.ok(current.rating > 100 && current.rating < 3000);
  assert.ok(current.rd < 150, `expected converged RD < 150, got ${current.rd}`);
});
