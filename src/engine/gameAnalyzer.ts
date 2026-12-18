import { Chess } from 'chess.js';
import { classifyMove, evalToWinPercent } from '../chess/classification';
import { detectOpening } from '../chess/openings';
import { extractPuzzlesFromGame } from '../chess/puzzles';
import {
  calculateMaterialBalance,
  detectMaterialSacrifice,
  detectTacticalMotifs,
  determineGamePhase,
} from '../chess/tactics';
import type {
  AnalysisSettings,
  AnalyzedMove,
  ChessPuzzle,
  EngineEvaluation,
  EngineLine,
  GameRecord,
  MoveClassification,
  OpeningInfo,
} from '../chess/types';
import { getEffectiveDepth, stockfishService, type BatchPositionItem } from './stockfishService';
import { normalizeWdlForColor } from './uciParser';

export interface GameAnalysisProgress {
  completedPositions: number;
  totalPositions: number;
  currentPly: number;
  currentDepth: number;
  nodes: number;
  engineName: string;
  liveScoreCp?: number;
  liveMateIn?: number | null;
  liveLines?: EngineLine[];
  completedEvals?: EngineEvaluation[];
  latestAnalyzedMove?: AnalyzedMove;
  analyzedMovesSoFar?: AnalyzedMove[];
  liveCounts?: {
    white: Record<MoveClassification, number>;
    black: Record<MoveClassification, number>;
  };
  liveWhiteAccuracy?: number;
  liveBlackAccuracy?: number;
}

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

function getAdaptiveMovetimeMs(depth: number, adaptive: boolean): number | undefined {
  if (!adaptive) return undefined;
  if (depth <= 10) return 150;
  if (depth <= 12) return 260;
  if (depth <= 14) return 420;
  if (depth <= 16) return 620;
  if (depth <= 18) return 900;
  return 1250;
}

export function isBookMovePly(
  ply: number,
  opening: Pick<OpeningInfo, 'bookPly' | 'bookPlies'>,
  hasCustomStart = false
): boolean {
  if (hasCustomStart) return false;
  if (opening.bookPlies && opening.bookPlies.length > 0) {
    return opening.bookPlies.includes(ply);
  }
  return opening.bookPly > 0 && ply <= opening.bookPly;
}

export function isStrictlyBookPositionIndex(
  fenIndex: number,
  opening: Pick<OpeningInfo, 'bookPly' | 'bookPlies'>,
  hasCustomStart = false
): boolean {
  if (hasCustomStart) return false;
  if (opening.bookPlies && opening.bookPlies.length > 0) {
    const bookSet = new Set(opening.bookPlies);
    if (fenIndex === 0) return bookSet.has(1);
    return bookSet.has(fenIndex) && bookSet.has(fenIndex + 1);
  }
  return opening.bookPly > 0 && fenIndex < opening.bookPly;
}

