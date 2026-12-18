import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { classifyMove, DEFAULT_THRESHOLDS } from './classification';
import { detectOpening } from './openings';
import { detectTacticalMotifs } from './tactics';
import type {
  CoachPersona,
  EngineEvaluation,
  EngineLine,
  GameRecord,
  MoveClassification,
  PieceColor,
} from './types';

export const COACH_PERSONAS: CoachPersona[] = [
  {
    id: 'maya',
    name: 'Coach Maya',
    title: 'Fundamentals Mentor',
    elo: 750,
    levelLabel: 'Beginner',
    coachLevel: 'beginner',
    specialty: 'Hanging pieces, center control & safe development',
    tagline: 'Patient guidance that catches undefended pieces early and celebrates clean fundamentals.',
    accentHex: '#10b981',
    searchDepth: 6,
    multiPV: 5,
    skillLevel: 0,
    pvWeights: [0.22, 0.24, 0.22, 0.18, 0.14],
    maxSlipCp: 360,
    missTwoMoveTacticRate: 0.65,
    humanErrorRate: 0.25,
  },
  {
    id: 'mateo',
    name: 'Coach Mateo',
    title: 'Tactical Trainer',
    elo: 1150,
    levelLabel: 'Intermediate',
    coachLevel: 'beginner',
    specialty: 'Forks, pins, skewers & king safety',
    tagline: 'Creates tactical positions that sharpen your pattern recognition without overwhelming theory.',
    accentHex: '#38bdf8',
    searchDepth: 7,
    multiPV: 4,
    skillLevel: 3,
    pvWeights: [0.42, 0.28, 0.18, 0.12],
    maxSlipCp: 210,
    missTwoMoveTacticRate: 0.28,
    humanErrorRate: 0.08,
  },
  {
    id: 'elena',
    name: 'Coach Elena',
    title: 'Club Strategist',
    elo: 1500,
    levelLabel: 'Club',
    coachLevel: 'intermediate',
    specialty: 'Opening principles, tempo & piece coordination',
    tagline: 'Plays principled classical openings and shows you how small inaccuracies compound.',
    accentHex: '#a78bfa',
    searchDepth: 9,
    multiPV: 3,
    skillLevel: 9,
    uciElo: 1500,
    pvWeights: [0.65, 0.25, 0.1],
    maxSlipCp: 100,
    missTwoMoveTacticRate: 0.08,
    humanErrorRate: 0,
  },
  {
    id: 'viktor',
    name: 'Coach Viktor',
    title: 'National Master',
    elo: 1900,
    levelLabel: 'Advanced',
    coachLevel: 'advanced',
    specialty: 'Pawn structure, prophylaxis & endgame conversion',
    tagline: 'Disciplined positional pressure that challenges your calculation and endgame technique.',
    accentHex: '#f59e0b',
    searchDepth: 11,
    multiPV: 2,
    skillLevel: 15,
    uciElo: 1900,
    pvWeights: [0.84, 0.16],
    maxSlipCp: 55,
    missTwoMoveTacticRate: 0,
    humanErrorRate: 0,
  },
  {
    id: 'aria',
    name: 'GM Aria',
    title: 'Grandmaster',
    elo: 2350,
    levelLabel: 'Master',
    coachLevel: 'advanced',
    specialty: 'Deep calculation, critical moments & precision defense',
    tagline: 'Plays full-force engine continuations to test your sharpest preparation and conversion.',
    accentHex: '#f43f5e',
    searchDepth: 14,
    multiPV: 1,
    skillLevel: 20,
    pvWeights: [1],
    maxSlipCp: 0,
    missTwoMoveTacticRate: 0,
    humanErrorRate: 0,
  },
];

export function getCoachPersona(id: CoachPersona['id']): CoachPersona {
  return COACH_PERSONAS.find((c) => c.id === id) || COACH_PERSONAS[1];
}

export function getCoachStrengthOptions(coach: CoachPersona): {
  skillLevel: number;
  uciElo?: number;
  limitStrength: boolean;
} {
  return {
    skillLevel: coach.skillLevel,
    uciElo: coach.uciElo,
    limitStrength: Boolean(coach.uciElo),
  };
}

