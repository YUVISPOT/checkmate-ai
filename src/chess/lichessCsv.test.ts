import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  extractThemeCounts,
  hydrateLichessPuzzle,
  parseLichessPuzzleCsv,
  selectPuzzleForMode,
} from './lichessCsv';
import { applyTrainerAttempt, computeThemePerformance } from './trainerStats';
import { DEFAULT_TRAINER_PROFILE } from '../storage/db';

test('parseLichessPuzzleCsv handles 4-column FEN,Moves,Rating,Themes CSV', () => {
  const csv = [
    'FEN,Moves,Rating,Themes',
    '4r1k1/p4ppp/8/8/8/3Q4/3R1PPP/6K1 b - - 0 1,a7a6 d3d8 e8d8 d2d8,1330,mateIn2 backRankMate deflection sacrifice',
  ].join('\n');

  const rows = parseLichessPuzzleCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rating, 1330);
  assert.deepEqual(rows[0].movesUci, ['a7a6', 'd3d8', 'e8d8', 'd2d8']);
  assert.ok(rows[0].themes.includes('backRankMate'));

  const hydrated = hydrateLichessPuzzle(rows[0]);
  assert.ok(hydrated);
  assert.equal(hydrated.playerColor, 'w');
  assert.equal(hydrated.opponentLastMove?.san, 'a6');
  assert.deepEqual(hydrated.solutionUci, ['d3d8', 'e8d8', 'd2d8']);
});

test('parseLichessPuzzleCsv handles headerless 10-column Lichess DB format', () => {
  const csv =
    '00008,r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24,f2g3 e6e7 b2b1 b3c1 b1c1 h6c1,1874,76,94,3210,crushing hangingPiece long middlegame,https://lichess.org/abc,';
  const rows = parseLichessPuzzleCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, '00008');
  assert.equal(rows[0].rating, 1874);
  assert.equal(rows[0].rd, 76);
  assert.ok(rows[0].themes.includes('hangingPiece'));
});

test('public/lichess_puzzles_5000.csv contains 5,000 valid, strictly legal chess puzzles', () => {
  const csvPath = path.resolve(process.cwd(), 'public', 'lichess_puzzles_5000.csv');
  const content = fs.readFileSync(csvPath, 'utf8');
  const rows = parseLichessPuzzleCsv(content);
  assert.equal(rows.length, 5000);

  let hydratedCount = 0;
  for (const row of rows) {
    const hydrated = hydrateLichessPuzzle(row);
    assert.ok(hydrated, `Failed to hydrate puzzle ${row.id} (${row.fen})`);
    assert.ok(hydrated.solutionUci.length >= 1);
    hydratedCount++;
  }
  assert.equal(hydratedCount, 5000);

  const themes = extractThemeCounts(rows);
  assert.ok(themes.some((t) => t.theme === 'fork'));
  assert.ok(themes.some((t) => t.theme === 'mateIn1'));
  assert.ok(themes.some((t) => t.theme === 'mateIn2'));
  assert.ok(themes.some((t) => t.theme === 'backRankMate'));
});

test('applyTrainerAttempt and computeThemePerformance rank weakest themes and preserve high scores', () => {
  let profile = { ...DEFAULT_TRAINER_PROFILE };
  const r1 = applyTrainerAttempt({
    profile,
    puzzleId: 'p1',
    puzzleRating: 1400,
    puzzleRd: 80,
    themes: ['fork', 'short'],
    solved: false,
    solveTimeMs: 4200,
    mode: 'rated',
  });
  profile = r1.nextProfile;
  assert.ok(r1.ratingDelta < 0);

  const r2 = applyTrainerAttempt({
    profile,
    puzzleId: 'p2',
    puzzleRating: 1450,
    puzzleRd: 80,
    themes: ['fork', 'short'],
    solved: false,
    solveTimeMs: 3900,
    mode: 'rated',
  });
  profile = r2.nextProfile;

  const r3 = applyTrainerAttempt({
    profile,
    puzzleId: 'p3',
    puzzleRating: 1350,
    puzzleRd: 80,
    themes: ['mateIn1'],
    solved: true,
    solveTimeMs: 1800,
    mode: 'streak',
    streakScoreAfter: 7,
  });
  profile = r3.nextProfile;

  const r4 = applyTrainerAttempt({
    profile,
    puzzleId: 'p4',
    puzzleRating: 1400,
    puzzleRd: 80,
    themes: ['mateIn1'],
    solved: true,
    solveTimeMs: 1500,
    mode: 'rush',
    rushScoreAfter: 14,
  });
  profile = r4.nextProfile;

  assert.equal(profile.bestStreak, 7);
  assert.equal(profile.bestRushScore, 14);
  assert.equal(profile.ratingHistory.length, 2); // Only rated mode adds to rating history

  const perf = computeThemePerformance(profile);
  assert.equal(perf.weakestThemes[0].theme, 'fork');
  assert.equal(perf.weakestThemes[0].accuracyPct, 0);

  const picked = selectPuzzleForMode({
    puzzles: [
      { id: 'a', fen: 'k', movesUci: ['a1a2', 'a2a3'], rating: 1200, rd: 80, themes: ['fork'] },
      { id: 'b', fen: 'k', movesUci: ['a1a2', 'a2a3'], rating: 1800, rd: 80, themes: ['pin'] },
    ],
    mode: 'rated',
    userRating: 1500,
    themeFilter: 'pin',
    seenIds: new Set(),
    progressCount: 0,
  });
  assert.equal(picked?.id, 'b');
});