export async function analyzeFullGame(params: {
  game: GameRecord;
  settings: AnalysisSettings;
  depthOverride?: number;
  signal?: AbortSignal;
  onProgress?: (progress: GameAnalysisProgress) => void;
}): Promise<{ analyzedGame: GameRecord; extractedPuzzles: ChessPuzzle[] }> {
  const { game, settings, depthOverride, signal, onProgress } = params;
  const requestedDepth = depthOverride ?? settings.defaultDepth;
  const adaptive = settings.adaptiveDepth ?? true;
  const depth = getEffectiveDepth(requestedDepth, adaptive);
  const multiPV = Math.max(1, Math.min(4, Math.round(settings.multiPV || 1)));
  const movetimeMs = getAdaptiveMovetimeMs(depth, adaptive);

  stockfishService.configure({
    threads: settings.threads,
    hashMb: settings.hashSizeMb ?? 32,
  });

  const sanList = game.moves.map((m) => m.san);
  const hasCustomStart = Boolean(game.headers.startFen);
  const opening = hasCustomStart
    ? {
        eco: game.headers.eco || '---',
        name: game.headers.opening || 'Custom Starting Position',
        bookPly: 0,
        bookPlies: [],
        departurePly: 1,
        firstInaccuracyPly: null,
        alternatives: [],
      }
    : detectOpening(sanList, game.headers.eco, game.headers.opening);

  // Evaluate unique positions in parallel across the Stockfish worker pool
  const initialFen = game.headers.startFen || game.moves[0]?.fenBefore || new Chess().fen();
  const fens: string[] = [initialFen, ...game.moves.map((m) => m.fenAfter)];
  const totalPositions = fens.length;
  const evals: Array<EngineEvaluation | undefined> = new Array(totalPositions);

  const batchItems: BatchPositionItem[] = fens.map((fen, i) => {
    const strictlyInBook = isStrictlyBookPositionIndex(i, opening, hasCustomStart);
    return {
      fen,
      depth: strictlyInBook ? Math.min(depth, 10) : depth,
      multiPV: strictlyInBook ? 1 : multiPV,
      movetimeMs: strictlyInBook ? 120 : movetimeMs,
      skipTerminalCheck: i < totalPositions - 1,
      useCache: true,
    };
  });

  const analyzedMoves: AnalyzedMove[] = [];
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();
  let whiteAccSum = 0;
  let blackAccSum = 0;
  let whiteMoveCount = 0;
  let blackMoveCount = 0;
  let whiteCpLossSum = 0;
  let blackCpLossSum = 0;
  let firstInaccuracyPly: number | null = null;

  const processMoveAt = (moveIdx: number) => {
    if (analyzedMoves[moveIdx]) return analyzedMoves[moveIdx];
    const evalBefore = evals[moveIdx];
    const evalAfter = evals[moveIdx + 1];
    if (!evalBefore || !evalAfter) return undefined;

    const rawMove = game.moves[moveIdx];
    const moverSign = rawMove.color === 'w' ? 1 : -1;

    const cpBeforeMover = evalBefore.scoreCp * moverSign;
    const cpAfterMover = evalAfter.scoreCp * moverSign;
    const mateInBeforeMover = evalBefore.mateIn !== null ? evalBefore.mateIn * moverSign : null;
    const mateInAfterMover = evalAfter.mateIn !== null ? evalAfter.mateIn * moverSign : null;

    const wdlBeforeMover = normalizeWdlForColor(evalBefore.wdl, rawMove.color);
    const wdlAfterMover = normalizeWdlForColor(evalAfter.wdl, rawMove.color);

    const secondLine = evalBefore.lines[1];
    const secondBestCpMover = secondLine
      ? secondLine.mateIn !== null
        ? secondLine.mateIn * moverSign > 0
          ? 10000
          : -10000
        : (secondLine.scoreCp ?? 0) * moverSign
      : null;
    const secondBestWdlMover = normalizeWdlForColor(secondLine?.wdl, rawMove.color);

    const materialBefore = calculateMaterialBalance(rawMove.fenBefore);
    const materialAfter = calculateMaterialBalance(rawMove.fenAfter);

    const isBook = isBookMovePly(rawMove.ply, opening, hasCustomStart);

    const provisionalWinBefore = evalToWinPercent(cpBeforeMover, mateInBeforeMover, wdlBeforeMover);
    const provisionalWinAfter = rawMove.isCheckmate
      ? 100
      : evalToWinPercent(cpAfterMover, mateInAfterMover, wdlAfterMover);
    const cpLossQuick = Math.max(
      0,
      (mateInBeforeMover !== null
        ? mateInBeforeMover > 0
          ? 1000
          : -1000
        : Math.max(-1000, Math.min(1000, cpBeforeMover))) -
        (rawMove.isCheckmate
          ? 1000
          : mateInAfterMover !== null
            ? mateInAfterMover > 0
              ? 1000
              : -1000
            : Math.max(-1000, Math.min(1000, cpAfterMover)))
    );

    const materialSacrificed =
      !isBook &&
      provisionalWinBefore < 92 &&
      provisionalWinAfter >= 45 &&
      detectMaterialSacrifice({
        fenBefore: rawMove.fenBefore,
        fenAfter: rawMove.fenAfter,
        moverColor: rawMove.color,
        playedUci: rawMove.uci,
        cpAfterMover,
        mateInAfterMover,
        cpLoss: cpLossQuick,
      });

    const classified = classifyMove({
      isBook,
      playedUci: rawMove.uci,
      bestMoveUci: evalBefore.bestMoveUci,
      cpBeforeMover,
      cpAfterMover,
      mateInBeforeMover,
      mateInAfterMover,
      wdlBeforeMover,
      wdlAfterMover,
      secondBestCpMover,
      secondBestWdlMover,
      materialSacrificed,
      isCheckmate: rawMove.isCheckmate,
      thresholds: settings.thresholds,
    });

    const phase = determineGamePhase(rawMove.fenBefore, rawMove.ply);
    const tacticalMotifs = detectTacticalMotifs({
      fenBefore: rawMove.fenBefore,
      fenAfter: rawMove.fenAfter,
      moverColor: rawMove.color,
      playedSan: rawMove.san,
      bestMoveSan: evalBefore.bestMoveSan,
      playedUci: rawMove.uci,
      bestMoveUci: evalBefore.bestMoveUci,
      scoreCpBeforeMover: cpBeforeMover,
      scoreCpAfterMover: cpAfterMover,
      mateInBefore: evalBefore.mateIn,
      mateInAfter: evalAfter.mateIn,
      isSacrifice: materialSacrificed,
    });

    if (
      firstInaccuracyPly === null &&
      rawMove.ply <= 20 &&
      (classified.classification === 'Inaccuracy' ||
        classified.classification === 'Mistake' ||
        classified.classification === 'Blunder')
    ) {
      firstInaccuracyPly = rawMove.ply;
    }

    const { shortExplanation, suggestedImprovement } = buildQuickMoveNotes({
      classification: classified.classification,
      san: rawMove.san,
      bestSan: evalBefore.bestMoveSan,
      cpLoss: classified.cpLoss,
      motifs: tacticalMotifs,
      phase,
      bestLineSan: evalBefore.lines[0]?.pvSan.slice(0, 4).join(' ') || evalBefore.bestMoveSan,
    });

    const analyzedMove: AnalyzedMove = {
      ...rawMove,
      evalBefore,
      evalAfter,
      bestMoveUci: evalBefore.bestMoveUci,
      bestMoveSan: evalBefore.bestMoveSan,
      cpBefore: cpBeforeMover,
      cpAfter: cpAfterMover,
      cpLoss: classified.cpLoss,
      winPctBefore: classified.winPctBefore,
      winPctAfter: classified.winPctAfter,
      winPctLoss: classified.winPctLoss,
      wdlBefore: wdlBeforeMover,
      wdlAfter: wdlAfterMover,
      accuracy: classified.accuracy,
      classification: classified.classification,
      isBook,
      isSacrifice: materialSacrificed,
      phase,
      materialBefore,
      materialAfter,
      tacticalMotifs,
      shortExplanation,
      suggestedImprovement,
    };

    analyzedMoves[moveIdx] = analyzedMove;

    if (rawMove.color === 'w') {
      whiteCounts[classified.classification]++;
      whiteAccSum += classified.accuracy;
      whiteCpLossSum += Math.min(1000, classified.cpLoss);
      whiteMoveCount++;
    } else {
      blackCounts[classified.classification]++;
      blackAccSum += classified.accuracy;
      blackCpLossSum += Math.min(1000, classified.cpLoss);
      blackMoveCount++;
    }

    return analyzedMove;
  };

  let completedCount = 0;
  let nextPrefixMoveIdx = 0;
  let lastProgressAt = 0;

  const emitProgress = (latestEval: EngineEvaluation, currentIdx: number, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 85 && completedCount < totalPositions) return;
    lastProgressAt = now;

    const contiguousEvals: EngineEvaluation[] = [];
    for (let k = 0; k < totalPositions; k++) {
      const ev = evals[k];
      if (!ev) break;
      contiguousEvals.push(ev);
    }

    onProgress({
      completedPositions: completedCount,
      totalPositions,
      currentPly: currentIdx,
      currentDepth: latestEval.depth,
      nodes: latestEval.nodes,
      engineName: latestEval.engineName,
      liveScoreCp: latestEval.scoreCp,
      liveMateIn: latestEval.mateIn,
      liveLines: latestEval.lines,
      completedEvals: contiguousEvals.length > 1 ? contiguousEvals : undefined,
      latestAnalyzedMove: analyzedMoves[analyzedMoves.length - 1],
      analyzedMovesSoFar: analyzedMoves.length > 0 ? [...analyzedMoves] : undefined,
      liveCounts: {
        white: { ...whiteCounts },
        black: { ...blackCounts },
      },
      liveWhiteAccuracy:
        whiteMoveCount > 0 ? Number((whiteAccSum / whiteMoveCount).toFixed(1)) : 100,
      liveBlackAccuracy:
        blackMoveCount > 0 ? Number((blackAccSum / blackMoveCount).toFixed(1)) : 100,
    });
  };

  const allEvals = await stockfishService.analyzePositionsBatch(batchItems, {
    signal,
    onItemComplete: (idx, evaluation) => {
      evals[idx] = evaluation;
      completedCount++;

      let advanced = false;
      while (
        nextPrefixMoveIdx < game.moves.length &&
        evals[nextPrefixMoveIdx] &&
        evals[nextPrefixMoveIdx + 1]
      ) {
        processMoveAt(nextPrefixMoveIdx);
        nextPrefixMoveIdx++;
        advanced = true;
      }

      emitProgress(evaluation, idx, advanced || completedCount === totalPositions);
    },
  });

  for (let i = 0; i < totalPositions; i++) {
    evals[i] = allEvals[i];
  }
  for (let m = 0; m < game.moves.length; m++) {
    processMoveAt(m);
  }

  const whiteAccuracy =
    whiteMoveCount > 0 ? Number((whiteAccSum / whiteMoveCount).toFixed(1)) : 100;
  const blackAccuracy =
    blackMoveCount > 0 ? Number((blackAccSum / blackMoveCount).toFixed(1)) : 100;
  const whiteAcpl = whiteMoveCount > 0 ? Math.round(whiteCpLossSum / whiteMoveCount) : 0;
  const blackAcpl = blackMoveCount > 0 ? Math.round(blackCpLossSum / blackMoveCount) : 0;

  const statusSnapshot = stockfishService.getStatus();

  const analyzedGame: GameRecord = {
    ...game,
    analyzedAt: Date.now(),
    analysis: {
      depth,
      multiPV,
      engineName: allEvals[0]?.engineName || statusSnapshot.engineName,
      engineConfig: allEvals[0]?.configUsed || statusSnapshot.config,
      whiteAccuracy,
      blackAccuracy,
      whiteAcpl,
      blackAcpl,
      opening: {
        ...opening,
        firstInaccuracyPly,
      },
      moves: analyzedMoves,
      counts: {
        white: whiteCounts,
        black: blackCounts,
      },
    },
  };

  const extractedPuzzles = extractPuzzlesFromGame(analyzedGame);
  return { analyzedGame, extractedPuzzles };
}