export function createOpeningBaselineEval(
  startFen: string = new Chess().fen()
): EngineEvaluation {
  return {
    fen: startFen,
    depth: 8,
    nodes: 0,
    nps: 0,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    scoreCp: 25,
    mateIn: null,
    lines: [
      {
        multipv: 1,
        depth: 8,
        nodes: 0,
        nps: 0,
        scoreCp: 25,
        mateIn: null,
        pvUci: ['e2e4', 'e7e5'],
        pvSan: ['e4', 'e5'],
      },
      {
        multipv: 2,
        depth: 8,
        nodes: 0,
        nps: 0,
        scoreCp: 20,
        mateIn: null,
        pvUci: ['d2d4', 'd7d5'],
        pvSan: ['d4', 'd5'],
      },
    ],
    engineName: 'Stockfish 19 Baseline',
    timestamp: Date.now(),
  };
}

export function derivePostMoveEval(params: {
  fenAfter: string;
  playedUci: string;
  sourceEval: EngineEvaluation;
  sim: Chess;
  moverColor: PieceColor;
}): { evalForUi: EngineEvaluation; cacheableForNextTurn: boolean } {
  const { fenAfter, playedUci, sourceEval, sim, moverColor } = params;

  if (sim.isCheckmate()) {
    return {
      evalForUi: {
        fen: fenAfter,
        depth: sourceEval.depth,
        nodes: sourceEval.nodes,
        nps: sourceEval.nps,
        bestMoveUci: '',
        bestMoveSan: '',
        scoreCp: moverColor === 'w' ? 10000 : -10000,
        mateIn: null,
        lines: [],
        engineName: sourceEval.engineName,
        timestamp: Date.now(),
      },
      cacheableForNextTurn: true,
    };
  }

  if (sim.isGameOver()) {
    return {
      evalForUi: {
        fen: fenAfter,
        depth: sourceEval.depth,
        nodes: sourceEval.nodes,
        nps: sourceEval.nps,
        bestMoveUci: '',
        bestMoveSan: '',
        scoreCp: 0,
        mateIn: null,
        lines: [],
        engineName: sourceEval.engineName,
        timestamp: Date.now(),
      },
      cacheableForNextTurn: true,
    };
  }

  const matchedLine = sourceEval.lines.find((line) => line.pvUci[0] === playedUci);
  if (!matchedLine) {
    return {
      evalForUi: {
        fen: fenAfter,
        depth: sourceEval.depth,
        nodes: sourceEval.nodes,
        nps: sourceEval.nps,
        bestMoveUci: '',
        bestMoveSan: '',
        scoreCp: sourceEval.scoreCp,
        mateIn: sourceEval.mateIn,
        lines: [],
        engineName: sourceEval.engineName,
        timestamp: Date.now(),
      },
      cacheableForNextTurn: false,
    };
  }

  const nextScoreCp = matchedLine.scoreCp ?? sourceEval.scoreCp;
  const nextMateIn =
    matchedLine.mateIn !== null
      ? matchedLine.mateIn > 0
        ? Math.max(1, matchedLine.mateIn - 1)
        : Math.min(-1, matchedLine.mateIn + 1)
      : null;
  const remUci = matchedLine.pvUci.slice(1);
  const remSan = matchedLine.pvSan.slice(1);
  const hasContinuation = remUci.length > 0;
  const derivedDepth = Math.max(1, matchedLine.depth - 1);

  return {
    evalForUi: {
      fen: fenAfter,
      depth: derivedDepth,
      nodes: matchedLine.nodes,
      nps: matchedLine.nps,
      bestMoveUci: remUci[0] || '',
      bestMoveSan: remSan[0] || '',
      scoreCp: nextScoreCp,
      mateIn: nextMateIn,
      lines: hasContinuation
        ? [
            {
              multipv: 1,
              depth: derivedDepth,
              nodes: matchedLine.nodes,
              nps: matchedLine.nps,
              scoreCp: nextScoreCp,
              mateIn: nextMateIn,
              pvUci: remUci,
              pvSan: remSan,
            },
          ]
        : [],
      engineName: sourceEval.engineName,
      timestamp: Date.now(),
    },
    cacheableForNextTurn: hasContinuation,
  };
}

