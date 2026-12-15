import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  classifyMove,
  cpToWinPercent,
  DEFAULT_THRESHOLDS,
  formatEval,
  winLossToAccuracy,
} from './classification';
import { detectOpening } from './openings';
import { categorizeTimeControl, parsePgnGame, SAMPLE_PGNS, splitMultiPgn } from './pgn';
import { calculateMaterialBalance, detectTacticalMotifs, determineGamePhase } from './tactics';
import { validatePuzzleMove } from './puzzles';
import {
  buildGameRecordFromCoachSession,
  COACH_PERSONAS,
  evaluateLiveMoveNudge,
  selectCoachMove,
} from './coaches';
import {
  computeArrowGeometry,
  getAnnotationColorFromModifiers,
  toggleUserArrow,
  toggleUserHighlight,
} from './boardArrows';
import { BOARD_THEME_LIST, getBoardTheme } from './boardThemes';
import {
  buildCoachHeadline,
  CLASSIFICATION_DISPLAY_ORDER,
  computePhaseInsights,
  estimateGameRating,
  getNextKeyMomentPly,
} from './gameInsights';
import type { AnalyzedMove, GameRecord, MoveClassification } from './types';

function emptyCounts(): Record<MoveClassification, number> {
  return {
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
  };
}

function makeAnalyzedMove(overrides: Partial<AnalyzedMove>): AnalyzedMove {
  const baseEval = {
    fen: new Chess().fen(),
    depth: 12,
    nodes: 1000,
    nps: 10000,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    scoreCp: 20,
    mateIn: null,
    lines: [],
    engineName: 'Stockfish 19 WASM',
    timestamp: 0,
  };
  const balancedMat = { white: 39, black: 39, diff: 0 };
  return {
    ply: 1,
    moveNumber: 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    from: 'e2',
    to: 'e4',
    fenBefore: baseEval.fen,
    fenAfter: baseEval.fen,
    isBook: false,
    isCapture: false,
    isCheck: false,
    isCheckmate: false,
    evalBefore: baseEval,
    evalAfter: baseEval,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    cpBefore: 20,
    cpAfter: 20,
    cpLoss: 0,
    winPctBefore: 52,
    winPctAfter: 52,
    winPctLoss: 0,
    accuracy: 98,
    classification: 'Best',
    materialBefore: balancedMat,
    materialAfter: balancedMat,
    tacticalMotifs: [],
    phase: 'opening',
    shortExplanation: 'e4 matches Stockfish top choice.',
    suggestedImprovement: 'Keep developing.',
    ...overrides,
  };
}

test('classification: cpToWinPercent and accuracy bounds', () => {
  assert.equal(Math.round(cpToWinPercent(0)), 50);
  assert.ok(cpToWinPercent(500) > 85);
  assert.ok(cpToWinPercent(-500) < 15);
  assert.equal(winLossToAccuracy(0), 100);
  assert.ok(winLossToAccuracy(20) < 50);
});

