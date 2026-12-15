import { Chess } from 'chess.js';
import { classifyMove, evalToWinPercent } from '../chess/classification';
import { detectOpening } from '../chess/openings';
import { extractPuzzlesFromGame } from '../chess/puzzles';
import { calculateMaterialBalance, detectTacticalMotifs, determineGamePhase } from '../chess/tactics';
import type {
  AnalysisSettings,
  AnalyzedMove,
  ChessPuzzle,
  EngineEvaluation,
  EngineLine,
  GameRecord,
  MoveClassification,
} from '../chess/types';
import { stockfishService } from './stockfishService';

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

export async function analyzeFullGame(params: {
  game: GameRecord;
  settings: AnalysisSettings;
  depthOverride?: number;
  signal?: AbortSignal;
  onProgress?: (progress: GameAnalysisProgress) => void;
}): Promise<{ analyzedGame: GameRecord; extractedPuzzles: ChessPuzzle[] }> {
  const { game, settings, depthOverride, signal, onProgress } = params;
  const depth = depthOverride ?? settings.defaultDepth;
  const multiPV = settings.multiPV;

  const sanList = game.moves.map((m) => m.san);
  const opening = detectOpening(sanList, game.headers.eco, game.headers.opening);

  // Evaluate unique positions sequentially: startpos + after each move (total = moves.length + 1)
  const fens: string[] = [new Chess().fen(), ...game.moves.map((m) => m.fenAfter)];
  const evals: EngineEvaluation[] = [];
  const totalPositions = fens.length;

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

  for (let i = 0; i < totalPositions; i++) {
    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    const evaluation = await stockfishService.analyzePosition({
      fen: fens[i],
      depth,
      multiPV,
      signal,
      useCache: true,
      onProgress: (partial) => {
        const top = partial.lines[0];
        onProgress?.({
          completedPositions: i,
          totalPositions,
          currentPly: i,
          currentDepth: partial.depth,
          nodes: partial.nodes,
          engineName: stockfishService.getStatus().engineName,
          liveScoreCp: top?.scoreCp ?? undefined,
          liveMateIn: top ? top.mateIn : undefined,
          liveLines: partial.lines,
          completedEvals: evals.length > 0 ? [...evals] : undefined,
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
      },
    });
    evals.push(evaluation);

    let latestMove: AnalyzedMove | undefined = analyzedMoves[analyzedMoves.length - 1];

    if (i >= 1) {
      const rawMove = game.moves[i - 1];
      const evalBefore = evals[i - 1];
      const evalAfter = evals[i];
      const moverSign = rawMove.color === 'w' ? 1 : -1;

      const cpBeforeMover = evalBefore.scoreCp * moverSign;
      const cpAfterMover = evalAfter.scoreCp * moverSign;
      const mateInBeforeMover = evalBefore.mateIn !== null ? evalBefore.mateIn * moverSign : null;
      const mateInAfterMover = evalAfter.mateIn !== null ? evalAfter.mateIn * moverSign : null;

      const secondLine = evalBefore.lines[1];
      const secondBestCpMover = secondLine
        ? (secondLine.mateIn !== null
            ? secondLine.mateIn * moverSign > 0
              ? 10000
              : -10000
            : (secondLine.scoreCp ?? 0) * moverSign)
        : null;

      const materialBefore = calculateMaterialBalance(rawMove.fenBefore);
      const materialAfter = calculateMaterialBalance(rawMove.fenAfter);
      const matSwing =
        rawMove.color === 'w'
          ? materialAfter.diff - materialBefore.diff
          : materialBefore.diff - materialAfter.diff;
      const materialSacrificed = matSwing <= -1;

      const isBook = rawMove.ply <= opening.bookPly;
      const classified = classifyMove({
        isBook,
        playedUci: rawMove.uci,
        bestMoveUci: evalBefore.bestMoveUci,
        cpBeforeMover,
        cpAfterMover,
        mateInBeforeMover,
        mateInAfterMover,
        secondBestCpMover,
        materialSacrificed,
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
        accuracy: classified.accuracy,
        classification: classified.classification,
        isBook,
        phase,
        materialBefore,
        materialAfter,
        tacticalMotifs,
        shortExplanation,
        suggestedImprovement,
      };

      analyzedMoves.push(analyzedMove);
      latestMove = analyzedMove;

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
    }

    onProgress?.({
      completedPositions: i + 1,
      totalPositions,
      currentPly: i,
      currentDepth: evaluation.depth,
      nodes: evaluation.nodes,
      engineName: evaluation.engineName,
      liveScoreCp: evaluation.scoreCp,
      liveMateIn: evaluation.mateIn,
      liveLines: evaluation.lines,
      completedEvals: [...evals],
      latestAnalyzedMove: latestMove,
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
  }

  const whiteAccuracy =
    whiteMoveCount > 0 ? Number((whiteAccSum / whiteMoveCount).toFixed(1)) : 100;
  const blackAccuracy =
    blackMoveCount > 0 ? Number((blackAccSum / blackMoveCount).toFixed(1)) : 100;
  const whiteAcpl = whiteMoveCount > 0 ? Math.round(whiteCpLossSum / whiteMoveCount) : 0;
  const blackAcpl = blackMoveCount > 0 ? Math.round(blackCpLossSum / blackMoveCount) : 0;

  const analyzedGame: GameRecord = {
    ...game,
    analyzedAt: Date.now(),
    analysis: {
      depth,
      multiPV,
      engineName: evals[0]?.engineName || 'Stockfish 19 WASM',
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

export function getEvalBarPercent(scoreCpWhite: number, mateInWhite: number | null): number {
  return evalToWinPercent(scoreCpWhite, mateInWhite);
}
