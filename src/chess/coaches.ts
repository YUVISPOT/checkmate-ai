import { Chess } from 'chess.js';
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
    multiPV: 4,
    pvWeights: [0.35, 0.28, 0.22, 0.15],
    maxSlipCp: 320,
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
    searchDepth: 8,
    multiPV: 4,
    pvWeights: [0.48, 0.27, 0.16, 0.09],
    maxSlipCp: 190,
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
    searchDepth: 10,
    multiPV: 3,
    pvWeights: [0.66, 0.24, 0.1],
    maxSlipCp: 110,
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
    searchDepth: 12,
    multiPV: 2,
    pvWeights: [0.84, 0.16],
    maxSlipCp: 55,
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
    pvWeights: [1],
    maxSlipCp: 0,
  },
];

export function getCoachPersona(id: CoachPersona['id']): CoachPersona {
  return COACH_PERSONAS.find((c) => c.id === id) || COACH_PERSONAS[1];
}

function scoreLineForSide(line: EngineLine, sideToMove: PieceColor): number {
  const sign = sideToMove === 'w' ? 1 : -1;
  if (line.mateIn !== null) {
    const m = line.mateIn * sign;
    return m > 0 ? 10000 - Math.abs(m) * 10 : -10000 + Math.abs(m) * 10;
  }
  return (line.scoreCp ?? 0) * sign;
}

/**
 * Selects a calibrated legal move for a Coach Persona using Stockfish MultiPV lines.
 * Always verifies legality against chess.js.
 */
export function selectCoachMove(
  fen: string,
  lines: EngineLine[],
  coach: CoachPersona,
  rand: () => number = Math.random
): { uci: string; san: string; from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' } | null {
  const chess = new Chess(fen);
  const legalMoves = chess.moves({ verbose: true });
  if (legalMoves.length === 0) return null;

  const sideToMove = chess.turn();
  const legalByUci = new Map(
    legalMoves.map((m) => [`${m.from}${m.to}${m.promotion || ''}`, m])
  );

  // Filter MultiPV lines to valid legal first moves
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
      };
    })
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  if (validCandidates.length === 0) {
    const fallback = legalMoves[Math.floor(rand() * legalMoves.length) % legalMoves.length];
    return {
      uci: `${fallback.from}${fallback.to}${fallback.promotion || ''}`,
      san: fallback.san,
      from: fallback.from,
      to: fallback.to,
      promotion: fallback.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    };
  }

  const bestScore = validCandidates[0].moverScore;
  const eligible = validCandidates.filter((c, idx) => {
    if (idx === 0) return true;
    // Never walk into forced mate unless already mated
    if (bestScore > -9000 && c.moverScore <= -9000) return false;
    return bestScore - c.moverScore <= coach.maxSlipCp;
  });

  // For beginner Maya (750), occasionally mix in a legal non-blunder-mate capture/developing move if only 1 line returned
  const weights = coach.pvWeights.slice(0, eligible.length);
  const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;
  let roll = rand() * weightSum;
  let chosen = eligible[0];

  for (let i = 0; i < eligible.length; i++) {
    roll -= weights[i] ?? 0;
    if (roll <= 0) {
      chosen = eligible[i];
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
    bestMoveUci: evalBefore.bestMoveUci,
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
    bestMoveSan: evalBefore.bestMoveSan,
    playedUci,
    bestMoveUci: evalBefore.bestMoveUci,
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

  const bestSan = evalBefore.bestMoveSan || playedSan;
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