test('classification: identifies Best, Blunder, Great, Missed Win, and Brilliant objectively', () => {
  const best = classifyMove({
    isBook: false,
    playedUci: 'e2e4',
    bestMoveUci: 'e2e4',
    cpBeforeMover: 30,
    cpAfterMover: 30,
    mateInBeforeMover: null,
    mateInAfterMover: null,
    secondBestCpMover: 15,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(best.classification, 'Best');
  assert.equal(best.accuracy, 100);

  const blunder = classifyMove({
    isBook: false,
    playedUci: 'g2g4',
    bestMoveUci: 'e2e4',
    cpBeforeMover: 30,
    cpAfterMover: -380,
    mateInBeforeMover: null,
    mateInAfterMover: null,
    secondBestCpMover: 10,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(blunder.classification, 'Blunder');
  assert.equal(blunder.cpLoss, 410);

  const great = classifyMove({
    isBook: false,
    playedUci: 'd1h5',
    bestMoveUci: 'd1h5',
    cpBeforeMover: 40,
    cpAfterMover: 220,
    mateInBeforeMover: null,
    mateInAfterMover: null,
    secondBestCpMover: -50,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(great.classification, 'Great');

  const missedWin = classifyMove({
    isBook: false,
    playedUci: 'a2a3',
    bestMoveUci: 'd1d8',
    cpBeforeMover: 500,
    cpAfterMover: 60,
    mateInBeforeMover: 2,
    mateInAfterMover: null,
    secondBestCpMover: 100,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(missedWin.classification, 'Missed Win');

  const brilliant = classifyMove({
    isBook: false,
    playedUci: 'b5d7',
    bestMoveUci: 'b5d7',
    cpBeforeMover: 120,
    cpAfterMover: 130,
    mateInBeforeMover: null,
    mateInAfterMover: null,
    secondBestCpMover: 90,
    materialSacrificed: true,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(brilliant.classification, 'Brilliant');

  const winningKeep = classifyMove({
    isBook: false,
    playedUci: 'c4d7',
    bestMoveUci: 'd1d7',
    cpBeforeMover: 10000,
    cpAfterMover: 920,
    mateInBeforeMover: 4,
    mateInAfterMover: null,
    secondBestCpMover: 900,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.notEqual(winningKeep.classification, 'Blunder');
  assert.notEqual(winningKeep.classification, 'Mistake');
});

test('formatEval handles centipawns and mates cleanly', () => {
  assert.equal(formatEval(145, null), '+1.5');
  assert.equal(formatEval(-230, null), '-2.3');
  assert.equal(formatEval(10000, 3), 'M3');
  assert.equal(formatEval(-10000, -2), '-M2');
});

test('openings: detects ECO opening and theory departure', () => {
  const info = detectOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h6']);
  assert.equal(info.eco, 'C50');
  assert.equal(info.name, 'Italian Game');
  assert.equal(info.bookPly, 5);
  assert.equal(info.departurePly, 6);
  assert.ok(info.alternatives.includes('Bc5') || info.alternatives.includes('Nf6'));
});

test('pgn: parses sample Opera Game and rejects Chess960 cleanly', () => {
  const parsed = parsePgnGame(SAMPLE_PGNS[0].pgn, { source: 'sample' });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.game.headers.white, 'Paul Morphy');
    assert.equal(parsed.game.headers.result, '1-0');
    assert.equal(parsed.game.moves.length, 33);
    assert.equal(parsed.game.moves[parsed.game.moves.length - 1].isCheckmate, true);
  }

  const chess960 = `[Variant "Chess960"]\n[White "A"]\n[Black "B"]\n1. e4 e5`;
  const rejected = parsePgnGame(chess960);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.match(rejected.error, /Chess960/i);
  }

  const multi = splitMultiPgn(`${SAMPLE_PGNS[0].pgn}\n\n${SAMPLE_PGNS[1].pgn}`);
  assert.equal(multi.length, 2);
  assert.equal(categorizeTimeControl('600+0'), 'rapid');
  assert.equal(categorizeTimeControl('180+2'), 'blitz');
  assert.equal(categorizeTimeControl('60+0'), 'bullet');
});

test('tactics: calculates material, game phase, and detects hanging piece / fork', () => {
  const startMat = calculateMaterialBalance(new Chess().fen());
  assert.equal(startMat.white, 39);
  assert.equal(startMat.diff, 0);
  assert.equal(determineGamePhase(new Chess().fen(), 2), 'opening');

  // Actually let's check hanging piece after White plays Nxe5 when Black defends/captures
  const before = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const c2 = new Chess(before);
  c2.move('Nxe5');
  const motifs = detectTacticalMotifs({
    fenBefore: before,
    fenAfter: c2.fen(),
    moverColor: 'w',
    playedSan: 'Nxe5',
    bestMoveSan: 'Bb5',
    playedUci: 'f3e5',
    bestMoveUci: 'f1b5',
    scoreCpBeforeMover: 30,
    scoreCpAfterMover: -280,
    mateInBefore: null,
    mateInAfter: null,
  });
  assert.ok(motifs.some((m) => m.type === 'Hanging Piece'));
});

test('puzzles: validates legal and solution moves', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 2 4';
  const win = validatePuzzleMove(fen, 'f3', 'f7', 'q', 'f3f7');
  assert.equal(win.validChessMove, true);
  assert.equal(win.isSolution, true);
  assert.equal(win.san, 'Qxf7#');

  const wrong = validatePuzzleMove(fen, 'a2', 'a3', 'q', 'f3f7');
  assert.equal(wrong.validChessMove, true);
  assert.equal(wrong.isSolution, false);
});

test('coaches: selects legal calibrated moves and detects live blunders', () => {
  const startFen = new Chess().fen();
  const lines = [
    { multipv: 1, depth: 10, nodes: 1000, nps: 10000, scoreCp: 35, mateIn: null, pvUci: ['e2e4'], pvSan: ['e4'] },
    { multipv: 2, depth: 10, nodes: 1000, nps: 10000, scoreCp: 25, mateIn: null, pvUci: ['d2d4'], pvSan: ['d4'] },
    { multipv: 3, depth: 10, nodes: 1000, nps: 10000, scoreCp: -190, mateIn: null, pvUci: ['g2g4'], pvSan: ['g4'] },
  ];
  const gm = COACH_PERSONAS[4]; // GM Aria -> only picks top line
  const gmMove = selectCoachMove(startFen, lines, gm, () => 0.99);
  assert.equal(gmMove?.uci, 'e2e4');

  const maya = COACH_PERSONAS[0]; // Beginner Maya -> can pick d4 when roll lands on 2nd PV, stays within maxSlipCp
  const mayaMove = selectCoachMove(startFen, lines, maya, () => 0.45);
  assert.equal(mayaMove?.uci, 'd2d4');

  const nudge = evaluateLiveMoveNudge({
    coach: maya,
    ply: 5,
    playerColor: 'w',
    playedSan: 'Nxe5',
    playedUci: 'f3e5',
    fenBefore: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
    fenAfter: 'r1bqkbnr/pppp1ppp/2n5/4N3/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 3',
    evalBefore: {
      fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
      depth: 10,
      nodes: 1000,
      nps: 10000,
      bestMoveUci: 'f1b5',
      bestMoveSan: 'Bb5',
      scoreCp: 35,
      mateIn: null,
      lines: [
        { multipv: 1, depth: 10, nodes: 1000, nps: 10000, scoreCp: 35, mateIn: null, pvUci: ['f1b5'], pvSan: ['Bb5'] },
      ],
      engineName: 'Stockfish 19',
      timestamp: Date.now(),
    },
    evalAfter: {
      fen: 'r1bqkbnr/pppp1ppp/2n5/4N3/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 3',
      depth: 10,
      nodes: 1000,
      nps: 10000,
      bestMoveUci: 'c6e5',
      bestMoveSan: 'Nxe5',
      scoreCp: -320,
      mateIn: null,
      lines: [],
      engineName: 'Stockfish 19',
      timestamp: Date.now(),
    },
  });
  assert.equal(nudge.isMistakeOrWorse, true);
  assert.equal(nudge.classification, 'Blunder');

  const record = buildGameRecordFromCoachSession({
    coach: maya,
    playerColor: 'w',
    moves: [],
    result: '1-0',
    termination: 'Checkmate',
  });
  assert.equal(record.source, 'coach');
  assert.equal(record.headers.white, 'You');
});

test('boardArrows: computes straight and knight L-arrows and toggles annotations cleanly', () => {
  const straight = computeArrowGeometry('e2', 'e4', 'w');
  assert.ok(straight);
  assert.equal(straight.isKnight, false);
  assert.ok(straight.pathD.startsWith('M 450,650 L '));
  assert.ok(straight.polygonD.startsWith('M ') && straight.polygonD.endsWith(' Z'));
  assert.equal(straight.polygonD.split(' L ').length, 7);

  const knight = computeArrowGeometry('g1', 'f3', 'w');
  assert.ok(knight);
  assert.equal(knight.isKnight, true);
  // Two line segments (bend + arrow tip)
  assert.equal(knight.pathD.split(' L ').length, 3);
  assert.ok(knight.polygonD.startsWith('M ') && knight.polygonD.endsWith(' Z'));
  assert.equal(knight.polygonD.split(' L ').length, 9);

  assert.equal(computeArrowGeometry('e2', 'e2', 'w'), null);

  assert.equal(getAnnotationColorFromModifiers({}, 'arrow'), '#ffa500');
  assert.equal(getAnnotationColorFromModifiers({}, 'highlight'), '#eb6150');
  assert.equal(getAnnotationColorFromModifiers({ shiftKey: true }, 'arrow'), '#22c55e');
  assert.equal(getAnnotationColorFromModifiers({ altKey: true }, 'arrow'), '#38bdf8');
  assert.equal(getAnnotationColorFromModifiers({ ctrlKey: true }, 'arrow'), '#ef4444');

  // Toggle arrow on -> update color -> toggle off
  let arrows = toggleUserArrow([], 'e2', 'e4', '#ffa500');
  assert.equal(arrows.length, 1);
  arrows = toggleUserArrow(arrows, 'e2', 'e4', '#22c55e');
  assert.equal(arrows.length, 1);
  assert.equal(arrows[0].color, '#22c55e');
  arrows = toggleUserArrow(arrows, 'e2', 'e4', '#22c55e');
  assert.equal(arrows.length, 0);

  // Toggle square highlight on -> off
  let hls = toggleUserHighlight([], 'd5', '#eb6150');
  assert.equal(hls.length, 1);
  hls = toggleUserHighlight(hls, 'd5', '#eb6150');
  assert.equal(hls.length, 0);
});

test('boardThemes: provides 8 valid distinct palettes and safe fallback', () => {
  assert.equal(BOARD_THEME_LIST.length, 8);
  for (const theme of BOARD_THEME_LIST) {
    assert.match(theme.light, /^#[0-9a-f]{6}$/i);
    assert.match(theme.dark, /^#[0-9a-f]{6}$/i);
    assert.notEqual(theme.light, theme.dark);
    assert.equal(getBoardTheme(theme.id).id, theme.id);
  }
  assert.equal(getBoardTheme('unknown-theme').id, 'emerald');
  assert.equal(getBoardTheme(undefined).id, 'emerald');
});

test('gameInsights: classification order, game rating, phase insights, headline, and key moment navigation', () => {
  assert.equal(CLASSIFICATION_DISPLAY_ORDER.length, 10);
  assert.equal(CLASSIFICATION_DISPLAY_ORDER[0].key, 'Brilliant');
  assert.equal(CLASSIFICATION_DISPLAY_ORDER[8].label, 'Miss');
  assert.equal(CLASSIFICATION_DISPLAY_ORDER[9].key, 'Blunder');

  const highRating = estimateGameRating({ accuracy: 96, acpl: 12, blunders: 0 });
  const lowRating = estimateGameRating({ accuracy: 62, acpl: 130, blunders: 3 });
  assert.ok(highRating > lowRating);
  assert.ok(highRating >= 300 && highRating <= 2800);

  const moves: AnalyzedMove[] = [
    makeAnalyzedMove({ ply: 1, color: 'w', phase: 'opening', classification: 'Book', accuracy: 100 }),
    makeAnalyzedMove({ ply: 2, color: 'b', phase: 'opening', classification: 'Book', accuracy: 100 }),
    makeAnalyzedMove({ ply: 9, moveNumber: 5, color: 'w', phase: 'middlegame', classification: 'Great', san: 'Qh5', accuracy: 97 }),
    makeAnalyzedMove({ ply: 10, moveNumber: 5, color: 'b', phase: 'middlegame', classification: 'Blunder', san: 'g6', accuracy: 30, cpLoss: 420 }),
    makeAnalyzedMove({ ply: 25, moveNumber: 13, color: 'w', phase: 'endgame', classification: 'Best', accuracy: 99 }),
  ];

  const phases = computePhaseInsights(moves);
  assert.equal(phases.length, 4);
  const opening = phases.find((p) => p.key === 'opening')!;
  const endgame = phases.find((p) => p.key === 'endgame')!;
  assert.equal(opening.white.tier, 'best');
  assert.equal(endgame.black.tier, 'none');

  const analysis: NonNullable<GameRecord['analysis']> = {
    depth: 12,
    multiPV: 3,
    engineName: 'Stockfish 19 WASM',
    whiteAccuracy: 97.5,
    blackAccuracy: 64.2,
    whiteAcpl: 10,
    blackAcpl: 95,
    opening: {
      eco: 'C50',
      name: 'Italian Game',
      bookPly: 2,
      departurePly: 3,
      firstInaccuracyPly: null,
      alternatives: [],
    },
    moves,
    counts: {
      white: { ...emptyCounts(), Book: 1, Great: 1, Best: 1 },
      black: { ...emptyCounts(), Book: 1, Blunder: 1 },
    },
  };

  const headline = buildCoachHeadline(analysis, {
    event: 'Casual Game',
    site: 'Paris',
    date: '1858.11.01',
    white: 'Paul Morphy',
    black: 'Opponent',
    result: '1-0',
  });
  assert.match(headline, /Opening tactic|Qh5/);

  assert.equal(getNextKeyMomentPly(moves, 0), 9);
  assert.equal(getNextKeyMomentPly(moves, 9), 10);
  // Wraps back to first key moment when past the last one
  assert.equal(getNextKeyMomentPly(moves, 20), 9);
});



