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
import {
  buildOpeningDatabaseFromTsv,
  detectOpening,
  normalizeOpeningFen,
} from './openings';
import { isBookMovePly, isStrictlyBookPositionIndex } from '../engine/gameAnalyzer';
import { categorizeTimeControl, parsePgnGame, SAMPLE_PGNS, splitMultiPgn } from './pgn';
import { calculateMaterialBalance, detectTacticalMotifs, determineGamePhase } from './tactics';
import { validatePuzzleMove, verifyAlternativePuzzleMove } from './puzzles';
import {
  allowsOpponentMateInOne,
  buildGameRecordFromCoachSession,
  COACH_PERSONAS,
  derivePostMoveEval,
  evaluateLiveMoveNudge,
  getCoachStrengthOptions,
  selectCoachMove,
} from './coaches';
import { StockfishEngineService } from '../engine/stockfishService';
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
  const info = detectOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'a5']);
  assert.equal(info.eco, 'C50');
  assert.equal(info.name, 'Italian Game');
  assert.equal(info.bookPly, 5);
  assert.equal(info.departurePly, 6);
  assert.ok(info.alternatives.includes('Bc5') || info.alternatives.includes('Nf6'));

  const antiFriedLiver = detectOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h6']);
  assert.equal(antiFriedLiver.eco, 'C50');
  assert.match(antiFriedLiver.name, /Anti-Fried Liver/i);
  assert.equal(antiFriedLiver.bookPly, 6);
  assert.equal(antiFriedLiver.departurePly, null);
});

test('openings: detects transpositions via normalized FEN (1.Nf3 d5 2.d4 vs 1.d4 d5 2.Nf3)', () => {
  const viaReti = detectOpening(['Nf3', 'd5', 'd4']);
  const viaQp = detectOpening(['d4', 'd5', 'Nf3']);
  assert.equal(viaReti.eco, viaQp.eco);
  assert.equal(viaReti.name, viaQp.name);
  assert.equal(viaReti.eco, 'D02');
  assert.equal(viaReti.name, "Queen's Pawn Game: Zukertort Variation");
  assert.equal(viaReti.bookPly, 3);
  assert.equal(viaQp.bookPly, 3);
  assert.equal(viaReti.departurePly, null);
  assert.equal(viaQp.departurePly, null);
  assert.deepEqual(viaReti.alternatives, viaQp.alternatives);

  // Same departure after identical transposed position
  const viaRetiDeviated = detectOpening(['Nf3', 'd5', 'd4', 'a5']);
  const viaQpDeviated = detectOpening(['d4', 'd5', 'Nf3', 'a5']);
  assert.equal(viaRetiDeviated.eco, viaQpDeviated.eco);
  assert.equal(viaRetiDeviated.name, viaQpDeviated.name);
  assert.equal(viaRetiDeviated.bookPly, 3);
  assert.equal(viaRetiDeviated.departurePly, 4);
  assert.equal(viaQpDeviated.departurePly, 4);

  // Cross-opening transposition into Nimzo-Indian Defense
  const nimzoEnglish = detectOpening(['c4', 'Nf6', 'Nc3', 'e6', 'd4', 'Bb4']);
  const nimzoStandard = detectOpening(['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4']);
  assert.equal(nimzoEnglish.eco, 'E20');
  assert.equal(nimzoStandard.eco, 'E20');
  assert.equal(nimzoEnglish.name, 'Nimzo-Indian Defense');
  assert.equal(nimzoStandard.name, 'Nimzo-Indian Defense');
  assert.equal(nimzoEnglish.bookPly, 6);
  assert.equal(nimzoStandard.bookPly, 6);

  // FEN normalization strips halfmove/fullmove counters while preserving ep/castling
  assert.equal(
    normalizeOpeningFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'),
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -'
  );

  // Custom TSV builder handles eco\tname\tpgn format directly
  const customDb = buildOpeningDatabaseFromTsv(
    'eco\tname\tpgn\nD02\tCustom Zukertort\t1. d4 d5 2. Nf3\n'
  );
  const customMatch = detectOpening(['Nf3', 'd5', 'd4'], undefined, undefined, {
    database: customDb,
  });
  assert.equal(customMatch.eco, 'D02');
  assert.equal(customMatch.name, 'Custom Zukertort');
  assert.equal(customMatch.bookPly, 3);
});