function scoreLineForSide(line: EngineLine, sideToMove: PieceColor): number {
  const sign = sideToMove === 'w' ? 1 : -1;
  if (line.mateIn !== null) {
    const m = line.mateIn * sign;
    return m > 0 ? 10000 - Math.abs(m) * 10 : -10000 + Math.abs(m) * 10;
  }
  return (line.scoreCp ?? 0) * sign;
}

const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 99,
};

/**
 * Exhaustively verifies whether playing `move` leaves the opponent with an immediate
 * checkmate-in-1 response. Prevents beginner/error personas from ever playing 1-move self-mates
 * when any safe legal move exists.
 */
export function allowsOpponentMateInOne(
  fen: string,
  move: { from: string; to: string; promotion?: string }
): boolean {
  try {
    const sim = new Chess(fen);
    const played = sim.move({
      from: move.from as Square,
      to: move.to as Square,
      promotion: (move.promotion as PieceSymbol | undefined) || undefined,
    });
    if (!played) return true;
    if (sim.isCheckmate()) return false;
    const replies = sim.moves({ verbose: true });
    for (const r of replies) {
      sim.move(r);
      const isMate = sim.isCheckmate();
      sim.undo();
      if (isMate) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function deliversImmediateCheckmate(
  fen: string,
  move: { from: string; to: string; promotion?: string }
): boolean {
  try {
    const sim = new Chess(fen);
    const played = sim.move({
      from: move.from as Square,
      to: move.to as Square,
      promotion: (move.promotion as PieceSymbol | undefined) || undefined,
    });
    return Boolean(played && sim.isCheckmate());
  } catch {
    return false;
  }
}

/**
 * Heuristic check to avoid nonsensical free Queen/Rook drops during human-error selection
 * (allows minor tactical inaccuracies, avoids completely absurd 1-ply self-captures).
 */
function dropsHeavyPieceForNothing(
  fen: string,
  move: { from: string; to: string; promotion?: string; piece: PieceSymbol; captured?: PieceSymbol }
): boolean {
  if (PIECE_VALUE[move.piece] < 5) return false; // only guard R/Q
  try {
    const sim = new Chess(fen);
    const res = sim.move({
      from: move.from as Square,
      to: move.to as Square,
      promotion: (move.promotion as PieceSymbol | undefined) || undefined,
    });
    if (!res) return true;
    const oppMoves = sim.moves({ verbose: true });
    const recapturedValue = Math.max(
      0,
      ...oppMoves
        .filter((m) => m.to === res.to && Boolean(m.captured))
        .map((m) => PIECE_VALUE[m.piece])
    );
    if (recapturedValue === 0) return false;
    const lost = PIECE_VALUE[move.piece] - (move.captured ? PIECE_VALUE[move.captured] : 0);
    return lost >= 4;
  } catch {
    return false;
  }
}

/**
 * Selects a calibrated legal move for a Coach Persona using Stockfish MultiPV lines,
 * Skill Level / UCI_Elo move preferences, and controlled human-style errors:
 * - Beginner/Intermediate coaches can miss >=2-move tactics (`missTwoMoveTacticRate`)
 * - Frequently pick lower-ranked MultiPV lines weighted by `pvWeights`
 * - Can play mild human-style inaccuracies (`humanErrorRate`) in uniform positions
 * - Strictly avoids 1-move self-mates whenever any safe legal move exists.
 */
export function selectCoachMove(
  fen: string,
  lines: EngineLine[],
  coach: CoachPersona,
  rand: () => number = Math.random,
  preferredEngineMoveUci?: string
): { uci: string; san: string; from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' } | null {
  const chess = new Chess(fen);
  const legalMoves = chess.moves({ verbose: true });
  if (legalMoves.length === 0) return null;

  const sideToMove = chess.turn();
  const legalByUci = new Map(
    legalMoves.map((m) => [`${m.from}${m.to}${m.promotion || ''}`, m])
  );

  // Build candidate list from Stockfish MultiPV lines
  const validCandidates = lines
    .map((line) => {
      const uci = line.pvUci[0];
      const moveObj = uci ? legalByUci.get(uci) : undefined;
      if (!moveObj) return null;
      return {
        line,
        moveObj,
        uci,
        moverScore: scoreLineForSide(line, sideToMove),
        allowsMate1: allowsOpponentMateInOne(fen, moveObj),
        deliversMate1: deliversImmediateCheckmate(fen, moveObj),
      };
    })
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  if (validCandidates.length === 0) {
    const safeLegal = legalMoves.filter((m) => !allowsOpponentMateInOne(fen, m));
    const pool = safeLegal.length > 0 ? safeLegal : legalMoves;
    const preferred = preferredEngineMoveUci
      ? pool.find((m) => `${m.from}${m.to}${m.promotion || ''}` === preferredEngineMoveUci)
      : undefined;
    const fallback = preferred || pool[Math.floor(rand() * pool.length) % pool.length];
    return {
      uci: `${fallback.from}${fallback.to}${fallback.promotion || ''}`,
      san: fallback.san,
      from: fallback.from,
      to: fallback.to,
      promotion: fallback.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    };
  }

  // Never walk into a 1-move self-mate unless no safe candidate exists
  const safeCandidates = validCandidates.filter((c) => !c.allowsMate1);
  const nonMatePool = safeCandidates.length > 0 ? safeCandidates : validCandidates;

  const bestScore = nonMatePool[0].moverScore;
  const eligible = nonMatePool.filter((c, idx) => {
    if (idx === 0) return true;
    // Also reject forced deeper mates unless the best line is already losing mate
    if (bestScore > -9000 && c.moverScore <= -9000) return false;
    return bestScore - c.moverScore <= coach.maxSlipCp;
  });

  // Grandmaster Aria: purely plays the strongest safe line
  if (coach.maxSlipCp === 0 || eligible.length === 1) {
    const top = eligible[0];
    return {
      uci: top.uci,
      san: top.moveObj.san,
      from: top.moveObj.from,
      to: top.moveObj.to,
      promotion: top.moveObj.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    };
  }

  // Missing 2-move tactics: if #1 line is a sharp tactical combination (>= 140cp ahead of #2 or Mate-in-2+)
  // and NOT an immediate Mate-in-1, beginner/intermediate coaches may overlook it and pick from lines #2..k
  let candidatePool = eligible;
  const topCand = eligible[0];
  const secondCand = eligible[1];
  const isTwoMoveTactic =
    !topCand.deliversMate1 &&
    secondCand &&
    (topCand.moverScore >= 9000 ||
      (topCand.moverScore - secondCand.moverScore >= 140 && topCand.line.pvUci.length >= 3));

  if (
    isTwoMoveTactic &&
    (coach.missTwoMoveTacticRate ?? 0) > 0 &&
    rand() < (coach.missTwoMoveTacticRate ?? 0)
  ) {
    candidatePool = eligible.slice(1);
  }

  // Controlled human-style inaccuracy roll for lower Elo coaches (~750-1150)
  if ((coach.humanErrorRate ?? 0) > 0 && !topCand.deliversMate1 && rand() < (coach.humanErrorRate ?? 0)) {
    // Prefer a distinctly lower-ranked MultiPV line if one exists (>= 60cp worse)
    const lowerMultiPv = candidatePool.filter(
      (c, idx) => idx > 0 && bestScore - c.moverScore >= 60
    );
    if (lowerMultiPv.length > 0) {
      const pick = lowerMultiPv[Math.floor(rand() * lowerMultiPv.length) % lowerMultiPv.length];
      return {
        uci: pick.uci,
        san: pick.moveObj.san,
        from: pick.moveObj.from,
        to: pick.moveObj.to,
        promotion: pick.moveObj.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      };
    }

    // If all returned MultiPV lines are uniform, sample a plausible human-style move
    // (developing/pawn/quiet piece move) that avoids 1-move self-mate & free Q/R giveaways
    const topUcis = new Set(eligible.slice(0, 2).map((c) => c.uci));
    const humanSlips = legalMoves.filter((m) => {
      const u = `${m.from}${m.to}${m.promotion || ''}`;
      if (topUcis.has(u)) return false;
      if (allowsOpponentMateInOne(fen, m)) return false;
      if (dropsHeavyPieceForNothing(fen, m)) return false;
      return true;
    });
    if (humanSlips.length > 0) {
      const pick = humanSlips[Math.floor(rand() * humanSlips.length) % humanSlips.length];
      return {
        uci: `${pick.from}${pick.to}${pick.promotion || ''}`,
        san: pick.san,
        from: pick.from,
        to: pick.to,
        promotion: pick.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      };
    }
  }

  // If engine UCI_LimitStrength / Skill Level returned a distinct safe candidate move within maxSlipCp,
  // honor it ~45% of the time for natural Skill Level / UCI_Elo blending, else use weighted MultiPV
  if (
    preferredEngineMoveUci &&
    preferredEngineMoveUci !== candidatePool[0].uci &&
    coach.uciElo &&
    rand() < 0.5
  ) {
    const matched = candidatePool.find((c) => c.uci === preferredEngineMoveUci);
    if (matched) {
      return {
        uci: matched.uci,
        san: matched.moveObj.san,
        from: matched.moveObj.from,
        to: matched.moveObj.to,
        promotion: matched.moveObj.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      };
    }
  }

  // Weighted MultiPV choice across candidatePool
  const weights = coach.pvWeights.slice(0, candidatePool.length);
  const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;
  let roll = rand() * weightSum;
  let chosen = candidatePool[0];

  for (let i = 0; i < candidatePool.length; i++) {
    roll -= weights[i] ?? 0;
    if (roll <= 0) {
      chosen = candidatePool[i];
      break;
    }
  }

  return {
    uci: chosen.uci,
    san: chosen.moveObj.san,
    from: chosen.moveObj.from,
    to: chosen.moveObj.to,
    promotion: chosen.moveObj.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
  };
}

export interface LiveCoachFeedback {
  ply: number;
  playedSan: string;
  bestMoveSan: string;
  classification: MoveClassification;
  cpLoss: number;
  isMistakeOrWorse: boolean;
  headline: string;
  message: string;
  hintTip: string;
}

export function evaluateLiveMoveNudge(params: {
  coach: CoachPersona;
  ply: number;
  playerColor: PieceColor;
  playedSan: string;
  playedUci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineEvaluation;
  evalAfter: EngineEvaluation;
}): LiveCoachFeedback {
  const {
    coach,
    ply,
    playerColor,
    playedSan,
    playedUci,
    fenBefore,
    fenAfter,
    evalBefore,
    evalAfter,
  } = params;
  const moverSign = playerColor === 'w' ? 1 : -1;
  const cpBeforeMover = evalBefore.scoreCp * moverSign;
  const cpAfterMover = evalAfter.scoreCp * moverSign;
  const mateBeforeMover = evalBefore.mateIn !== null ? evalBefore.mateIn * moverSign : null;
  const mateAfterMover = evalAfter.mateIn !== null ? evalAfter.mateIn * moverSign : null;

  // Always compare against PV #1 (true best move even if Skill Level/UCI_LimitStrength adjusted bestMoveUci)
  const trueBestUci = evalBefore.lines[0]?.pvUci[0] || evalBefore.bestMoveUci;
  const trueBestSan = evalBefore.lines[0]?.pvSan[0] || evalBefore.bestMoveSan || playedSan;

  const secondLine = evalBefore.lines[1];
  const secondBestCpMover = secondLine
    ? (secondLine.mateIn !== null
        ? secondLine.mateIn * moverSign > 0
          ? 10000
          : -10000
        : (secondLine.scoreCp ?? 0) * moverSign)
    : null;

  const classified = classifyMove({
    isBook: ply <= 4 && Math.abs(cpBeforeMover - cpAfterMover) <= 35,
    playedUci,
    bestMoveUci: trueBestUci,
    cpBeforeMover,
    cpAfterMover,
    mateInBeforeMover: mateBeforeMover,
    mateInAfterMover: mateAfterMover,
    secondBestCpMover,
    materialSacrificed: false,
    thresholds: DEFAULT_THRESHOLDS,
  });

  const motifs = detectTacticalMotifs({
    fenBefore,
    fenAfter,
    moverColor: playerColor,
    playedSan,
    bestMoveSan: trueBestSan,
    playedUci,
    bestMoveUci: trueBestUci,
    scoreCpBeforeMover: cpBeforeMover,
    scoreCpAfterMover: cpAfterMover,
    mateInBefore: evalBefore.mateIn,
    mateInAfter: evalAfter.mateIn,
  });

  const isMistakeOrWorse =
    classified.classification === 'Inaccuracy' ||
    classified.classification === 'Mistake' ||
    classified.classification === 'Blunder' ||
    classified.classification === 'Missed Win';

  const bestSan = trueBestSan;
  const bestLine = evalBefore.lines[0]?.pvSan.slice(0, 4).join(' ') || bestSan;
  const motifDesc = motifs[0]?.description;

  let headline = `${playedSan} — ${classified.classification}`;
  let message = '';
  let hintTip = `Look closely at ${bestSan}.`;

  if (classified.classification === 'Blunder' || classified.classification === 'Missed Win') {
    headline = `${coach.name}: Careful after ${playedSan}!`;
    message =
      motifDesc ||
      `${playedSan} drops ${(classified.cpLoss / 100).toFixed(1)} pawns. Try looking for checks, captures, and undefended pieces — ${bestSan} was much stronger here.`;
    hintTip = `Try taking back and inspecting ${bestSan} (${bestLine}).`;
  } else if (classified.classification === 'Mistake') {
    headline = `${coach.name}: ${playedSan} gives away an edge`;
    message =
      motifDesc ||
      `${playedSan} slips by ${(classified.cpLoss / 100).toFixed(1)} pawns. ${bestSan} kept better piece coordination and safety.`;
    hintTip = `Stronger alternative: ${bestSan} (${bestLine}).`;
  } else if (classified.classification === 'Inaccuracy') {
    headline = `${coach.name}: Small inaccuracy (${playedSan})`;
    message =
      motifDesc ||
      `${playedSan} is playable, though ${bestSan} kept more initiative (-${classified.cpLoss}cp).`;
    hintTip = `Consider ${bestSan} next time in similar structures.`;
  } else if (classified.classification === 'Best' || classified.classification === 'Great') {
    headline = `${coach.name}: Sharp move (${playedSan})!`;
    message = `You found the engine's top idea ${playedSan}, keeping your position strong.`;
    hintTip = 'Keep scanning for opponent threats before locking in your next move.';
  } else {
    headline = `${coach.name}: Solid move (${playedSan})`;
    message = `${playedSan} maintains a healthy position.`;
    hintTip = 'Stay focused on piece activity and king safety.';
  }

  return {
    ply,
    playedSan,
    bestMoveSan: bestSan,
    classification: classified.classification,
    cpLoss: classified.cpLoss,
    isMistakeOrWorse,
    headline,
    message,
    hintTip,
  };
}

export interface PlayedCoachMove {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  isCapture: boolean;
  isCheck: boolean;
  isCheckmate: boolean;
}

export function buildGameRecordFromCoachSession(params: {
  id?: string;
  coach: CoachPersona;
  playerColor: PieceColor;
  moves: PlayedCoachMove[];
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination: string;
}): GameRecord {
  const { coach, playerColor, moves, result, termination } = params;
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
  const whiteName = playerColor === 'w' ? 'You' : `${coach.name} (${coach.elo})`;
  const blackName = playerColor === 'b' ? 'You' : `${coach.name} (${coach.elo})`;
  const opening = detectOpening(moves.map((m) => m.san));

  const pgnMoves: string[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    const w = moves[i];
    const b = moves[i + 1];
    pgnMoves.push(b ? `${w.moveNumber}. ${w.san} ${b.san}` : `${w.moveNumber}. ${w.san}`);
  }

  const pgn = [
    `[Event "Coach Match vs ${coach.name}"]`,
    `[Site "Checkmate AI Coach Arena"]`,
    `[Date "${dateStr}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${result}"]`,
    `[Termination "${termination}"]`,
    opening ? `[ECO "${opening.eco}"]` : '',
    opening ? `[Opening "${opening.name}"]` : '',
    '',
    `${pgnMoves.join(' ')} ${result}`.trim(),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    id: params.id || `coach_${coach.id}_${Date.now()}`,
    source: 'coach',
    importedAt: Date.now(),
    pgn,
    headers: {
      event: `Coach Match vs ${coach.name}`,
      site: 'Checkmate AI Coach Arena',
      date: dateStr,
      white: whiteName,
      black: blackName,
      whiteElo: playerColor === 'w' ? undefined : coach.elo,
      blackElo: playerColor === 'b' ? undefined : coach.elo,
      result,
      termination,
      eco: opening?.eco,
      opening: opening?.name,
    },
    playerPerspective: playerColor,
    moves,
  };
}