function buildQuickMoveNotes(params: {
  classification: MoveClassification;
  san: string;
  bestSan: string;
  cpLoss: number;
  motifs: AnalyzedMove['tacticalMotifs'];
  phase: AnalyzedMove['phase'];
  bestLineSan: string;
}): { shortExplanation: string; suggestedImprovement: string } {
  const { classification, san, bestSan, cpLoss, motifs, bestLineSan } = params;
  const topMotif = motifs[0]?.description;

  switch (classification) {
    case 'Book':
      return {
        shortExplanation: `${san} follows established opening theory.`,
        suggestedImprovement: 'Keep developing pieces and preparing castling.',
      };
    case 'Brilliant':
      return {
        shortExplanation: `${san} is a strong tactical sacrifice maintaining decisive compensation.`,
        suggestedImprovement: `Follow up precisely along ${bestLineSan}.`,
      };
    case 'Great':
      return {
        shortExplanation: `${san} finds the only critical move to seize or preserve the advantage.`,
        suggestedImprovement: `Continue with ${bestLineSan}.`,
      };
    case 'Best':
      return {
        shortExplanation: `${san} matches Stockfish's top choice.`,
        suggestedImprovement: 'Position well handled.',
      };
    case 'Excellent':
      return {
        shortExplanation: `${san} is an accurate move with minimal evaluation loss (${cpLoss}cp).`,
        suggestedImprovement: bestSan && bestSan !== san ? `Engine slightly preferred ${bestSan}.` : 'Keep up the accuracy.',
      };
    case 'Good':
      return {
        shortExplanation: `${san} is playable, though ${bestSan} was slightly sharper (-${cpLoss}cp).`,
        suggestedImprovement: `Consider ${bestSan} (${bestLineSan}).`,
      };
    case 'Inaccuracy':
      return {
        shortExplanation: topMotif || `${san} slightly weakens the position (-${cpLoss}cp).`,
        suggestedImprovement: `Better was ${bestSan}: ${bestLineSan}.`,
      };
    case 'Mistake':
      return {
        shortExplanation: topMotif || `${san} concedes a notable advantage (-${cpLoss}cp).`,
        suggestedImprovement: `Play ${bestSan} instead (${bestLineSan}).`,
      };
    case 'Blunder':
      return {
        shortExplanation: topMotif || `${san} is a serious blunder costing ${(cpLoss / 100).toFixed(1)} pawns.`,
        suggestedImprovement: `${bestSan} was required (${bestLineSan}).`,
      };
    case 'Missed Win':
      return {
        shortExplanation: topMotif || `${san} misses a winning tactical continuation.`,
        suggestedImprovement: `Winning line was ${bestSan} (${bestLineSan}).`,
      };
  }
}

export function getEvalBarPercent(
  scoreCpWhite: number,
  mateInWhite: number | null,
  wdlWhite?: [number, number, number]
): number {
  return evalToWinPercent(scoreCpWhite, mateInWhite, wdlWhite);
}