test('openings & book tracking: handles ~16 plies, rejects tempo waste, and fixes Book classification & departure', () => {
  // 16+ plies of King's Indian Mar del Plata: tracks bookPly up to 16 and sets departure to 17
  const kid18 = [
    'd4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6',
    'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7',
    'b4', 'Nh5',
  ];
  const deepInfo = detectOpening(kid18);
  assert.equal(deepInfo.eco, 'E97');
  assert.equal(deepInfo.bookPly, 16);
  assert.equal(deepInfo.departurePly, 17);
  assert.equal(isBookMovePly(16, deepInfo), true);
  assert.equal(isBookMovePly(17, deepInfo), false);
  assert.equal(isStrictlyBookPositionIndex(15, deepInfo), true);
  assert.equal(isStrictlyBookPositionIndex(16, deepInfo), false);

  // Tempo-wasting maneuver 1.Nf3 Nf6 2.Ng1 Ng8 3.e4 e5 must NOT falsely match C20 (2 plies)
  const tempoWaste = detectOpening(['Nf3', 'Nf6', 'Ng1', 'Ng8', 'e4', 'e5']);
  assert.equal(tempoWaste.eco, 'A05');
  assert.equal(tempoWaste.bookPly, 2);
  assert.equal(tempoWaste.departurePly, 3);
  assert.equal(isBookMovePly(2, tempoWaste), true);
  assert.equal(isBookMovePly(3, tempoWaste), false);
  assert.equal(isBookMovePly(6, tempoWaste), false);

  // Transposition bridge (e.g. KID 3.Nc3 Bg7 4.g3 O-O 5.Bg2 d6): non-book bridge plies 7-8 are not Book
  const bridged = detectOpening(['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'g3', 'O-O', 'Bg2', 'd6']);
  assert.equal(bridged.bookPly, 10);
  assert.equal(bridged.departurePly, 7);
  assert.equal(isBookMovePly(6, bridged), true);
  assert.equal(isBookMovePly(7, bridged), false);
  assert.equal(isBookMovePly(8, bridged), false);
  assert.equal(isBookMovePly(9, bridged), true);
  assert.equal(isStrictlyBookPositionIndex(6, bridged), false);
  assert.equal(isStrictlyBookPositionIndex(7, bridged), false);
  assert.equal(isStrictlyBookPositionIndex(8, bridged), false);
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

test('pgn: supports custom FEN start, en passant, castling, promotion, draws, timeouts, resignations, incomplete games, and deduplication', async () => {
  const { computeGameFingerprint } = await import('./pgn');

  // Custom FEN + From Position + castling + en passant + promotion
  const customPgn = `[Event "Custom End"]
[Site "Local"]
[Date "2026.01.10"]
[White "White"]
[Black "Black"]
[Variant "From Position"]
[FEN "r3k2r/pPppqppp/8/2P1p3/3P4/8/PPPP1PPP/R3K2R w KQkq - 0 1"]
[Result "1-0"]

1. b8=Q+ Rxb8 2. O-O *`;
  const customParsed = parsePgnGame(customPgn);
  assert.equal(customParsed.ok, true);
  if (customParsed.ok) {
    assert.equal(
      customParsed.game.headers.startFen,
      'r3k2r/pPppqppp/8/2P1p3/3P4/8/PPPP1PPP/R3K2R w KQkq - 0 1'
    );
    assert.equal(customParsed.game.moves[0].san, 'b8=Q+');
    assert.equal(customParsed.game.moves[2].san, 'O-O');
    assert.equal(customParsed.game.headers.result, '*');
  }

  // En passant + draw + resignation/timeout headers
  const epPgn = `[Event "Casual"]
[Date "2026.02.01"]
[White "A"]
[Black "B"]
[Termination "White wins on time"]
[Result "1-0"]

1. e4 a6 2. e5 d5 3. exd6 1-0`;
  const epParsed = parsePgnGame(epPgn);
  assert.equal(epParsed.ok, true);
  if (epParsed.ok) {
    assert.equal(epParsed.game.moves[4].san, 'exd6');
    assert.equal(epParsed.game.moves[4].isCapture, true);
    assert.equal(epParsed.game.headers.termination, 'White wins on time');
  }

  const drawParsed = parsePgnGame(`[Result "1/2-1/2"]\n1. e4 e5 2. Nf3 Nc6 1/2-1/2`);
  assert.equal(drawParsed.ok, true);
  if (drawParsed.ok) {
    assert.equal(drawParsed.game.headers.result, '1/2-1/2');
    // Identical games from different sources produce identical fingerprint
    const copy = parsePgnGame(`[Event "Mirror"]\n[Result "1/2-1/2"]\n1. e4 e5 2. Nf3 Nc6 1/2-1/2`);
    assert.equal(copy.ok, true);
    if (copy.ok) {
      assert.equal(computeGameFingerprint(drawParsed.game), computeGameFingerprint(copy.game));
    }
  }

  // Rejects Crazyhouse variant cleanly
  const crazy = parsePgnGame(`[Variant "Crazyhouse"]\n1. e4 e5`);
  assert.equal(crazy.ok, false);
});

test('tactics: detects 2-ply material sacrifice for Brilliant moves and back-rank weakness', async () => {
  const { detectMaterialSacrifice } = await import('./tactics');

  // Greek Gift sacrifice position: White plays Bxh7+ where Black Kxh7 recaptures on next ply
  const fenBefore = 'r1bq1rk1/pppn1ppp/4pn2/3p4/1b1P4/2NBPN2/PPPB1PPP/R2QK2R w KQ - 0 8';
  const cAfter = new Chess(fenBefore);
  cAfter.move('Bxh7+');
  const sac = detectMaterialSacrifice({
    fenBefore,
    fenAfter: cAfter.fen(),
    moverColor: 'w',
    playedUci: 'd3h7',
    cpAfterMover: 210,
    mateInAfterMover: null,
    cpLoss: 0,
  });
  assert.equal(sac, true);

  // Back rank weakness detected when White plays a move ignoring back-rank luft
  const weakBefore = '3r2k1/5ppp/8/8/8/8/5PPP/4Q1K1 w - - 0 1';
  const cWeak = new Chess(weakBefore);
  cWeak.move('Qa5');
  const motifs = detectTacticalMotifs({
    fenBefore: weakBefore,
    fenAfter: cWeak.fen(),
    moverColor: 'w',
    playedSan: 'Qa5',
    bestMoveSan: 'h3',
    playedUci: 'e1a5',
    bestMoveUci: 'h2h3',
    scoreCpBeforeMover: 350,
    scoreCpAfterMover: -900,
    mateInBefore: null,
    mateInAfter: -1,
  });
  assert.ok(motifs.some((m) => m.type === 'Back Rank Weakness'));
});

test('puzzles: verifies multi-move Stockfish sequence, alternative solutions, ambiguity rejection, SM-2 repetition, and analytics', async () => {
  const {
    computePuzzleAnalytics,
    isPuzzleDue,
    recordPuzzleAttempt,
    verifyPuzzleWithStockfish,
  } = await import('./puzzles');

  // Scholar's mate puzzle with 1. Qxf7#
  const mateFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 2 4';
  const basePuzzle = {
    id: 'p_test_1',
    gameId: 'g1',
    sourceLabel: 'Test Game',
    moveNumber: 4,
    ply: 7,
    playerColor: 'w' as const,
    fen: mateFen,
    solutionUci: ['f3f7'],
    solutionSan: ['Qxf7#'],
    acceptedMovesUci: ['f3f7', 'c4f7'],
    theme: 'Missed Checkmate' as const,
    evalGainCp: 900,
    mateIn: 1,
    explanation: 'Mate on f7.',
    hints: ['Check f7'],
    status: 'unsolved' as const,
    attempts: 0,
    createdAt: 1000,
  };

  // Alternative move c4f7 accepted as valid alternative
  const altCheck = validatePuzzleMove(
    mateFen,
    'c4',
    'f7',
    'q',
    'f3f7',
    basePuzzle.acceptedMovesUci
  );
  assert.equal(altCheck.isSolution, true);
  assert.equal(altCheck.isAlternativeSolution, true);

  // Multi-move verification & ambiguity detection via mock Stockfish analyzer
  const verified = await verifyPuzzleWithStockfish(basePuzzle, async ({ fen }) => ({
    fen,
    depth: 22,
    nodes: 50000,
    nps: 500000,
    bestMoveUci: 'f3f7',
    bestMoveSan: 'Qxf7#',
    scoreCp: 10000,
    mateIn: 1,
    lines: [
      {
        multipv: 1,
        depth: 22,
        nodes: 50000,
        nps: 500000,
        scoreCp: 10000,
        mateIn: 1,
        pvUci: ['f3f7'],
        pvSan: ['Qxf7#'],
      },
      {
        multipv: 2,
        depth: 22,
        nodes: 50000,
        nps: 500000,
        scoreCp: 120,
        mateIn: null,
        pvUci: ['g1e2'],
        pvSan: ['Ne2'],
      },
    ],
    engineName: 'Stockfish 19',
    timestamp: 1,
  }));
  assert.equal(verified.valid, true);
  assert.equal(verified.ambiguous, false);
  assert.equal(verified.puzzle.verifiedDepth, 22);

  // Ambiguous position: 3 co-equal +4.0 winning moves with no mate
  const ambiguous = await verifyPuzzleWithStockfish(
    { ...basePuzzle, mateIn: null, evalGainCp: 150 },
    async ({ fen }) => ({
      fen,
      depth: 18,
      nodes: 10000,
      nps: 100000,
      bestMoveUci: 'f3f7',
      bestMoveSan: 'Qxf7+',
      scoreCp: 420,
      mateIn: null,
      lines: [
        { multipv: 1, depth: 18, nodes: 1, nps: 1, scoreCp: 420, mateIn: null, pvUci: ['f3f7'], pvSan: ['Qxf7+'] },
        { multipv: 2, depth: 18, nodes: 1, nps: 1, scoreCp: 410, mateIn: null, pvUci: ['c4f7'], pvSan: ['Bxf7+'] },
        { multipv: 3, depth: 18, nodes: 1, nps: 1, scoreCp: 400, mateIn: null, pvUci: ['d2d4'], pvSan: ['d4'] },
      ],
      engineName: 'Stockfish 19',
      timestamp: 1,
    })
  );
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.valid, false);

  // Spaced repetition SM-2 scheduling and puzzle analytics
  const now = 1_700_000_000_000;
  let updated = recordPuzzleAttempt(basePuzzle, false, 18000, now);
  assert.equal(updated.status, 'failed');
  assert.equal(updated.failedCount, 1);
  assert.equal(isPuzzleDue(updated, now + 5000), true);

  updated = recordPuzzleAttempt(updated, true, 8000, now + 60000);
  assert.equal(updated.status, 'solved');
  assert.equal(updated.intervalDays, 1);
  assert.equal(isPuzzleDue(updated, now + 120000), false);
  assert.equal(isPuzzleDue(updated, now + 2 * 86400000), true);

  const pAnalytics = computePuzzleAnalytics([updated]);
  assert.equal(pAnalytics.totalAttempts, 2);
  assert.equal(pAnalytics.successRatePct, 50);
  assert.equal(pAnalytics.failedThemes.length, 1);
  assert.equal(pAnalytics.failedThemes[0].theme, 'Missed Checkmate');
});

test('gameInsights & stats: builds full game review report and computes statistics strictly from analyzed games', async () => {
  const { computeGameReviewReport } = await import('./gameInsights');
  const { computePlayerStatistics } = await import('./stats');

  const moves: AnalyzedMove[] = [
    makeAnalyzedMove({ ply: 1, moveNumber: 1, color: 'w', phase: 'opening', classification: 'Book', winPctBefore: 52, winPctAfter: 52 }),
    makeAnalyzedMove({ ply: 4, moveNumber: 2, color: 'b', phase: 'opening', classification: 'Inaccuracy', san: 'h6', bestMoveSan: 'Nc6', cpLoss: 65, winPctBefore: 48, winPctAfter: 41, winPctLoss: 7 }),
    makeAnalyzedMove({ ply: 9, moveNumber: 5, color: 'w', phase: 'middlegame', classification: 'Great', san: 'Qh5', bestMoveSan: 'Qh5', cpLoss: 0, winPctBefore: 55, winPctAfter: 74, winPctLoss: 0 }),
    makeAnalyzedMove({ ply: 12, moveNumber: 6, color: 'b', phase: 'middlegame', classification: 'Blunder', san: 'g6', bestMoveSan: 'Qe7', cpLoss: 390, winPctBefore: 35, winPctAfter: 8, winPctLoss: 27, evalAfter: { ...makeAnalyzedMove({}).evalAfter, scoreCp: 450 } }),
    makeAnalyzedMove({ ply: 30, moveNumber: 15, color: 'b', phase: 'endgame', classification: 'Mistake', san: 'Kf8', bestMoveSan: 'Kd7', cpLoss: 150, winPctBefore: 25, winPctAfter: 12, winPctLoss: 13, evalAfter: { ...makeAnalyzedMove({}).evalAfter, scoreCp: 350 } }),
  ];

  const analysis: NonNullable<GameRecord['analysis']> = {
    depth: 18,
    multiPV: 3,
    engineName: 'Stockfish 19 WASM',
    whiteAccuracy: 94.5,
    blackAccuracy: 62.0,
    whiteAcpl: 12,
    blackAcpl: 98,
    opening: { eco: 'C50', name: 'Italian Game', bookPly: 2, departurePly: 3, firstInaccuracyPly: 4, alternatives: [] },
    moves,
    counts: {
      white: { ...emptyCounts(), Book: 1, Great: 1 },
      black: { ...emptyCounts(), Inaccuracy: 1, Blunder: 1, Mistake: 1 },
    },
  };

  const report = computeGameReviewReport(analysis);
  assert.equal(report.biggestBlunder?.ply, 12);
  assert.equal(report.biggestMistake?.ply, 30);
  assert.equal(report.bestMove?.ply, 9);
  assert.equal(report.openingMistakes.length, 1);
  assert.equal(report.middlegameWeaknesses.length, 1);
  assert.equal(report.endgameMistakes.length, 1);

  const analyzedGame: GameRecord = {
    id: 'g_analyzed',
    source: 'pgn',
    pgn: '1. e4 e5 1-0',
    playerPerspective: 'b',
    headers: {
      event: 'Test',
      site: 'Local',
      date: '2026-03-01',
      white: 'Opponent',
      black: 'Hero',
      result: '0-1',
      timeCategory: 'blitz',
    },
    moves: [],
    importedAt: 1000,
    analysis,
  };

  const unanalyzedGame: GameRecord = {
    ...analyzedGame,
    id: 'g_unanalyzed',
    headers: { ...analyzedGame.headers, result: '1-0' },
    importedAt: 2000,
    analysis: undefined,
  };

  const stats = computePlayerStatistics([analyzedGame, unanalyzedGame]);
  // Total imported is 2, analyzed is 1, and W/D/L reflects ONLY analyzedGame (0-1 for Black = 100% win)
  assert.equal(stats.totalGames, 2);
  assert.equal(stats.analyzedGames, 1);
  assert.equal(stats.wins, 1);
  assert.equal(stats.losses, 0);
  assert.equal(stats.winPct, 100);
  assert.equal(stats.blundersPer10Games, 10);
  assert.equal(stats.mistakesPer10Games, 10);
  assert.equal(stats.acplTrend.length, 1);
  assert.equal(stats.improvementWindows.last20.sampleCount, 1);
  assert.equal(stats.improvementWindows.last50.sampleCount, 1);
  assert.equal(stats.improvementWindows.last100.sampleCount, 1);
  assert.ok(stats.weaknesses.positionalWeaknesses.length >= 1);
  assert.ok(stats.weaknesses.endgameWeaknesses.length >= 1);
});

test('stats: sorts analyzed games by actual game date and uses draws = 0.5 consistently across win rates', async () => {
  const { computePlayerStatistics } = await import('./stats');
  const makeGame = (params: {
    id: string;
    date: string;
    importedAt: number;
    color: 'w' | 'b';
    result: '1-0' | '0-1' | '1/2-1/2';
    acpl: number;
  }): GameRecord => ({
    id: params.id,
    source: 'pgn',
    pgn: '1. e4 e5',
    playerPerspective: params.color,
    headers: {
      event: 'Test',
      site: 'Local',
      date: params.date,
      white: params.color === 'w' ? 'Hero' : 'Opp',
      black: params.color === 'b' ? 'Hero' : 'Opp',
      result: params.result,
      timeCategory: 'rapid',
    },
    moves: [],
    importedAt: params.importedAt,
    analysis: {
      depth: 14,
      multiPV: 2,
      engineName: 'Stockfish 19 WASM',
      whiteAccuracy: 90,
      blackAccuracy: 90,
      whiteAcpl: params.acpl,
      blackAcpl: params.acpl,
      opening: { eco: 'C50', name: 'Italian Game', bookPly: 2, departurePly: 3, firstInaccuracyPly: null, alternatives: [] },
      moves: [],
      counts: { white: emptyCounts(), black: emptyCounts() },
    },
  });

  // Imported in reverse chronological order relative to headers.date
  const newerGameImportedFirst = makeGame({
    id: 'newer',
    date: '2026.03.10',
    importedAt: 1000,
    color: 'w',
    result: '1-0',
    acpl: 15,
  });
  const olderGameImportedLater = makeGame({
    id: 'older',
    date: '2026-01-05',
    importedAt: 5000,
    color: 'b',
    result: '1/2-1/2',
    acpl: 45,
  });

  const stats = computePlayerStatistics([newerGameImportedFirst, olderGameImportedLater]);
  assert.deepEqual(
    stats.timeline.map((t) => t.date),
    ['2026-01-05', '2026.03.10']
  );
  // 1 win + 1 draw = 1.5 / 2 = 75% across overall, opening, time control, and improvement windows
  assert.equal(stats.winPct, 75);
  assert.equal(stats.openings[0].winRate, 75);
  assert.equal(stats.timeControls[0].winRate, 75);
  assert.equal(stats.improvementWindows.last20.winPct, 75);
  // Color stats also treat draw = 0.5 consistently (White: 1 win = 100%, Black: 1 draw = 50%)
  assert.equal(stats.whiteStats.winPct, 100);
  assert.equal(stats.blackStats.winPct, 50);
});

test('puzzles: verifyAlternativePuzzleMove builds full multi-move continuation and verifies alternatives at later steps', async () => {
  const startFen = 'r1bq1rk1/pppp1ppp/2n5/2b1p3/4P3/2NP1N2/PPP2PPP/R1BQKB1R w KQ - 0 7';

  // Step 0: play an alternative first move (d3d4) in a 3-ply puzzle; Stockfish returns a full PV continuation
  const step0Alt = await verifyAlternativePuzzleMove({
    fenBefore: startFen,
    playedUci: 'd3d4',
    expectedUci: 'f3e5',
    playerColor: 'w',
    remainingMovesNeeded: 3,
    analyzePosition: async () => ({
      fen: startFen,
      depth: 14,
      nodes: 5000,
      nps: 50000,
      bestMoveUci: 'f3e5',
      bestMoveSan: 'Nxe5',
      scoreCp: 240,
      mateIn: null,
      lines: [
        { multipv: 1, depth: 14, nodes: 5000, nps: 50000, scoreCp: 240, mateIn: null, pvUci: ['f3e5', 'c6e5', 'd3d4'], pvSan: ['Nxe5', 'Nxe5', 'd4'] },
        { multipv: 2, depth: 14, nodes: 5000, nps: 50000, scoreCp: 215, mateIn: null, pvUci: ['d3d4', 'e5d4', 'c3d5'], pvSan: ['d4', 'exd4', 'Nd5'] },
      ],
      engineName: 'Stockfish',
      timestamp: 0,
    }),
  });
  assert.equal(step0Alt.accepted, true);
  assert.deepEqual(step0Alt.continuationUci, ['d3d4', 'e5d4', 'c3d5']);

  // Step 2 (after 1. d4 exd4): verify a non-primary move at stepIndex 2
  const afterReplyFen = 'r1bq1rk1/pppp1ppp/2n5/2b5/3pP3/2N2N2/PPP2PPP/R1BQKB1R w KQ - 0 8';
  const step2Alt = await verifyAlternativePuzzleMove({
    fenBefore: afterReplyFen,
    playedUci: 'c3a4',
    expectedUci: 'c3d5',
    playerColor: 'w',
    remainingMovesNeeded: 1,
    analyzePosition: async ({ fen }) => ({
      fen,
      depth: 14,
      nodes: 3000,
      nps: 30000,
      bestMoveUci: 'c3d5',
      bestMoveSan: 'Nd5',
      scoreCp: 210,
      mateIn: null,
      lines: [
        { multipv: 1, depth: 14, nodes: 3000, nps: 30000, scoreCp: 210, mateIn: null, pvUci: ['c3d5'], pvSan: ['Nd5'] },
        { multipv: 2, depth: 14, nodes: 3000, nps: 30000, scoreCp: 190, mateIn: null, pvUci: ['c3a4'], pvSan: ['Na4'] },
      ],
      engineName: 'Stockfish',
      timestamp: 0,
    }),
  });
  assert.equal(step2Alt.accepted, true);
  assert.deepEqual(step2Alt.continuationUci, ['c3a4']);

  // Reject a blunder alternative
  const step2Blunder = await verifyAlternativePuzzleMove({
    fenBefore: afterReplyFen,
    playedUci: 'd1d4',
    expectedUci: 'c3d5',
    playerColor: 'w',
    remainingMovesNeeded: 1,
    analyzePosition: async ({ fen }) =>
      fen === afterReplyFen
        ? {
            fen,
            depth: 14,
            nodes: 3000,
            nps: 30000,
            bestMoveUci: 'c3d5',
            bestMoveSan: 'Nd5',
            scoreCp: 210,
            mateIn: null,
            lines: [{ multipv: 1, depth: 14, nodes: 3000, nps: 30000, scoreCp: 210, mateIn: null, pvUci: ['c3d5'], pvSan: ['Nd5'] }],
            engineName: 'Stockfish',
            timestamp: 0,
          }
        : {
            fen,
            depth: 13,
            nodes: 3000,
            nps: 30000,
            bestMoveUci: 'c6d4',
            bestMoveSan: 'Nxd4',
            scoreCp: -650,
            mateIn: null,
            lines: [{ multipv: 1, depth: 13, nodes: 3000, nps: 30000, scoreCp: -650, mateIn: null, pvUci: ['c6d4'], pvSan: ['Nxd4'] }],
            engineName: 'Stockfish',
            timestamp: 0,
          },
  });
  assert.equal(step2Blunder.accepted, false);
});

test('coaches: 750 Elo Maya avoids 1-move self-mate, misses 2-move tactics, and never leaks strength into bestMove advice', () => {
  const maya = COACH_PERSONAS[0];
  assert.equal(maya.elo, 750);
  assert.equal(maya.skillLevel, 0);

  // 1) Fool's mate setup: Black to move after 1. f3 e5 2. g4? (actually White plays 1. f3 e5 2. g4 -> Qh4#;
  //    or White after 1. f3 e5 with g2g4 allowing ...Qh4#). Here White has g2g4 which walks into 1-move mate ...Qh4#.
  const beforeSelfMateFen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  assert.equal(allowsOpponentMateInOne(beforeSelfMateFen, { from: 'g2', to: 'g4' }), true);
  assert.equal(allowsOpponentMateInOne(beforeSelfMateFen, { from: 'e2', to: 'e3' }), false);

  const dangerousLines = [
    { multipv: 1, depth: 6, nodes: 500, nps: 5000, scoreCp: -9990, mateIn: -1, pvUci: ['g2g4', 'd8h4'], pvSan: ['g4', 'Qh4#'] },
    { multipv: 2, depth: 6, nodes: 500, nps: 5000, scoreCp: -40, mateIn: null, pvUci: ['e2e4'], pvSan: ['e4'] },
    { multipv: 3, depth: 6, nodes: 500, nps: 5000, scoreCp: -55, mateIn: null, pvUci: ['d2d4'], pvSan: ['d4'] },
  ];
  for (const r of [0.01, 0.15, 0.5, 0.85, 0.99]) {
    const picked = selectCoachMove(beforeSelfMateFen, dangerousLines, maya, () => r);
    assert.ok(picked);
    assert.notEqual(picked.uci, 'g2g4');
    assert.equal(allowsOpponentMateInOne(beforeSelfMateFen, picked), false);
  }

  // 2) Missing 2-move tactic while still playing immediate mate-in-1
  const tacticalFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  const twoMoveTacticLines = [
    { multipv: 1, depth: 7, nodes: 800, nps: 8000, scoreCp: 320, mateIn: null, pvUci: ['c4f7', 'e8f7', 'f3e5'], pvSan: ['Bxf7+', 'Kxf7', 'Nxe5+'] },
    { multipv: 2, depth: 7, nodes: 800, nps: 8000, scoreCp: 40, mateIn: null, pvUci: ['b1c3'], pvSan: ['Nc3'] },
    { multipv: 3, depth: 7, nodes: 800, nps: 8000, scoreCp: 25, mateIn: null, pvUci: ['d2d3'], pvSan: ['d3'] },
  ];
  // Low roll (< missTwoMoveTacticRate 0.65 and skipping humanErrorRate on 2nd check) -> misses c4f7 tactic
  let rollCall = 0;
  const rolls = [0.1, 0.9, 0.5];
  const missedTacticPick = selectCoachMove(tacticalFen, twoMoveTacticLines, maya, () => rolls[rollCall++] ?? 0.5);
  assert.ok(missedTacticPick);
  assert.notEqual(missedTacticPick.uci, 'c4f7');

  // Immediate Mate-in-1 is still taken cleanly (Scholar's mate Qxf7#)
  const mateIn1Fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 2 4';
  const mateLines = [
    { multipv: 1, depth: 7, nodes: 800, nps: 8000, scoreCp: 9990, mateIn: 1, pvUci: ['f3f7'], pvSan: ['Qxf7#'] },
    { multipv: 2, depth: 7, nodes: 800, nps: 8000, scoreCp: 40, mateIn: null, pvUci: ['g1e2'], pvSan: ['Ne2'] },
  ];
  const matePick = selectCoachMove(mateIn1Fen, mateLines, maya, () => 0.05);
  assert.equal(matePick?.uci, 'f3f7');

  // 3) Live Coach Feedback always recommends lines[0] even when bestMoveUci was weakened by Skill Level
  const nudge = evaluateLiveMoveNudge({
    coach: maya,
    ply: 3,
    playerColor: 'w',
    playedSan: 'g4',
    playedUci: 'g2g4',
    fenBefore: beforeSelfMateFen,
    fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    evalBefore: {
      fen: beforeSelfMateFen,
      depth: 7,
      nodes: 500,
      nps: 5000,
      bestMoveUci: 'a2a3', // Weakened Skill Level 0 engine choice
      bestMoveSan: 'a3',
      scoreCp: -30,
      mateIn: null,
      lines: [
        { multipv: 1, depth: 7, nodes: 500, nps: 5000, scoreCp: -30, mateIn: null, pvUci: ['e2e4'], pvSan: ['e4'] },
      ],
      engineName: 'Stockfish 19',
      timestamp: Date.now(),
    },
    evalAfter: {
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
      depth: 7,
      nodes: 500,
      nps: 5000,
      bestMoveUci: 'd8h4',
      bestMoveSan: 'Qh4#',
      scoreCp: -10000,
      mateIn: -1,
      lines: [],
      engineName: 'Stockfish 19',
      timestamp: Date.now(),
    },
  });
  assert.equal(nudge.bestMoveSan, 'e4');
  assert.equal(nudge.classification, 'Blunder');
});

test('coaches: strength options, zero-duplicate post-move eval derivation, and cache key isolation', () => {
  const maya = COACH_PERSONAS[0];
  const elena = COACH_PERSONAS[2];
  assert.deepEqual(getCoachStrengthOptions(maya), {
    skillLevel: 0,
    uciElo: undefined,
    limitStrength: false,
  });
  assert.deepEqual(getCoachStrengthOptions(elena), {
    skillLevel: 9,
    uciElo: 1500,
    limitStrength: true,
  });

  // Cache key must isolate Skill Level / UCI_Elo searches from full-strength analysis caches
  const startFen = new Chess().fen();
  const fullKey = StockfishEngineService.buildCacheKey(startFen, 10, 3);
  const mayaKey = StockfishEngineService.buildCacheKey(startFen, 10, 3, undefined, getCoachStrengthOptions(maya));
  const elenaKey = StockfishEngineService.buildCacheKey(startFen, 10, 3, undefined, getCoachStrengthOptions(elena));
  assert.notEqual(fullKey, mayaKey);
  assert.notEqual(fullKey, elenaKey);
  assert.notEqual(mayaKey, elenaKey);

  // derivePostMoveEval extracts continuation from PV without running a 2nd Stockfish search
  const sim = new Chess(startFen);
  sim.move('e4');
  const sourceEval = {
    fen: startFen,
    depth: 8,
    nodes: 1200,
    nps: 12000,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    scoreCp: 28,
    mateIn: null,
    lines: [
      {
        multipv: 1,
        depth: 8,
        nodes: 1200,
        nps: 12000,
        scoreCp: 28,
        mateIn: null,
        pvUci: ['e2e4', 'e7e5', 'g1f3'],
        pvSan: ['e4', 'e5', 'Nf3'],
      },
    ],
    engineName: 'Stockfish 19',
    timestamp: Date.now(),
  };
  const derived = derivePostMoveEval({
    fenAfter: sim.fen(),
    playedUci: 'e2e4',
    sourceEval,
    sim,
    moverColor: 'w',
  });
  assert.equal(derived.cacheableForNextTurn, true);
  assert.equal(derived.evalForUi.fen, sim.fen());
  assert.equal(derived.evalForUi.bestMoveUci, 'e7e5');
  assert.equal(derived.evalForUi.bestMoveSan, 'e5');
  assert.equal(derived.evalForUi.scoreCp, 28);
  assert.deepEqual(derived.evalForUi.lines[0].pvUci, ['e7e5', 'g1f3']);
});

test('hashRouter: parses and formats deep links, ply offsets, and puzzle trainer filters cleanly', async () => {
  const { formatHashRoute, parseHashRoute } = await import('./hashRouter');

  assert.deepEqual(parseHashRoute(''), { section: 'dashboard' });
  assert.deepEqual(parseHashRoute('#/'), { section: 'dashboard' });
  assert.deepEqual(parseHashRoute('#/unknown_section'), { section: 'dashboard' });

  const analyzeRoute = parseHashRoute('#/analyze/game_42?ply=14');
  assert.deepEqual(analyzeRoute, { section: 'analyze', gameId: 'game_42', ply: 14 });
  assert.equal(formatHashRoute(analyzeRoute), '#/analyze/game_42?ply=14');

  const trainerRoute = parseHashRoute('#/puzzles?tab=trainer&mode=streak&theme=hangingPiece&task=task_puzzles');
  assert.deepEqual(trainerRoute, {
    section: 'puzzles',
    puzzlesTab: 'trainer',
    puzzleMode: 'streak',
    puzzleTheme: 'hangingPiece',
    drillTaskId: 'task_puzzles',
  });
  assert.equal(
    formatHashRoute(trainerRoute),
    '#/puzzles?tab=trainer&mode=streak&theme=hangingPiece&task=task_puzzles'
  );

  // Implicit trainer inference when theme/task query params are passed
  const implicitTrainer = parseHashRoute('#/puzzles?theme=fork');
  assert.equal(implicitTrainer.section, 'puzzles');
  assert.equal(implicitTrainer.puzzlesTab, 'trainer');
  assert.equal(implicitTrainer.puzzleTheme, 'fork');
});

test('trainingSessions: maps AI Coach tasks to puzzle themes and auto-completes checklist on target', async () => {
  const {
    advancePuzzleDrillSession,
    createPuzzleDrillSession,
    resolveTaskPuzzleTheme,
  } = await import('./trainingSessions');
  const { buildEngineFallbackTrainingPlan } = await import('./coachFallback');
  const { computePlayerStatistics } = await import('./stats');

  const hangingTask = {
    id: 'task_hanging',
    title: 'Drill 5 hanging-piece puzzles',
    category: 'Tactics' as const,
    description: 'Practice spotting undefended pieces.',
    targetCount: 2,
    completed: false,
  };
  assert.equal(resolveTaskPuzzleTheme(hangingTask), 'hangingPiece');

  const fallbackPlan = buildEngineFallbackTrainingPlan(computePlayerStatistics([]));
  assert.ok(fallbackPlan.tasks.length >= 3);
  assert.ok(fallbackPlan.tasks.some((t) => Boolean(t.puzzleTheme)));

  const plan = {
    ...fallbackPlan,
    tasks: [hangingTask, ...fallbackPlan.tasks.slice(1)],
  };

  let session = createPuzzleDrillSession(hangingTask);
  assert.equal(session.theme, 'hangingPiece');
  assert.equal(session.solvedCount, 0);

  // Solve #1 -> progress increments, not yet completed
  const step1 = advancePuzzleDrillSession({ session, plan });
  session = step1.nextSession;
  assert.equal(session.solvedCount, 1);
  assert.equal(step1.justCompleted, false);
  assert.equal(step1.nextPlan?.tasks[0].completed, false);
  assert.equal(step1.nextPlan?.tasks[0].progressCount, 1);

  // Solve #2 -> hits targetCount=2 and auto-completes checklist item
  const step2 = advancePuzzleDrillSession({ session, plan: step1.nextPlan });
  assert.equal(step2.nextSession.solvedCount, 2);
  assert.equal(step2.justCompleted, true);
  assert.equal(step2.nextPlan?.tasks[0].completed, true);
  assert.equal(step2.nextPlan?.tasks[0].progressCount, 2);
});





