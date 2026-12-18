import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol } from 'chess.js';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  FastForward,
  HelpCircle,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square as StopIcon,
  Target,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BOARD_THEME_LIST } from '../chess/boardThemes';
import { formatEval } from '../chess/classification';
import {
  CLASSIFICATION_DISPLAY_ORDER,
  getNextKeyMomentPly,
} from '../chess/gameInsights';
import { detectOpening } from '../chess/openings';
import { SAMPLE_PGNS } from '../chess/pgn';
import {
  buildEvalChartSeries,
  buildFollowUpSequence,
  buildLiveEvalChartSeries,
  buildRetryHints,
  computeCapturedPieces,
  computeTopRecurringWeaknesses,
  extractCriticalMoments,
  isMistakeReviewClassification,
  isRetryableClassification,
  verifyRetryMoveWithStockfish,
  type FollowUpStep,
  type RecurringWeaknessDrill,
  type RetryEvaluationResult,
} from '../chess/reviewHelpers';
import type {
  AnalysisSettings,
  AnalyzedMove,
  BoardThemeId,
  ChessPuzzle,
  CoachExplanationResponse,
  CoachLevel,
  EngineEvaluation,
  GameRecord,
  MoveClassification,
  PieceColor,
  PieceStyleId,
} from '../chess/types';
import { CapturedPiecesStrip } from '../components/CapturedPiecesStrip';
import { Chessboard, type BoardArrow } from '../components/Chessboard';
import { ClassificationCircleIcon } from '../components/ClassificationBadge';
import { CoachAvatarSvg, type CoachMood } from '../components/CoachAvatarSvg';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { EvalBar } from '../components/EvalBar';
import { EvaluationChart } from '../components/EvaluationChart';
import { GameReportCard } from '../components/GameReportCard';
import { ReviewMoveList } from '../components/ReviewMoveList';
import { analyzeFullGame, type GameAnalysisProgress } from '../engine/gameAnalyzer';
import { stockfishService } from '../engine/stockfishService';
import { requestCoachExplanation } from '../services/coachClient';
import { useCoachVoice } from '../services/coachVoice';
import { playChessSound } from '../utils/sound';

interface AnalyzeGamePageProps {
  game: GameRecord | null;
  games?: GameRecord[];
  settings: AnalysisSettings;
  initialPly?: number | null;
  reviewRequestToken?: number;
  onPlyChange?: (ply: number) => void;
  onGameUpdated: (game: GameRecord, extractedPuzzles: ChessPuzzle[]) => void;
  onSelectGame?: (gameId: string) => void;
  onLoadSampleGame?: (sampleIndex?: number) => Promise<void>;
  onChangePieceStyle?: (style: PieceStyleId) => void;
  onChangeBoardTheme?: (theme: BoardThemeId) => void;
  onGoToImport: () => void;
}

interface RetryState {
  move: AnalyzedMove;
  hintsUsed: number;
  revealed: boolean;
  isVerifying?: boolean;
  verifyingSan?: string;
  solvedMoveUci?: string;
  result: RetryEvaluationResult | null;
}

interface FollowUpState {
  title: string;
  steps: FollowUpStep[];
  stepIndex: number; // 0-indexed into steps
  autoPlaying: boolean;
  resumeRetry?: RetryState | null;
}

interface GuidedReviewState {
  active: boolean;
  moments: AnalyzedMove[];
  index: number;
  phase: 'stepping' | 'summary';
  outcomes: Record<number, 'solved' | 'revealed' | 'reviewed'>;
  activeDrill: {
    weakness: RecurringWeaknessDrill;
    index: number;
    solvedPlys: number[];
  } | null;
}

const QUICK_QUESTIONS = [
  'Why was this move good or bad?',
  'What should I have played instead?',
  'What was my opponent threatening?',
  'Show me the tactical idea.',
  'What opening principle applies here?',
];

function getCoachMood(classification?: MoveClassification): CoachMood {
  if (!classification) return 'neutral';
  if (classification === 'Brilliant' || classification === 'Great') {
    return 'brilliant';
  }
  if (
    classification === 'Best' ||
    classification === 'Excellent' ||
    classification === 'Book'
  ) {
    return 'praise';
  }
  if (classification === 'Blunder' || classification === 'Missed Win') {
    return 'blunder';
  }
  if (classification === 'Inaccuracy' || classification === 'Mistake') {
    return 'warning';
  }
  return 'neutral';
}

function buildMoveNarrationText(move: AnalyzedMove): string {
  const improvement =
    move.bestMoveSan && move.bestMoveSan !== move.san && move.classification !== 'Book'
      ? ` Best move was ${move.bestMoveSan}.`
      : '';
  return `${move.shortExplanation}${improvement}`.trim();
}

function describeLiveEvalPosition(evalData: EngineEvaluation): string {
  if (evalData.mateIn !== null) {
    const side = evalData.mateIn > 0 ? 'White' : 'Black';
    return `${side} has a forced checkmate in ${Math.abs(evalData.mateIn)}! Best move here is ${evalData.bestMoveSan}.`;
  }
  const pawns = evalData.scoreCp / 100;
  if (Math.abs(pawns) < 0.3) {
    return `Position is balanced (${formatEval(evalData.scoreCp, null)}). Strongest continuation is ${evalData.bestMoveSan}.`;
  }
  const side = pawns > 0 ? 'White' : 'Black';
  const adv = Math.abs(pawns) >= 2.0 ? 'winning advantage' : Math.abs(pawns) >= 0.9 ? 'clear edge' : 'slight advantage';
  return `${side} holds a ${adv} (${formatEval(evalData.scoreCp, null)}). Best move is ${evalData.bestMoveSan}.`;
}

export const AnalyzeGamePage: React.FC<AnalyzeGamePageProps> = ({
  game,
  games,
  settings,
  initialPly = null,
  reviewRequestToken = 0,
  onPlyChange,
  onGameUpdated,
  onSelectGame,
  onLoadSampleGame,
  onChangePieceStyle,
  onChangeBoardTheme,
  onGoToImport,
}) => {
  const [currentPly, setCurrentPly] = useState<number>(0);
  const lastPlyRef = useRef<number | null>(null);
  const [orientation, setOrientation] = useState<PieceColor>('w');
  const [showArrows, setShowArrows] = useState<boolean>(settings.showBestMoveArrow);
  const [inspectorTab, setInspectorTab] = useState<'coach' | 'engine' | 'opening'>('coach');
  const [depthOverride, setDepthOverride] = useState<number>(settings.defaultDepth);
  const [isAutoPlaying, setIsAutoPlaying] = useState<boolean>(false);

  // Variation exploration & live evaluation state
  const [variationFens, setVariationFens] = useState<Array<{ fen: string; san: string; from: string; to: string }> | null>(null);
  const [variationEval, setVariationEval] = useState<EngineEvaluation | null>(null);
  const [isEvaluatingPos, setIsEvaluatingPos] = useState(false);
  const [liveEvalEnabled, setLiveEvalEnabled] = useState<boolean>(true);

  // Interactive Retry, Follow-up, & Guided Review states
  const [retryState, setRetryState] = useState<RetryState | null>(null);
  const [retriedPlys, setRetriedPlys] = useState<Set<number>>(new Set());
  const [followUpState, setFollowUpState] = useState<FollowUpState | null>(null);
  const [guidedReview, setGuidedReview] = useState<GuidedReviewState | null>(null);

  // Full-game Stockfish progress
  const [isAnalyzingGame, setIsAnalyzingGame] = useState(false);
  const [progress, setProgress] = useState<GameAnalysisProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const singleAbortRef = useRef<AbortController | null>(null);
  const retryVerifyAbortRef = useRef<AbortController | null>(null);
  const autoStartedKeyRef = useRef<string | null>(null);
  const startAnalysisRef = useRef<(() => Promise<void>) | null>(null);

  // AI Coach state
  const [coachViewMode, setCoachViewMode] = useState<'summary' | 'review'>(
    game?.analysis ? 'summary' : 'review'
  );
  const [coachDrawerOpen, setCoachDrawerOpen] = useState<boolean>(false);
  const [coachLevel, setCoachLevel] = useState<CoachLevel>('intermediate');
  const [preferEngineOnly, setPreferEngineOnly] = useState(false);
  const [coachQuestion, setCoachQuestion] = useState('');
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachResponses, setCoachResponses] = useState<Record<string, CoachExplanationResponse>>({});
  const coachVoice = useCoachVoice();
  const autoSpeakRef = useRef(coachVoice.autoSpeak);
  autoSpeakRef.current = coachVoice.autoSpeak;

  useEffect(() => {
    setDepthOverride(settings.defaultDepth);
  }, [settings.defaultDepth]);

  // Sync orientation & reset transient sub-modes when switching games
  useEffect(() => {
    if (game) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        stockfishService.stopActiveSearch();
      }
      liveAbortRef.current?.abort();
      singleAbortRef.current?.abort();
      retryVerifyAbortRef.current?.abort();
      coachVoice.stop();
      setIsEvaluatingPos(false);
      setIsAnalyzingGame(false);
      setProgress(null);
      setOrientation(game.playerPerspective || 'w');
      const resolvedStartPly =
        typeof initialPly === 'number' && initialPly >= 0 && initialPly <= game.moves.length
          ? initialPly
          : game.moves.length > 0
            ? 1
            : 0;
      lastPlyRef.current = resolvedStartPly;
      setCurrentPly(resolvedStartPly);
      setVariationFens(null);
      setVariationEval(null);
      setRetryState(null);
      setRetriedPlys(new Set());
      setFollowUpState(null);
      setGuidedReview(null);
      setIsAutoPlaying(false);
      setEngineError(null);
      setCoachResponses({});
      setCoachDrawerOpen(false);
      setCoachViewMode(game.analysis ? 'summary' : 'review');
    }
  }, [game?.id, coachVoice.stop]);

  // Sync external deep-link or Back/Forward ?ply= changes on the same game
  useEffect(() => {
    if (!game || typeof initialPly !== 'number') return;
    const clamped = Math.max(0, Math.min(game.moves.length, initialPly));
    if (clamped !== lastPlyRef.current) {
      lastPlyRef.current = clamped;
      setVariationFens(null);
      setRetryState(null);
      setFollowUpState(null);
      setGuidedReview(null);
      setIsAutoPlaying(false);
      setCurrentPly(clamped);
    }
  }, [initialPly, game]);

  // Cancel running Stockfish analysis & voice on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      liveAbortRef.current?.abort();
      singleAbortRef.current?.abort();
      retryVerifyAbortRef.current?.abort();
      stockfishService.stopActiveSearch();
      coachVoice.stop();
    };
  }, [coachVoice.stop]);

  const initialFen = useMemo(
    () => game?.headers.startFen || game?.moves[0]?.fenBefore || new Chess().fen(),
    [game]
  );

  const activeFen = useMemo(() => {
    if (retryState) {
      const resolvedUci = retryState.solvedMoveUci || retryState.move.bestMoveUci;
      return retryState.revealed && resolvedUci
        ? (() => {
            try {
              const c = new Chess(retryState.move.fenBefore);
              c.move({
                from: resolvedUci.slice(0, 2),
                to: resolvedUci.slice(2, 4),
                promotion: (resolvedUci[4] as PieceSymbol) || 'q',
              });
              return c.fen();
            } catch {
              return retryState.move.fenBefore;
            }
          })()
        : retryState.move.fenBefore;
    }
    if (followUpState && followUpState.steps[followUpState.stepIndex]) {
      return followUpState.steps[followUpState.stepIndex].fen;
    }
    if (variationFens && variationFens.length > 0) {
      return variationFens[variationFens.length - 1].fen;
    }
    if (!game || currentPly === 0) return initialFen;
    return game.moves[currentPly - 1]?.fenAfter || initialFen;
  }, [game, currentPly, variationFens, initialFen, retryState, followUpState]);

  // Automatic live Stockfish evaluation (disabled during Retry mode and when auto full-game review is starting)
  useEffect(() => {
    const autoReviewPending = Boolean(
      game &&
        !game.analysis &&
        autoStartedKeyRef.current !== `${game.id}:${reviewRequestToken}`
    );
    const needsLiveEval =
      !retryState &&
      !followUpState &&
      !autoReviewPending &&
      (Boolean(variationFens) || !game?.analysis);

    if (!game || !liveEvalEnabled || isAnalyzingGame || !needsLiveEval) {
      liveAbortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    liveAbortRef.current = controller;

    const timer = setTimeout(() => {
      setIsEvaluatingPos(true);
      void stockfishService
        .analyzePosition({
          fen: activeFen,
          depth: Math.min(depthOverride, 16),
          multiPV: settings.multiPV,
          signal: controller.signal,
          useCache: true,
          onProgress: (partial) => {
            if (controller.signal.aborted) return;
            const top = partial.lines[0];
            if (!top) return;
            setVariationEval({
              fen: activeFen,
              depth: partial.depth,
              nodes: partial.nodes,
              nps: partial.nps,
              bestMoveUci: top.pvUci[0] || '',
              bestMoveSan: top.pvSan[0] || '',
              scoreCp: top.scoreCp ?? 0,
              mateIn: top.mateIn ?? null,
              wdl: top.wdl,
              lines: partial.lines,
              engineName: stockfishService.getStatus().engineName,
              timestamp: Date.now(),
            });
          },
        })
        .then((result) => {
          if (!controller.signal.aborted) {
            setVariationEval(result);
            setIsEvaluatingPos(false);
          }
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
            setIsEvaluatingPos(false);
          }
        });
    }, 40);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeFen, game, liveEvalEnabled, isAnalyzingGame, variationFens, retryState, followUpState, depthOverride, settings.multiPV, reviewRequestToken]);

  const activeLastMove = useMemo(() => {
    if (retryState) {
      const resolvedUci = retryState.solvedMoveUci || retryState.move.bestMoveUci;
      if (retryState.revealed && resolvedUci) {
        return {
          from: resolvedUci.slice(0, 2),
          to: resolvedUci.slice(2, 4),
        };
      }
      // Show opponent's previous move before this mistake (only when referencing active game moves)
      if (!guidedReview?.activeDrill && game && retryState.move.ply >= 2 && retryState.move.ply <= game.moves.length) {
        const prev = game.moves[retryState.move.ply - 2];
        if (prev) return { from: prev.from, to: prev.to };
      }
      return null;
    }
    if (followUpState && followUpState.steps[followUpState.stepIndex]) {
      const step = followUpState.steps[followUpState.stepIndex];
      return { from: step.from, to: step.to };
    }
    if (variationFens && variationFens.length > 0) {
      const last = variationFens[variationFens.length - 1];
      return { from: last.from, to: last.to };
    }
    if (!game || currentPly === 0) return null;
    const m = game.moves[currentPly - 1];
    return m ? { from: m.from, to: m.to } : null;
  }, [game, currentPly, variationFens, retryState, followUpState, guidedReview?.activeDrill]);

  const analyzedMove: AnalyzedMove | null = useMemo(() => {
    if (!game?.analysis || currentPly === 0 || variationFens) return null;
    return game.analysis.moves[currentPly - 1] || null;
  }, [game, currentPly, variationFens]);

  const displayedAnalyzedMove: AnalyzedMove | null = useMemo(() => {
    if (retryState || followUpState) return null;
    if (analyzedMove) return analyzedMove;
    if (variationFens || currentPly === 0) return null;
    return progress?.analyzedMovesSoFar?.[currentPly - 1] || null;
  }, [analyzedMove, variationFens, currentPly, progress, retryState, followUpState]);

  const activeEvaluation: EngineEvaluation | null = useMemo(() => {
    if (isAnalyzingGame && progress && progress.liveScoreCp !== undefined) {
      const top = progress.liveLines?.[0];
      return {
        fen: activeFen,
        depth: progress.currentDepth,
        nodes: progress.nodes,
        nps: top?.nps ?? 0,
        bestMoveUci: top?.pvUci[0] || '',
        bestMoveSan: top?.pvSan[0] || '',
        scoreCp: progress.liveScoreCp,
        mateIn: progress.liveMateIn ?? null,
        wdl: top?.wdl,
        lines: progress.liveLines || [],
        engineName: progress.engineName,
        timestamp: Date.now(),
      };
    }
    if (retryState) {
      return retryState.revealed ? retryState.move.evalBefore : retryState.move.evalBefore;
    }
    if (variationEval && variationEval.fen === activeFen) {
      return variationEval;
    }
    if (variationFens) return variationEval;
    if (!game?.analysis) return variationEval;
    if (currentPly === 0) {
      return game.analysis.moves[0]?.evalBefore || null;
    }
    return game.analysis.moves[currentPly - 1]?.evalAfter || null;
  }, [isAnalyzingGame, progress, activeFen, game, currentPly, variationFens, variationEval, retryState]);

  const evalBeforeCurrentMove: EngineEvaluation | null = useMemo(() => {
    if (variationFens || !game?.analysis || currentPly === 0) return null;
    return game.analysis.moves[currentPly - 1]?.evalBefore || null;
  }, [game, currentPly, variationFens]);

  // Board arrows: suppressed during Retry mode unless revealed; shows next follow-up step during Follow-up mode
  const boardArrows: BoardArrow[] = useMemo(() => {
    if (retryState) {
      const resolvedUci = retryState.solvedMoveUci || retryState.move.bestMoveUci;
      if (retryState.revealed && resolvedUci) {
        return [
          {
            from: resolvedUci.slice(0, 2),
            to: resolvedUci.slice(2, 4),
            color: '#10b981',
            opacity: 0.9,
          },
        ];
      }
      return [];
    }

    if (followUpState) {
      const nextStep = followUpState.steps[followUpState.stepIndex + 1];
      if (!nextStep) return [];
      return [{ from: nextStep.from, to: nextStep.to, color: '#38bdf8', opacity: 0.85 }];
    }

    if (!showArrows) return [];
    const arrows: BoardArrow[] = [];

    if (displayedAnalyzedMove) {
      if (
        displayedAnalyzedMove.bestMoveUci &&
        displayedAnalyzedMove.uci !== displayedAnalyzedMove.bestMoveUci &&
        displayedAnalyzedMove.classification !== 'Book'
      ) {
        arrows.push({
          from: displayedAnalyzedMove.bestMoveUci.slice(0, 2),
          to: displayedAnalyzedMove.bestMoveUci.slice(2, 4),
          color: '#10b981',
          opacity: 0.9,
        });
      } else if (
        inspectorTab === 'engine' &&
        !isAnalyzingGame &&
        activeEvaluation?.fen === activeFen &&
        activeEvaluation.lines?.[0]?.pvUci[0]
      ) {
        const top = activeEvaluation.lines[0];
        arrows.push({
          from: top.pvUci[0].slice(0, 2),
          to: top.pvUci[0].slice(2, 4),
          color: '#10b981',
          opacity: 0.85,
        });
      }
      return arrows;
    }

    if (
      !isAnalyzingGame &&
      (variationFens || !game?.analysis || inspectorTab === 'engine') &&
      activeEvaluation?.fen === activeFen &&
      activeEvaluation.lines.length > 0
    ) {
      const top = activeEvaluation.lines[0];
      if (top?.pvUci[0]) {
        arrows.push({
          from: top.pvUci[0].slice(0, 2),
          to: top.pvUci[0].slice(2, 4),
          color: '#10b981',
          opacity: 0.88,
        });
      }
      if (settings.showThreatArrows && activeEvaluation.lines[1]?.pvUci[0]) {
        const alt = activeEvaluation.lines[1].pvUci[0];
        arrows.push({
          from: alt.slice(0, 2),
          to: alt.slice(2, 4),
          color: '#38bdf8',
          opacity: 0.65,
        });
      }
    }

    return arrows;
  }, [
    retryState,
    followUpState,
    showArrows,
    displayedAnalyzedMove,
    inspectorTab,
    isAnalyzingGame,
    variationFens,
    game?.analysis,
    activeEvaluation,
    activeFen,
    settings.showThreatArrows,
  ]);

  const highlightSquares = useMemo(() => {
    if (retryState && !retryState.revealed && retryState.hintsUsed >= 2 && retryState.move.bestMoveUci) {
      return [retryState.move.bestMoveUci.slice(0, 2)];
    }
    return [];
  }, [retryState]);

  const capturedInfo = useMemo(() => computeCapturedPieces(activeFen), [activeFen]);

  const openingInfo = useMemo(() => {
    if (!game) return null;
    if (game.analysis?.opening) return game.analysis.opening;
    return detectOpening(
      game.moves.map((m) => m.san),
      game.headers.eco,
      game.headers.opening
    );
  }, [game]);

  const evalChartData = useMemo(() => {
    if (isAnalyzingGame && progress?.completedEvals && progress.completedEvals.length > 1 && game) {
      return buildLiveEvalChartSeries(progress.completedEvals, game.moves);
    }
    if (!game?.analysis) return [];
    return buildEvalChartSeries(game.analysis.moves);
  }, [game, isAnalyzingGame, progress]);

  const totalRetryableCount = useMemo(() => {
    if (!game?.analysis) return 0;
    return game.analysis.moves.filter((m) => isRetryableClassification(m.classification)).length;
  }, [game?.analysis]);

  const topRecurringWeaknesses = useMemo(() => {
    if (!game?.analysis) return [];
    return computeTopRecurringWeaknesses(game, games || []);
  }, [game, games]);

  const navigateToPly = useCallback(
    (ply: number, keepAutoPlay = false) => {
      if (!game) return;
      const clamped = Math.max(0, Math.min(game.moves.length, ply));
      singleAbortRef.current?.abort();
      retryVerifyAbortRef.current?.abort();
      setIsEvaluatingPos(false);
      setVariationFens(null);
      setRetryState(null);
      setFollowUpState(null);
      setGuidedReview(null);
      if (!keepAutoPlay) {
        setIsAutoPlaying(false);
        coachVoice.unlockAudio();
      }
      if (!liveEvalEnabled || game.analysis) {
        setVariationEval(null);
      }
      lastPlyRef.current = clamped;
      setCurrentPly(clamped);
      if (!keepAutoPlay) {
        onPlyChange?.(clamped);
      }
      if (game.analysis) {
        setCoachViewMode('review');
      }
      if (clamped > 0) {
        const m = game.moves[clamped - 1];
        if (m) {
          playChessSound(m.isCheck ? 'check' : m.isCapture ? 'capture' : 'move', settings.soundEnabled);
        }
        const analyzed = game.analysis?.moves[clamped - 1];
        if (analyzed && !keepAutoPlay && autoSpeakRef.current) {
          void coachVoice.speak({
            text: buildMoveNarrationText(analyzed),
            mood: getCoachMood(analyzed.classification),
            key: `review_move_${game.id}_${analyzed.ply}`,
          });
        }
      } else if (!keepAutoPlay) {
        coachVoice.stop();
      }
    },
    [game, liveEvalEnabled, onPlyChange, settings.soundEnabled, coachVoice.speak, coachVoice.stop, coachVoice.unlockAudio]
  );

  // Auto-replay timer for main game
  useEffect(() => {
    if (!isAutoPlaying || !game) return;
    if (currentPly >= game.moves.length) {
      setIsAutoPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      navigateToPly(currentPly + 1, true);
    }, 950);
    return () => clearTimeout(timer);
  }, [isAutoPlaying, currentPly, game, navigateToPly]);

  // Auto-play timer for Follow-up sequence
  useEffect(() => {
    if (!followUpState || !followUpState.autoPlaying) return;
    if (followUpState.stepIndex >= followUpState.steps.length - 1) {
      setFollowUpState((prev) => (prev ? { ...prev, autoPlaying: false } : null));
      return;
    }
    const timer = setTimeout(() => {
      setFollowUpState((prev) => {
        if (!prev || prev.stepIndex >= prev.steps.length - 1) return prev;
        const nextIdx = prev.stepIndex + 1;
        const step = prev.steps[nextIdx];
        if (step) {
          playChessSound('move', settings.soundEnabled);
        }
        return { ...prev, stepIndex: nextIdx };
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [followUpState, settings.soundEnabled]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (followUpState) {
          setFollowUpState((prev) =>
            prev ? { ...prev, autoPlaying: false, stepIndex: Math.max(0, prev.stepIndex - 1) } : null
          );
        } else if (!retryState) {
          navigateToPly(currentPly - 1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (followUpState) {
          setFollowUpState((prev) =>
            prev
              ? { ...prev, autoPlaying: false, stepIndex: Math.min(prev.steps.length - 1, prev.stepIndex + 1) }
              : null
          );
        } else if (!retryState) {
          navigateToPly(currentPly + 1);
        }
      } else if (e.key === 'Home' && !retryState && !followUpState) {
        e.preventDefault();
        navigateToPly(0);
      } else if (e.key === 'End' && game && !retryState && !followUpState) {
        e.preventDefault();
        navigateToPly(game.moves.length);
      } else if (e.key === 'f' || e.key === 'F') {
        setOrientation((o) => (o === 'w' ? 'b' : 'w'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPly, game, navigateToPly, retryState, followUpState]);

  const handleStartRetry = (move: AnalyzedMove) => {
    retryVerifyAbortRef.current?.abort();
    setIsAutoPlaying(false);
    setVariationFens(null);
    setFollowUpState(null);
    setInspectorTab('coach');
    setCoachViewMode('review');
    setRetryState({
      move,
      hintsUsed: 0,
      revealed: false,
      isVerifying: false,
      result: null,
    });
  };

  const enterGuidedMoment = useCallback((momentMove: AnalyzedMove, index: number) => {
    retryVerifyAbortRef.current?.abort();
    setIsAutoPlaying(false);
    setVariationFens(null);
    setFollowUpState(null);
    setCoachDrawerOpen(false);
    setInspectorTab('coach');
    setCoachViewMode('review');
    setCurrentPly(momentMove.ply);

    if (isMistakeReviewClassification(momentMove.classification)) {
      setRetryState({
        move: momentMove,
        hintsUsed: 0,
        revealed: false,
        isVerifying: false,
        result: null,
      });
    } else {
      setRetryState(null);
      setGuidedReview((prev) =>
        prev
          ? {
              ...prev,
              index,
              phase: 'stepping',
              outcomes: { ...prev.outcomes, [momentMove.ply]: prev.outcomes[momentMove.ply] || 'reviewed' },
            }
          : null
      );
    }
  }, []);

  const handleStartGuidedReview = useCallback(() => {
    if (!game?.analysis) return;
    retryVerifyAbortRef.current?.abort();
    const critical = extractCriticalMoments(game.analysis.moves);
    setIsAutoPlaying(false);
    setVariationFens(null);
    setFollowUpState(null);
    setCoachDrawerOpen(false);
    setInspectorTab('coach');
    setCoachViewMode('review');

    if (critical.length === 0) {
      setRetryState(null);
      setGuidedReview({
        active: true,
        moments: [],
        index: 0,
        phase: 'summary',
        outcomes: {},
        activeDrill: null,
      });
      return;
    }

    setGuidedReview({
      active: true,
      moments: critical,
      index: 0,
      phase: 'stepping',
      outcomes: {},
      activeDrill: null,
    });
    enterGuidedMoment(critical[0], 0);
  }, [game?.analysis, enterGuidedMoment]);

  const handleAdvanceGuidedMoment = useCallback(
    (delta: number) => {
      if (!guidedReview) return;
      const nextIdx = guidedReview.index + delta;
      if (nextIdx >= guidedReview.moments.length) {
        retryVerifyAbortRef.current?.abort();
        setRetryState(null);
        setFollowUpState(null);
        setCoachDrawerOpen(false);
        setGuidedReview((prev) => (prev ? { ...prev, phase: 'summary', activeDrill: null } : null));
        return;
      }
      if (nextIdx < 0) return;
      const nextMove = guidedReview.moments[nextIdx];
      setGuidedReview((prev) => (prev ? { ...prev, index: nextIdx, phase: 'stepping' } : null));
      enterGuidedMoment(nextMove, nextIdx);
    },
    [guidedReview, enterGuidedMoment]
  );

  const handleStartWeaknessDrill = useCallback((weakness: RecurringWeaknessDrill) => {
    if (!weakness.drillMoves.length) return;
    retryVerifyAbortRef.current?.abort();
    const firstMove = weakness.drillMoves[0];
    setIsAutoPlaying(false);
    setVariationFens(null);
    setFollowUpState(null);
    setCoachDrawerOpen(false);
    setInspectorTab('coach');
    setCoachViewMode('review');
    setGuidedReview((prev) =>
      prev
        ? {
            ...prev,
            activeDrill: {
              weakness,
              index: 0,
              solvedPlys: [],
            },
          }
        : null
    );
    setRetryState({
      move: firstMove,
      hintsUsed: 0,
      revealed: false,
      isVerifying: false,
      result: null,
    });
  }, []);

  const handleLaunchFollowUp = (
    title: string,
    startFen: string,
    pvUci: string[],
    autoPlay = false,
    preserveRetry?: RetryState | null
  ) => {
    const steps = buildFollowUpSequence(startFen, pvUci, 6);
    if (steps.length === 0) return;
    setIsAutoPlaying(false);
    setVariationFens(null);
    setRetryState(null);
    setInspectorTab('coach');
    setCoachViewMode('review');
    playChessSound('move', settings.soundEnabled);
    setFollowUpState({
      title,
      steps,
      stepIndex: 0,
      autoPlaying: autoPlay,
      resumeRetry: preserveRetry ?? null,
    });
  };

  const handlePlayWhyMoveBad = (move: AnalyzedMove, preserveRetry?: RetryState | null) => {
    const refutationTail =
      move.evalAfter.lines[0]?.pvUci ||
      (move.evalAfter.bestMoveUci ? [move.evalAfter.bestMoveUci] : []);
    const fullLine = [move.uci, ...refutationTail];
    handleLaunchFollowUp(`Why ${move.san} is ${move.classification}`, move.fenBefore, fullLine, true, preserveRetry);
  };

  const handlePlayBestContinuation = (move: AnalyzedMove, preserveRetry?: RetryState | null) => {
    const bestLine = move.evalBefore.lines[0]?.pvUci || (move.bestMoveUci ? [move.bestMoveUci] : []);
    const revealedRetry = preserveRetry ? { ...preserveRetry, revealed: true } : null;
    handleLaunchFollowUp(
      `Best Continuation (${move.bestMoveSan})`,
      move.fenBefore,
      bestLine,
      true,
      revealedRetry
    );
  };

  const handleBoardMove = ({ from, to, promotion }: { from: string; to: string; promotion?: PieceSymbol }) => {
    // Handle Retry Move Challenge with live Stockfish verification (<= 25 cp loss accepted)
    if (retryState) {
      if (retryState.revealed || retryState.result?.solved || retryState.isVerifying) {
        return false;
      }
      try {
        const targetMove = retryState.move;
        const chess = new Chess(targetMove.fenBefore);
        const res = chess.move({ from, to, promotion: promotion || 'q' });
        if (!res) return false;
        const attemptUci = `${res.from}${res.to}${res.promotion || ''}`;
        const fenAfterAttempt = chess.fen();

        // Fast-path synchronous checks: exact best move or game mistake
        if (attemptUci === targetMove.bestMoveUci || chess.isCheckmate()) {
          playChessSound('move', settings.soundEnabled);
          const feedback = chess.isCheckmate()
            ? `Checkmate! ${res.san} wins immediately.`
            : `Excellent! ${res.san} is Stockfish's top move (${formatEval(targetMove.evalBefore.scoreCp, targetMove.evalBefore.mateIn)}).`;
          const solvedResult: RetryEvaluationResult = {
            status: 'best',
            feedback,
            solved: true,
            cpLoss: 0,
          };
          setRetriedPlys((prev) => new Set(prev).add(targetMove.ply));
          setRetryState((prev) =>
            prev
              ? {
                  ...prev,
                  revealed: true,
                  isVerifying: false,
                  solvedMoveUci: attemptUci,
                  result: solvedResult,
                }
              : null
          );
          setGuidedReview((prev) => {
            if (!prev) return null;
            if (prev.activeDrill) {
              return {
                ...prev,
                activeDrill: {
                  ...prev.activeDrill,
                  solvedPlys: prev.activeDrill.solvedPlys.includes(targetMove.ply)
                    ? prev.activeDrill.solvedPlys
                    : [...prev.activeDrill.solvedPlys, targetMove.ply],
                },
              };
            }
            return {
              ...prev,
              outcomes: { ...prev.outcomes, [targetMove.ply]: 'solved' },
            };
          });
          return true;
        }

        if (attemptUci === targetMove.uci) {
          playChessSound('check', settings.soundEnabled);
          setRetryState((prev) =>
            prev
              ? {
                  ...prev,
                  isVerifying: false,
                  result: {
                    status: 'incorrect',
                    feedback: `${res.san} was the move played in the game (${targetMove.classification}, -${targetMove.cpLoss} cp). Try another move or click "Why was my move bad?".`,
                    solved: false,
                    cpLoss: targetMove.cpLoss,
                    refutationPvUci: targetMove.evalAfter.lines[0]?.pvUci,
                  },
                }
              : null
          );
          return false;
        }

        // Verify different legal move with live Stockfish (<= 25 cp loss accepted)
        retryVerifyAbortRef.current?.abort();
        const controller = new AbortController();
        retryVerifyAbortRef.current = controller;

        setRetryState((prev) =>
          prev
            ? {
                ...prev,
                isVerifying: true,
                verifyingSan: res.san,
                result: null,
              }
            : null
        );

        void verifyRetryMoveWithStockfish({
          move: targetMove,
          attemptUci,
          attemptSan: res.san,
          fenAfterAttempt,
          analyzePosition: (opts) => stockfishService.analyzePosition(opts),
          depth: Math.min(16, Math.max(12, depthOverride)),
          signal: controller.signal,
        })
          .then((evaluation) => {
            if (controller.signal.aborted) return;
            playChessSound(evaluation.solved ? 'move' : 'check', settings.soundEnabled);
            if (evaluation.solved) {
              setRetriedPlys((prev) => new Set(prev).add(targetMove.ply));
              setRetryState((prev) =>
                prev && prev.move.ply === targetMove.ply
                  ? {
                      ...prev,
                      revealed: true,
                      isVerifying: false,
                      verifyingSan: undefined,
                      solvedMoveUci: attemptUci,
                      result: evaluation,
                    }
                  : prev
              );
              setGuidedReview((prev) => {
                if (!prev) return null;
                if (prev.activeDrill) {
                  return {
                    ...prev,
                    activeDrill: {
                      ...prev.activeDrill,
                      solvedPlys: prev.activeDrill.solvedPlys.includes(targetMove.ply)
                        ? prev.activeDrill.solvedPlys
                        : [...prev.activeDrill.solvedPlys, targetMove.ply],
                    },
                  };
                }
                return {
                  ...prev,
                  outcomes: { ...prev.outcomes, [targetMove.ply]: 'solved' },
                };
              });
            } else {
              setRetryState((prev) =>
                prev && prev.move.ply === targetMove.ply
                  ? {
                      ...prev,
                      isVerifying: false,
                      verifyingSan: undefined,
                      result: evaluation,
                    }
                  : prev
              );
            }
          })
          .catch((err) => {
            if ((err as Error).name === 'AbortError' || controller.signal.aborted) return;
            setRetryState((prev) =>
              prev && prev.move.ply === targetMove.ply
                ? {
                    ...prev,
                    isVerifying: false,
                    verifyingSan: undefined,
                    result: {
                      status: 'incorrect',
                      feedback: `Could not verify ${res.san} with Stockfish. Please try another move.`,
                      solved: false,
                    },
                  }
                : prev
            );
          });

        return false;
      } catch {
        return false;
      }
    }

    try {
      const chess = new Chess(activeFen);
      const res = chess.move({ from, to, promotion: promotion || 'q' });
      if (!res) return false;

      if (!variationFens && !followUpState && game && currentPly < game.moves.length) {
        const nextGameMove = game.moves[currentPly];
        if (
          nextGameMove.from === res.from &&
          nextGameMove.to === res.to &&
          (!promotion || nextGameMove.uci.endsWith(promotion))
        ) {
          navigateToPly(currentPly + 1);
          return true;
        }
      }

      setFollowUpState(null);
      setIsAutoPlaying(false);
      playChessSound(chess.inCheck() ? 'check' : res.captured ? 'capture' : 'move', settings.soundEnabled);
      const nextEntry = { fen: chess.fen(), san: res.san, from: res.from, to: res.to };
      setVariationFens((prev) => (prev ? [...prev, nextEntry] : [nextEntry]));
      if (!liveEvalEnabled) {
        setVariationEval(null);
      }
      return true;
    } catch {
      return false;
    }
  };

  const handleAnalyzeSinglePosition = async () => {
    singleAbortRef.current?.abort();
    const controller = new AbortController();
    singleAbortRef.current = controller;
    const targetFen = activeFen;

    setEngineError(null);
    setIsEvaluatingPos(true);
    stockfishService.configure({
      threads: settings.threads,
      hashMb: settings.hashSizeMb ?? 32,
    });
    try {
      const result = await stockfishService.analyzePosition({
        fen: targetFen,
        depth: depthOverride,
        multiPV: settings.multiPV,
        signal: controller.signal,
        useCache: true,
        onProgress: (partial) => {
          if (controller.signal.aborted) return;
          const top = partial.lines[0];
          if (!top) return;
          setVariationEval({
            fen: targetFen,
            depth: partial.depth,
            nodes: partial.nodes,
            nps: partial.nps,
            bestMoveUci: top.pvUci[0] || '',
            bestMoveSan: top.pvSan[0] || '',
            scoreCp: top.scoreCp ?? 0,
            mateIn: top.mateIn ?? null,
            wdl: top.wdl,
            lines: partial.lines,
            engineName: stockfishService.getStatus().engineName,
            timestamp: Date.now(),
          });
        },
      });
      if (!controller.signal.aborted) {
        setVariationEval(result);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
        setEngineError(err instanceof Error ? err.message : 'Stockfish analysis failed.');
      }
    } finally {
      if (singleAbortRef.current === controller) {
        singleAbortRef.current = null;
        setIsEvaluatingPos(false);
      }
    }
  };

  const handleStartFullAnalysis = async () => {
    if (!game || abortRef.current) return;
    liveAbortRef.current?.abort();
    setIsAutoPlaying(false);
    setRetryState(null);
    setFollowUpState(null);
    setEngineError(null);
    setInspectorTab('coach');
    setIsAnalyzingGame(true);
    setProgress({
      completedPositions: 0,
      totalPositions: game.moves.length + 1,
      currentPly: 0,
      currentDepth: 0,
      nodes: 0,
      engineName: 'Stockfish 19 WASM',
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { analyzedGame, extractedPuzzles } = await analyzeFullGame({
        game,
        settings,
        depthOverride,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      if (controller.signal.aborted) return;
      onGameUpdated(analyzedGame, extractedPuzzles);
      setInspectorTab('coach');
      setCoachViewMode('summary');
    } catch (err) {
      if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
        setEngineError(err instanceof Error ? err.message : 'Stockfish analysis encountered an error.');
      }
    } finally {
      if (abortRef.current === controller) {
        setIsAnalyzingGame(false);
        abortRef.current = null;
      }
    }
  };

  startAnalysisRef.current = handleStartFullAnalysis;

  // Automatically start Stockfish analysis when opening an unanalyzed game for review
  useEffect(() => {
    if (!game || game.analysis || game.moves.length === 0) return;
    const triggerKey = `${game.id}:${reviewRequestToken}`;
    if (autoStartedKeyRef.current === triggerKey) return;
    autoStartedKeyRef.current = triggerKey;
    void startAnalysisRef.current?.();
  }, [game?.id, game?.analysis, game?.moves.length, reviewRequestToken]);

  const handleStopAnalysis = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    stockfishService.stopActiveSearch();
    setIsAnalyzingGame(false);
  };

  const coachTargetMove: AnalyzedMove | null = useMemo(() => {
    if (retryState?.move) return retryState.move;
    if (followUpState?.resumeRetry?.move) return followUpState.resumeRetry.move;
    if (guidedReview?.active && guidedReview.phase === 'stepping') {
      return guidedReview.moments[guidedReview.index] || analyzedMove;
    }
    return analyzedMove;
  }, [retryState?.move, followUpState?.resumeRetry?.move, guidedReview, analyzedMove]);

  const handleAskCoach = async (customQ?: string) => {
    if (!coachTargetMove) return;
    coachVoice.unlockAudio();
    const q = (customQ ?? coachQuestion).trim() || undefined;
    const cacheKey = `${coachTargetMove.ply}:${coachLevel}:${preferEngineOnly}:${q || 'default'}`;
    setCoachLoading(true);
    setCoachDrawerOpen(true);
    try {
      const res = await requestCoachExplanation({
        move: coachTargetMove,
        level: coachLevel,
        question: q,
        preferEngineOnly,
      });
      setCoachResponses((prev) => ({ ...prev, [cacheKey]: res }));
      if (!customQ && q) setCoachQuestion('');
      if (autoSpeakRef.current && res.explanation) {
        void coachVoice.speak({
          text: res.explanation,
          mood: getCoachMood(coachTargetMove.classification),
          key: `ai_explain_${coachTargetMove.ply}_${cacheKey}`,
        });
      }
    } finally {
      setCoachLoading(false);
    }
  };

  if (!game) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 rounded-xl border border-[#272f36] bg-[#15191d] px-6 py-12 text-center">
        <Cpu className="mx-auto h-10 w-10 text-[#81b64c]" />
        <div>
          <h2 className="text-xl font-bold text-white">Game Review Studio</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            Import a game from Chess.com, Lichess, or a PGN file—or launch one of the master games below to run a full Stockfish review.
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onGoToImport}
            className="rounded-lg bg-[#81b64c] px-5 py-2.5 text-sm font-extrabold text-[#0b0e10] transition-colors hover:bg-[#91c75a]"
          >
            Import Game (PGN / Username)
          </button>
        </div>

        {onLoadSampleGame && (
          <div className="border-t border-[#272f36] pt-5 text-left">
            <div className="mb-3 text-center text-xs font-semibold text-slate-300">
              Quick-Start Sample Games
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SAMPLE_PGNS.map((sample, idx) => (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => void onLoadSampleGame(idx)}
                  className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3.5 text-left transition-colors hover:border-[#81b64c]"
                >
                  <div className="text-xs font-semibold text-white">{sample.label}</div>
                  <div className="mt-1 text-[11px] text-slate-400">{sample.description}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const currentCoachKey = coachTargetMove
    ? `${coachTargetMove.ply}:${coachLevel}:${preferEngineOnly}:${coachQuestion.trim() || 'default'}`
    : '';
  const activeCoachResponse = coachTargetMove
    ? coachResponses[currentCoachKey] ||
      Object.entries(coachResponses)
        .reverse()
        .find(([k]) => k.startsWith(`${coachTargetMove.ply}:${coachLevel}:${preferEngineOnly}:`))?.[1]
    : undefined;

  const topColor: PieceColor = orientation === 'w' ? 'b' : 'w';
  const bottomColor: PieceColor = orientation;
  const topPlayer = orientation === 'w' ? game.headers.black : game.headers.white;
  const topElo = orientation === 'w' ? game.headers.blackElo : game.headers.whiteElo;
  const bottomPlayer = orientation === 'w' ? game.headers.white : game.headers.black;
  const bottomElo = orientation === 'w' ? game.headers.whiteElo : game.headers.blackElo;

  const topCaptured = topColor === 'w' ? capturedInfo.capturedByWhite : capturedInfo.capturedByBlack;
  const bottomCaptured = bottomColor === 'w' ? capturedInfo.capturedByWhite : capturedInfo.capturedByBlack;
  const topAdv =
    topColor === 'w'
      ? Math.max(0, capturedInfo.materialDiff)
      : Math.max(0, -capturedInfo.materialDiff);
  const bottomAdv =
    bottomColor === 'w'
      ? Math.max(0, capturedInfo.materialDiff)
      : Math.max(0, -capturedInfo.materialDiff);

  const canRetryCurrent = Boolean(analyzedMove && isRetryableClassification(analyzedMove.classification));
  const bestFollowUpSteps = analyzedMove?.evalBefore.lines[0]?.pvUci || [];
  const refutationSteps = analyzedMove?.evalAfter.lines[0]?.pvUci || [];

  return (
    <div className="space-y-4">
      {/* Top Review Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272f36] bg-[#15191d] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
            <span className="truncate">{game.headers.white}</span>
            <span className="text-slate-500">vs</span>
            <span className="truncate">{game.headers.black}</span>
            <span className="font-mono text-xs text-emerald-400">{game.headers.result}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
            <span>{openingInfo ? `${openingInfo.eco} · ${openingInfo.name}` : game.headers.event}</span>
            <span className="whitespace-nowrap">
              {game.headers.date}
              {game.headers.termination ? ` · ${game.headers.termination}` : ''}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {games && games.length > 1 && onSelectGame && (
            <select
              aria-label="Switch active game"
              value={game.id}
              onChange={(e) => onSelectGame(e.target.value)}
              className="max-w-[200px] truncate rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.headers.white} vs {g.headers.black} ({g.headers.result})
                </option>
              ))}
            </select>
          )}

          <div className="flex flex-nowrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-300">
              <span>Depth</span>
              <select
                value={depthOverride}
                disabled={isAnalyzingGame}
                onChange={(e) => setDepthOverride(Number(e.target.value))}
                aria-label="Stockfish analysis depth"
                className="rounded-md border border-[#2c353d] bg-[#0e1113] px-2 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value={12}>12 (Ultra Fast)</option>
                <option value={14}>14 (Fast)</option>
                <option value={16}>16 (Balanced)</option>
                <option value={18}>18 (Deep)</option>
                <option value={22}>22 (Deep+)</option>
                <option value={25}>25 (Master)</option>
                <option value={28}>28 (Max)</option>
              </select>
            </label>

            {isAnalyzingGame ? (
              <button
                type="button"
                onClick={handleStopAnalysis}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-red-600/90 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-500"
              >
                <StopIcon className="h-3.5 w-3.5" />
                Stop Review
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartFullAnalysis}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#81b64c] px-3.5 py-2 text-xs font-extrabold text-[#0b0e10] transition-colors hover:bg-[#91c75a]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {game.analysis ? 'Re-Analyze Game' : 'Run Game Review'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Progress / Engine Error */}
      {isAnalyzingGame && progress && (
        <div className="rounded-xl border border-emerald-500/30 bg-[#15191d] px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-emerald-300">
              Analyzing with {progress.engineName} · Position {progress.completedPositions} / {progress.totalPositions}
              {progress.liveScoreCp !== undefined && (
                <span className="ml-2 font-mono text-white">
                  ({formatEval(progress.liveScoreCp, progress.liveMateIn ?? null)})
                </span>
              )}
            </span>
            <span className="font-mono text-slate-400 tabular-nums">
              Depth {progress.currentDepth} · {progress.nodes.toLocaleString()} nodes
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#0e1113]">
            <div
              className="h-full bg-[#81b64c] transition-all duration-200"
              style={{
                width: `${Math.round((progress.completedPositions / Math.max(1, progress.totalPositions)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {engineError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <div>
            <p className="font-semibold">Engine Error</p>
            <p className="mt-0.5 text-red-300">{engineError}</p>
          </div>
        </div>
      )}

      {/* Main Split Workspace: LEFT (Board + Eval + Controls) & RIGHT (Unified Review Inspector) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN */}
        <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-2.5 lg:col-span-6 lg:max-w-none">
          {/* Top Player Strip with Captured Pieces */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#272f36] bg-[#15191d] px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 font-medium text-white">
              <span
                className={`h-3 w-3 shrink-0 rounded-sm border border-slate-500 ${
                  topColor === 'b' ? 'bg-[#1b2026]' : 'bg-slate-100'
                }`}
              />
              <span className="truncate">{topPlayer}</span>
              {topElo && <span className="font-mono text-slate-400 tabular-nums">({topElo})</span>}
            </div>
            <CapturedPiecesStrip
              pieces={topCaptured}
              capturedColor={topColor === 'w' ? 'b' : 'w'}
              advantage={topAdv}
              pieceStyle={settings.pieceStyle}
            />
          </div>

          {/* Eval Bar + Chessboard */}
          <div className="flex items-stretch gap-2 sm:gap-2.5">
            <EvalBar
              scoreCpWhite={retryState && !retryState.revealed ? 0 : activeEvaluation?.scoreCp ?? 0}
              mateInWhite={retryState && !retryState.revealed ? null : activeEvaluation?.mateIn ?? null}
              wdlWhite={retryState && !retryState.revealed ? undefined : activeEvaluation?.wdl}
              masked={Boolean(retryState && !retryState.revealed)}
              orientation={orientation}
              heightClass="min-h-[220px] sm:min-h-[260px]"
              isLive={isAnalyzingGame || isEvaluatingPos || Boolean(retryState?.isVerifying)}
            />
            <div className="min-w-0 flex-1">
              <Chessboard
                fen={activeFen}
                orientation={orientation}
                interactive={!retryState?.isVerifying && guidedReview?.phase !== 'summary'}
                showCoordinates={settings.showCoordinates}
                theme={settings.boardTheme}
                pieceStyle={settings.pieceStyle}
                lastMove={activeLastMove}
                arrows={boardArrows}
                highlightSquares={highlightSquares}
                badge={
                  displayedAnalyzedMove
                    ? { square: displayedAnalyzedMove.to, classification: displayedAnalyzedMove.classification }
                    : null
                }
                onMove={handleBoardMove}
              />
            </div>
          </div>

          {/* Bottom Player Strip with Captured Pieces */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#272f36] bg-[#15191d] px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 font-medium text-white">
              <span
                className={`h-3 w-3 shrink-0 rounded-sm border border-slate-500 ${
                  bottomColor === 'b' ? 'bg-[#1b2026]' : 'bg-slate-100'
                }`}
              />
              <span className="truncate">{bottomPlayer}</span>
              {bottomElo && <span className="font-mono text-slate-400 tabular-nums">({bottomElo})</span>}
            </div>
            <CapturedPiecesStrip
              pieces={bottomCaptured}
              capturedColor={bottomColor === 'w' ? 'b' : 'w'}
              advantage={bottomAdv}
              pieceStyle={settings.pieceStyle}
            />
          </div>

          {/* Navigation & Board Controls */}
          <div className="space-y-2 rounded-xl border border-[#272f36] bg-[#15191d] px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Go to start position"
                  onClick={() => navigateToPly(0)}
                  disabled={Boolean(retryState || followUpState) || (currentPly === 0 && !variationFens)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md p-2 text-slate-300 hover:bg-[#1f262d] hover:text-white disabled:opacity-35"
                >
                  <ChevronFirst className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Previous move"
                  onClick={() => {
                    if (followUpState) {
                      setFollowUpState((prev) =>
                        prev ? { ...prev, autoPlaying: false, stepIndex: Math.max(0, prev.stepIndex - 1) } : null
                      );
                    } else if (variationFens && variationFens.length > 0) {
                      setVariationFens((prev) => (prev && prev.length > 1 ? prev.slice(0, -1) : null));
                      if (!liveEvalEnabled) setVariationEval(null);
                    } else {
                      navigateToPly(currentPly - 1);
                    }
                  }}
                  disabled={Boolean(retryState) || (followUpState ? followUpState.stepIndex === 0 : currentPly === 0 && !variationFens)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md p-2 text-slate-300 hover:bg-[#1f262d] hover:text-white disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={isAutoPlaying ? 'Pause auto-replay' : 'Auto-replay game'}
                  onClick={() => setIsAutoPlaying((v) => !v)}
                  disabled={Boolean(retryState || followUpState || variationFens) || game.moves.length === 0}
                  className={`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md p-2 transition-colors disabled:opacity-35 ${
                    isAutoPlaying
                      ? 'bg-[#81b64c]/20 text-[#81b64c]'
                      : 'text-slate-300 hover:bg-[#1f262d] hover:text-white'
                  }`}
                >
                  {isAutoPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  aria-label="Next move"
                  onClick={() => {
                    if (followUpState) {
                      setFollowUpState((prev) =>
                        prev
                          ? { ...prev, autoPlaying: false, stepIndex: Math.min(prev.steps.length - 1, prev.stepIndex + 1) }
                          : null
                      );
                    } else {
                      navigateToPly(currentPly + 1);
                    }
                  }}
                  disabled={
                    Boolean(retryState || variationFens) ||
                    (followUpState ? followUpState.stepIndex >= followUpState.steps.length - 1 : currentPly >= game.moves.length)
                  }
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md p-2 text-slate-300 hover:bg-[#1f262d] hover:text-white disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Go to final move"
                  onClick={() => navigateToPly(game.moves.length)}
                  disabled={Boolean(retryState || followUpState || variationFens) || currentPly >= game.moves.length}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md p-2 text-slate-300 hover:bg-[#1f262d] hover:text-white disabled:opacity-35"
                >
                  <ChevronLast className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                aria-label="Flip board"
                onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Flip
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#21282f] pt-2">
              <div className="flex items-center gap-1.5">
                {variationFens && (
                  <button
                    type="button"
                    onClick={() => {
                      setVariationFens(null);
                      if (!liveEvalEnabled) setVariationEval(null);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Exit Variation
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLiveEvalEnabled((v) => !v)}
                  className={`shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    liveEvalEnabled
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#2c353d] bg-[#0e1113] text-slate-400'
                  }`}
                >
                  Live Eval {liveEvalEnabled ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowArrows((s) => !s)}
                  className={`shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    showArrows
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#2c353d] bg-[#0e1113] text-slate-400'
                  }`}
                >
                  Arrows {showArrows ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {onChangeBoardTheme && (
                  <select
                    aria-label="Board theme"
                    value={settings.boardTheme}
                    onChange={(e) => onChangeBoardTheme(e.target.value as BoardThemeId)}
                    className="max-w-[145px] shrink-0 rounded-md border border-[#2c353d] bg-[#0e1113] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 focus:border-emerald-500 focus:outline-none"
                  >
                    {BOARD_THEME_LIST.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                )}
                {onChangePieceStyle && (
                  <select
                    aria-label="Chess piece style"
                    value={settings.pieceStyle}
                    onChange={(e) => onChangePieceStyle(e.target.value as PieceStyleId)}
                    className="max-w-[135px] shrink-0 rounded-md border border-[#2c353d] bg-[#0e1113] px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="neo">Neo Pieces</option>
                    <option value="cburnett">Cburnett (Lichess)</option>
                    <option value="merida">Merida (Tournament)</option>
                    <option value="chessnut">Chessnut (Modern)</option>
                    <option value="classic">Classic Pieces</option>
                    <option value="minimal">Minimal Pieces</option>
                  </select>
                )}
              </div>
            </div>
          </div>

          {/* Mobile-only horizontal move strip directly below board controls */}
          {game.moves.length > 0 && !retryState && (
            <div className="lg:hidden">
              <ReviewMoveList
                variant="strip"
                moves={game.moves}
                analyzedMoves={game.analysis?.moves}
                currentPly={currentPly}
                isInVariation={Boolean(variationFens)}
                onSelectPly={(ply) => navigateToPly(ply)}
              />
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Unified Chess.com + Chessigma Review Panel */}
        <div className="flex min-w-0 flex-col gap-3.5 lg:col-span-6">
          {/* Compact Accuracy Summary Strip (hidden on Report card to avoid duplication) */}
          {game.analysis && !(inspectorTab === 'coach' && coachViewMode === 'summary') && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#272f36] bg-[#15191d] p-3">
              <div className="flex items-center justify-between border-r border-[#272f36] pr-3">
                <div>
                  <div className="text-xs text-slate-400">White Accuracy</div>
                  <div className="mt-0.5 font-mono text-xl font-bold text-white tabular-nums">
                    {game.analysis.whiteAccuracy}%
                  </div>
                </div>
                <div className="text-right font-mono text-xs text-slate-400 tabular-nums">
                  <div>{game.analysis.whiteAcpl} ACPL</div>
                  <div className="text-red-400">{game.analysis.counts.white.Blunder} blunders</div>
                </div>
              </div>
              <div className="flex items-center justify-between pl-1">
                <div>
                  <div className="text-xs text-slate-400">Black Accuracy</div>
                  <div className="mt-0.5 font-mono text-xl font-bold text-white tabular-nums">
                    {game.analysis.blackAccuracy}%
                  </div>
                </div>
                <div className="text-right font-mono text-xs text-slate-400 tabular-nums">
                  <div>{game.analysis.blackAcpl} ACPL</div>
                  <div className="text-red-400">{game.analysis.counts.black.Blunder} blunders</div>
                </div>
              </div>
            </div>
          )}

          {/* Inspector Card */}
          <div className="flex flex-1 flex-col rounded-xl border border-[#272f36] bg-[#15191d]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272f36] px-2.5 sm:px-3 pt-2">
              <div className="flex items-center overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setInspectorTab('coach')}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 sm:px-3 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    inspectorTab === 'coach'
                      ? 'border-[#81b64c] text-[#81b64c]'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Game Review
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab('engine')}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 sm:px-3 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    inspectorTab === 'engine'
                      ? 'border-[#81b64c] text-[#81b64c]'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  Stockfish Lines
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab('opening')}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 sm:px-3 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    inspectorTab === 'opening'
                      ? 'border-[#81b64c] text-[#81b64c]'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Opening Theory
                </button>
              </div>

              {/* Sub-mode switch when analyzed */}
              {game.analysis && inspectorTab === 'coach' && !isAnalyzingGame && (
                <div className="mb-1.5 inline-flex rounded-md border border-[#272f36] bg-[#0e1113] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      retryVerifyAbortRef.current?.abort();
                      setRetryState(null);
                      setFollowUpState(null);
                      setGuidedReview(null);
                      setCoachViewMode('summary');
                    }}
                    className={`rounded px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                      coachViewMode === 'summary' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoachViewMode('review')}
                    className={`rounded px-2.5 py-1 font-semibold transition-colors whitespace-nowrap ${
                      coachViewMode === 'review' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Moves
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 space-y-4 p-4">
              {inspectorTab === 'coach' && (
                <>
                  {variationFens ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        <span>
                          Variation: <span className="font-mono font-semibold">{variationFens.map((v) => v.san).join(' ')}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setVariationFens(null);
                            if (!liveEvalEnabled) setVariationEval(null);
                          }}
                          className="font-semibold text-amber-100 underline"
                        >
                          Back to game
                        </button>
                      </div>
                      {variationEval && (
                        <div className="flex items-center gap-3">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[#2f3942] bg-[#1b2228]">
                            <CoachAvatarSvg mood="thinking" className="h-full w-full" />
                          </div>
                          <div className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-2.5 text-xs font-semibold leading-snug text-[#111827]">
                            <span
                              aria-hidden="true"
                              className="absolute top-1/2 -left-1.5 h-3 w-3 -translate-y-1/2 rotate-45 bg-slate-100"
                            />
                            <p className="relative z-10">{describeLiveEvalPosition(variationEval)}</p>
                          </div>
                        </div>
                      )}
                      {variationEval && (
                        <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-xs">
                          <div className="flex items-center justify-between text-slate-300">
                            <span>
                              Live Eval:{' '}
                              <strong className="font-mono text-white">
                                {formatEval(variationEval.scoreCp, variationEval.mateIn)}
                              </strong>
                            </span>
                            <span className="font-mono text-slate-400">
                              Depth {variationEval.depth}
                              {isEvaluatingPos ? ' · Searching...' : ''}
                            </span>
                          </div>
                          <div className="mt-2 font-mono text-emerald-300">
                            Best: {variationEval.lines[0]?.pvSan.slice(0, 6).join(' ') || variationEval.bestMoveSan}
                          </div>
                        </div>
                      )}
                      {(!liveEvalEnabled || depthOverride > 16) && (
                        <button
                          type="button"
                          onClick={handleAnalyzeSinglePosition}
                          disabled={isEvaluatingPos}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#2c353d] bg-[#0e1113] px-4 py-2 text-xs font-semibold text-emerald-300 hover:border-emerald-500 disabled:opacity-50"
                        >
                          <Cpu className="h-3.5 w-3.5" />
                          {isEvaluatingPos ? 'Calculating with Stockfish...' : `Analyze to Depth ${depthOverride}`}
                        </button>
                      )}
                    </div>
                  ) : isAnalyzingGame && progress ? (
                    <div className="space-y-4" data-testid="live-coach-analysis">
                      <div className="flex items-start gap-3">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#2f3942] bg-[#1b2228] shadow">
                          <CoachAvatarSvg
                            mood={
                              progress.latestAnalyzedMove
                                ? getCoachMood(progress.latestAnalyzedMove.classification)
                                : 'thinking'
                            }
                            className="h-full w-full"
                          />
                        </div>
                        <div
                          data-testid="live-coach-speech"
                          className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-3 text-xs leading-snug text-[#111827] shadow-sm"
                        >
                          <span
                            aria-hidden="true"
                            className="absolute top-4 -left-1.5 h-3 w-3 rotate-45 bg-slate-100"
                          />
                          <div className="relative z-10 space-y-1.5">
                            {progress.latestAnalyzedMove ? (
                              <>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-sm font-extrabold text-[#0b0e10]">
                                    {progress.latestAnalyzedMove.moveNumber}
                                    {progress.latestAnalyzedMove.color === 'w' ? '.' : '...'}{' '}
                                    {progress.latestAnalyzedMove.san}
                                  </span>
                                  <ClassificationCircleIcon
                                    classification={progress.latestAnalyzedMove.classification}
                                    size="sm"
                                  />
                                  <span className="font-bold text-[#111827]">
                                    {progress.latestAnalyzedMove.classification}
                                  </span>
                                </div>
                                <p className="font-medium text-slate-800">
                                  {progress.latestAnalyzedMove.shortExplanation}
                                </p>
                              </>
                            ) : (
                              <p className="font-semibold text-[#111827]">
                                Evaluating the opening position with Stockfish (depth {progress.currentDepth},{' '}
                                {progress.nodes.toLocaleString()} nodes)...
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {progress.liveCounts && (
                        <div className="space-y-2.5 rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                          <div className="grid grid-cols-2 gap-2 text-center text-xs">
                            <div className="rounded-md bg-slate-100 px-2 py-1.5 font-mono font-extrabold text-[#111827] tabular-nums">
                              White {progress.liveWhiteAccuracy ?? 100}%
                            </div>
                            <div className="rounded-md border border-[#323b44] bg-[#22282f] px-2 py-1.5 font-mono font-extrabold text-white tabular-nums">
                              Black {progress.liveBlackAccuracy ?? 100}%
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                            {CLASSIFICATION_DISPLAY_ORDER.map((row) => {
                              const wCount = progress.liveCounts!.white[row.key] || 0;
                              const bCount = progress.liveCounts!.black[row.key] || 0;
                              if (wCount === 0 && bCount === 0) return null;
                              return (
                                <div key={row.key} className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-slate-300">
                                    <ClassificationCircleIcon classification={row.key} size="sm" />
                                    {row.label}
                                  </span>
                                  <span className="font-mono font-semibold text-white tabular-nums">
                                    {wCount} / {bCount}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : !game.analysis ? (
                    <div className="space-y-4 py-1">
                      <div className="flex items-start gap-3">
                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#2f3942] bg-[#1b2228] shadow">
                          <CoachAvatarSvg mood={variationEval ? 'neutral' : 'thinking'} className="h-full w-full" />
                        </div>
                        <div className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-2.5 text-xs font-semibold leading-snug text-[#111827] shadow-sm">
                          <span
                            aria-hidden="true"
                            className="absolute top-4 -left-1.5 h-3 w-3 rotate-45 bg-slate-100"
                          />
                          <p className="relative z-10">
                            {variationEval
                              ? describeLiveEvalPosition(variationEval)
                              : 'Click Run Game Review above for full accuracy scores, move classifications, Retry challenges, and follow-up lines!'}
                          </p>
                        </div>
                      </div>

                      {variationEval && (
                        <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-xs">
                          <div className="flex items-center justify-between text-slate-300">
                            <span>
                              Live Position Eval:{' '}
                              <strong className="font-mono text-white">
                                {formatEval(variationEval.scoreCp, variationEval.mateIn)}
                              </strong>
                            </span>
                            <span className="font-mono text-slate-400">
                              Depth {variationEval.depth}
                              {isEvaluatingPos ? ' · Searching...' : ''}
                            </span>
                          </div>
                          <div className="mt-1.5 font-mono text-emerald-300">
                            Best: {variationEval.lines[0]?.pvSan.slice(0, 6).join(' ') || variationEval.bestMoveSan}
                          </div>
                        </div>
                      )}

                      <ReviewMoveList
                        moves={game.moves}
                        currentPly={currentPly}
                        isInVariation={Boolean(variationFens)}
                        maxHeightClass="max-h-60"
                        onSelectPly={(ply) => navigateToPly(ply)}
                      />
                    </div>
                  ) : coachViewMode === 'summary' ? (
                    <GameReportCard
                      game={game}
                      analysis={game.analysis}
                      currentPly={currentPly}
                      retriedCount={retriedPlys.size}
                      totalRetryableCount={totalRetryableCount}
                      onSelectPly={(ply) => navigateToPly(ply)}
                      onStartReview={handleStartGuidedReview}
                    />
                  ) : (
                    <div className="space-y-4">
                      {/* Review Stepper Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              retryVerifyAbortRef.current?.abort();
                              setRetryState(null);
                              setFollowUpState(null);
                              setGuidedReview(null);
                              setCoachViewMode('summary');
                            }}
                            className="shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:border-[#81b64c] hover:text-white"
                          >
                            ← Report
                          </button>
                          {!guidedReview?.active && (
                            <button
                              type="button"
                              onClick={handleStartGuidedReview}
                              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#81b64c] px-2.5 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              Start Review
                            </button>
                          )}
                        </div>

                        {guidedReview?.active ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {guidedReview.phase === 'stepping' && guidedReview.moments.length > 0 && (
                              <span className="font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                                Moment {guidedReview.index + 1} / {guidedReview.moments.length}
                              </span>
                            )}
                            {guidedReview.phase === 'stepping' && guidedReview.index > 0 && (
                              <button
                                type="button"
                                onClick={() => handleAdvanceGuidedMoment(-1)}
                                className="shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500"
                              >
                                ← Prev Moment
                              </button>
                            )}
                            {guidedReview.phase === 'stepping' && (
                              <button
                                type="button"
                                onClick={() => handleAdvanceGuidedMoment(1)}
                                className="shrink-0 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                              >
                                {guidedReview.index + 1 >= guidedReview.moments.length
                                  ? 'Finish Review →'
                                  : 'Next Moment →'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                retryVerifyAbortRef.current?.abort();
                                setRetryState(null);
                                setFollowUpState(null);
                                setGuidedReview(null);
                              }}
                              className="shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-white"
                            >
                              Exit Review
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            {getNextKeyMomentPly(game.analysis.moves, currentPly) !== null && (
                              <button
                                type="button"
                                onClick={() =>
                                  navigateToPly(
                                    getNextKeyMomentPly(game.analysis!.moves, currentPly) ?? currentPly
                                  )
                                }
                                className="shrink-0 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                              >
                                Next Key Moment
                              </button>
                            )}
                            {currentPly < game.moves.length && (
                              <button
                                type="button"
                                onClick={() => navigateToPly(currentPly + 1)}
                                className="shrink-0 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                              >
                                Next Move →
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* ACTIVE SUB-MODE 0: GUIDED REVIEW SUMMARY & WEAKNESS DRILLS (unless drill is active in retryState/followUpState) */}
                      {guidedReview?.active &&
                      guidedReview.phase === 'summary' &&
                      !retryState &&
                      !followUpState ? (
                        <div className="space-y-4" data-testid="guided-review-summary">
                          {(() => {
                            const mistakeMoments = guidedReview.moments.filter((m) =>
                              isMistakeReviewClassification(m.classification)
                            );
                            const solvedCount = mistakeMoments.filter(
                              (m) => guidedReview.outcomes[m.ply] === 'solved'
                            ).length;
                            const strongMomentsCount = guidedReview.moments.length - mistakeMoments.length;
                            return (
                              <div className="flex items-start gap-3">
                                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#2f3942] bg-[#1b2228] shadow">
                                  <CoachAvatarSvg mood="praise" className="h-full w-full" />
                                </div>
                                <div className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-3 text-xs leading-snug text-[#111827] shadow-sm">
                                  <span
                                    aria-hidden="true"
                                    className="absolute top-4 -left-1.5 h-3 w-3 rotate-45 bg-slate-100"
                                  />
                                  <div className="relative z-10 space-y-1">
                                    <div className="font-extrabold text-[#0b0e10]">
                                      Guided Review Complete
                                    </div>
                                    {guidedReview.moments.length === 0 ? (
                                      <p className="font-medium text-slate-700">
                                        Zero Mistakes, Blunders, or Missed Wins occurred in this game. Focus on the targeted drills below to sharpen your edge.
                                      </p>
                                    ) : (
                                      <p className="font-medium text-slate-700">
                                        Reviewed {guidedReview.moments.length} critical moment
                                        {guidedReview.moments.length === 1 ? '' : 's'}
                                        {mistakeMoments.length > 0
                                          ? ` — solved ${solvedCount} of ${mistakeMoments.length} mistake challenges`
                                          : ''}
                                        {strongMomentsCount > 0
                                          ? ` and ${strongMomentsCount} Brilliant/Great highlight${strongMomentsCount === 1 ? '' : 's'}.`
                                          : '.'}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="space-y-2.5 rounded-xl border border-[#272f36] bg-[#0e1113] p-4">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                                  Top 3 Recurring Weaknesses
                                </h3>
                                <p className="mt-0.5 text-[11px] text-slate-400">
                                  Launch a one-click drill from your mistakes and Stockfish lines.
                                </p>
                              </div>
                              {guidedReview.moments.length > 0 && (
                                <button
                                  type="button"
                                  onClick={handleStartGuidedReview}
                                  className="shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#15191d] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-[#81b64c]"
                                >
                                  Replay Review
                                </button>
                              )}
                            </div>

                            <div className="space-y-2">
                              {topRecurringWeaknesses.map((weakness, wIdx) => (
                                <div
                                  key={weakness.id}
                                  data-testid={`weakness-card-${wIdx}`}
                                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#272f36] bg-[#15191d] px-3.5 py-3"
                                >
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono text-xs font-extrabold text-[#81b64c] tabular-nums">
                                        #{wIdx + 1}
                                      </span>
                                      <span className="text-xs font-bold text-white">{weakness.title}</span>
                                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                        {weakness.categoryLabel}
                                        {weakness.count > 0 ? ` · ${weakness.count}x` : ''}
                                      </span>
                                    </div>
                                    <p className="text-[11px] leading-snug text-slate-400">
                                      {weakness.description}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleStartWeaknessDrill(weakness)}
                                    data-testid={`start-drill-${wIdx}`}
                                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] transition-colors hover:bg-[#91c75a]"
                                  >
                                    <Target className="h-3.5 w-3.5" />
                                    Start Drill ({weakness.drillMoves.length})
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : retryState ? (
                        /* ACTIVE SUB-MODE 1: INTERACTIVE RETRY CHALLENGE (2 Hints + Live Stockfish Verification <=25cp) */
                        (() => {
                          const [hint1Text, hint2Text] = buildRetryHints(retryState.move);
                          const activeDrill = guidedReview?.activeDrill ?? null;
                          const canAdvanceDrill =
                            activeDrill && activeDrill.index + 1 < activeDrill.weakness.drillMoves.length;
                          return (
                            <div
                              className="space-y-3 rounded-xl border border-amber-500/40 bg-[#0e1113] p-4"
                              data-testid="retry-panel"
                            >
                              {activeDrill && (
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272f36] pb-2 text-xs">
                                  <span className="font-bold text-emerald-300">
                                    Drill: {activeDrill.weakness.title}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                    Position {activeDrill.index + 1} / {activeDrill.weakness.drillMoves.length}
                                  </span>
                                </div>
                              )}

                              <div className="flex items-start gap-3">
                                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[#2f3942] bg-[#1b2228]">
                                  <CoachAvatarSvg
                                    mood={
                                      retryState.isVerifying
                                        ? 'thinking'
                                        : retryState.result?.solved
                                          ? 'praise'
                                          : 'thinking'
                                    }
                                    className="h-full w-full"
                                  />
                                </div>
                                <div className="flex-1 space-y-1 text-xs">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-amber-300">Find a better move</span>
                                    <span className="font-mono text-[11px] text-slate-400">
                                      Move {retryState.move.moveNumber}
                                      {retryState.move.color === 'w' ? '.' : '...'} ·{' '}
                                      {retryState.move.classification}
                                    </span>
                                  </div>
                                  <p className="text-slate-200">
                                    Game move{' '}
                                    <span className="font-mono font-bold text-white">{retryState.move.san}</span>{' '}
                                    was played. Play a stronger move for{' '}
                                    {retryState.move.color === 'w' ? 'White' : 'Black'} (≤ 25 cp loss verified by
                                    live Stockfish).
                                  </p>
                                </div>
                              </div>

                              {retryState.isVerifying && (
                                <div
                                  data-testid="retry-verifying"
                                  className="flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-200"
                                >
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                  <span>
                                    Verifying <span className="font-mono font-bold">{retryState.verifyingSan}</span>{' '}
                                    with live Stockfish...
                                  </span>
                                </div>
                              )}

                              {retryState.hintsUsed >= 1 && !retryState.revealed && (
                                <div
                                  data-testid="retry-hint-box"
                                  className="space-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
                                >
                                  <div>
                                    <strong className="text-amber-300">Hint 1: </strong>
                                    {hint1Text}
                                  </div>
                                  {retryState.hintsUsed >= 2 && (
                                    <div>
                                      <strong className="text-amber-300">Hint 2: </strong>
                                      {hint2Text}
                                    </div>
                                  )}
                                </div>
                              )}

                              {retryState.result && (
                                <div
                                  data-testid="retry-feedback"
                                  className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                                    retryState.result.solved
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                                      : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                                  }`}
                                >
                                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                                  <span>{retryState.result.feedback}</span>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5">
                                {!retryState.revealed && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={retryState.hintsUsed >= 2 || Boolean(retryState.isVerifying)}
                                      onClick={() =>
                                        setRetryState((prev) =>
                                          prev ? { ...prev, hintsUsed: Math.min(2, prev.hintsUsed + 1) } : null
                                        )
                                      }
                                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#161c22] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-amber-400 disabled:opacity-45"
                                    >
                                      <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                                      Hint ({retryState.hintsUsed}/2)
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(retryState.isVerifying)}
                                      onClick={() => {
                                        const m = retryState.move;
                                        setRetriedPlys((prev) => new Set(prev).add(m.ply));
                                        setRetryState((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                revealed: true,
                                                solvedMoveUci: m.bestMoveUci,
                                                result: {
                                                  status: 'best',
                                                  solved: true,
                                                  cpLoss: 0,
                                                  feedback: `Best move was ${m.bestMoveSan} (${m.suggestedImprovement}).`,
                                                },
                                              }
                                            : null
                                        );
                                        setGuidedReview((prev) =>
                                          prev && !prev.activeDrill
                                            ? {
                                                ...prev,
                                                outcomes: {
                                                  ...prev.outcomes,
                                                  [m.ply]: prev.outcomes[m.ply] === 'solved' ? 'solved' : 'revealed',
                                                },
                                              }
                                            : prev
                                        );
                                      }}
                                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#161c22] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-emerald-500 disabled:opacity-45"
                                    >
                                      <Eye className="h-3.5 w-3.5 text-emerald-400" />
                                      Show Answer
                                    </button>
                                  </>
                                )}

                                <button
                                  type="button"
                                  disabled={Boolean(retryState.isVerifying)}
                                  onClick={() => handlePlayWhyMoveBad(retryState.move, retryState)}
                                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-45"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  Why was my move bad?
                                </button>

                                <button
                                  type="button"
                                  disabled={Boolean(retryState.isVerifying)}
                                  onClick={() => handlePlayBestContinuation(retryState.move, retryState)}
                                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-45"
                                >
                                  <FastForward className="h-3.5 w-3.5" />
                                  Show best continuation
                                </button>

                                {retryState.revealed && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!coachDrawerOpen && !activeCoachResponse) {
                                        void handleAskCoach();
                                      } else {
                                        setCoachDrawerOpen((v) => !v);
                                      }
                                    }}
                                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                                  >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    {coachDrawerOpen ? 'Hide AI Coach' : 'Ask AI Coach'}
                                  </button>
                                )}

                                {activeDrill ? (
                                  <>
                                    {canAdvanceDrill ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextIdx = activeDrill.index + 1;
                                          const nextMove = activeDrill.weakness.drillMoves[nextIdx];
                                          setCoachDrawerOpen(false);
                                          setGuidedReview((prev) =>
                                            prev && prev.activeDrill
                                              ? {
                                                  ...prev,
                                                  activeDrill: { ...prev.activeDrill, index: nextIdx },
                                                }
                                              : prev
                                          );
                                          setRetryState({
                                            move: nextMove,
                                            hintsUsed: 0,
                                            revealed: false,
                                            isVerifying: false,
                                            result: null,
                                          });
                                        }}
                                        className="ml-auto shrink-0 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                                      >
                                        Next Drill →
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        retryVerifyAbortRef.current?.abort();
                                        setRetryState(null);
                                        setCoachDrawerOpen(false);
                                        setGuidedReview((prev) =>
                                          prev ? { ...prev, phase: 'summary', activeDrill: null } : null
                                        );
                                      }}
                                      className={`${canAdvanceDrill ? '' : 'ml-auto'} shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white`}
                                    >
                                      Back to Summary
                                    </button>
                                  </>
                                ) : guidedReview?.active ? (
                                  retryState.result?.solved && (
                                    <button
                                      type="button"
                                      onClick={() => handleAdvanceGuidedMoment(1)}
                                      className="ml-auto shrink-0 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                                    >
                                      {guidedReview.index + 1 >= guidedReview.moments.length
                                        ? 'Finish Review →'
                                        : 'Next Moment →'}
                                    </button>
                                  )
                                ) : (
                                  <>
                                    {retryState.result?.solved &&
                                      getNextKeyMomentPly(game.analysis.moves, retryState.move.ply) !== null && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            navigateToPly(
                                              getNextKeyMomentPly(game.analysis!.moves, retryState.move.ply) ??
                                                retryState.move.ply
                                            )
                                          }
                                          className="shrink-0 whitespace-nowrap rounded-md bg-[#81b64c] px-3 py-1.5 text-xs font-extrabold text-[#0b0e10] hover:bg-[#91c75a]"
                                        >
                                          Next Key Moment →
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        retryVerifyAbortRef.current?.abort();
                                        setRetryState(null);
                                      }}
                                      className="ml-auto shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-white"
                                    >
                                      Back to Review
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })()
                      ) : followUpState ? (
                        /* ACTIVE SUB-MODE 2: FOLLOW-UP / REFUTATION SEQUENCE PLAYER */
                        <div
                          className="space-y-3 rounded-xl border border-sky-500/40 bg-[#0e1113] p-4"
                          data-testid="followup-panel"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold text-sky-300">{followUpState.title}</div>
                              <div className="text-[11px] text-slate-400">
                                Step {followUpState.stepIndex + 1} of {followUpState.steps.length} along Stockfish line
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const resume = followUpState.resumeRetry;
                                setFollowUpState(null);
                                if (resume) {
                                  setRetryState(resume);
                                }
                              }}
                              className="shrink-0 whitespace-nowrap rounded-md border border-[#2c353d] px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white"
                            >
                              {followUpState.resumeRetry ? 'Back to Challenge' : 'Exit Follow-up'}
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {followUpState.steps.map((step, idx) => (
                              <button
                                key={`${step.uci}_${idx}`}
                                type="button"
                                onClick={() => {
                                  playChessSound('move', settings.soundEnabled);
                                  setFollowUpState((prev) =>
                                    prev ? { ...prev, autoPlaying: false, stepIndex: idx } : null
                                  );
                                }}
                                className={`rounded px-2 py-1 font-mono text-xs transition-colors ${
                                  idx === followUpState.stepIndex
                                    ? 'bg-sky-500 font-bold text-[#0b0e10]'
                                    : 'border border-[#272f36] bg-[#15191d] text-slate-300 hover:border-sky-500/50'
                                }`}
                              >
                                {step.moveNumber}
                                {step.color === 'w' ? '.' : '...'} {step.san}
                              </button>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={followUpState.stepIndex === 0}
                              onClick={() =>
                                setFollowUpState((prev) =>
                                  prev ? { ...prev, autoPlaying: false, stepIndex: Math.max(0, prev.stepIndex - 1) } : null
                                )
                              }
                              className="rounded-md border border-[#2c353d] bg-[#15191d] px-2.5 py-1 text-xs text-slate-200 disabled:opacity-35"
                            >
                              ← Step Back
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setFollowUpState((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        stepIndex: prev.stepIndex >= prev.steps.length - 1 ? 0 : prev.stepIndex,
                                        autoPlaying: !prev.autoPlaying,
                                      }
                                    : null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md bg-sky-500/20 px-3 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
                            >
                              {followUpState.autoPlaying ? (
                                <>
                                  <Pause className="h-3 w-3" /> Pause
                                </>
                              ) : (
                                <>
                                  <Play className="h-3 w-3" /> Play Line
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={followUpState.stepIndex >= followUpState.steps.length - 1}
                              onClick={() => {
                                playChessSound('move', settings.soundEnabled);
                                setFollowUpState((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        autoPlaying: false,
                                        stepIndex: Math.min(prev.steps.length - 1, prev.stepIndex + 1),
                                      }
                                    : null
                                );
                              }}
                              className="rounded-md border border-[#2c353d] bg-[#15191d] px-2.5 py-1 text-xs text-slate-200 disabled:opacity-35"
                            >
                              Step Forward →
                            </button>
                          </div>
                        </div>
                      ) : !analyzedMove ? (
                        <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-4 text-center text-xs text-slate-400">
                          Starting position. Select any move below or click Next Move to step through the review.
                        </div>
                      ) : (
                        /* STANDARD MOVE REVIEW COACH CARD (including Brilliant/Great critical highlights) */
                        <div className="space-y-3">
                          {(() => {
                            const moveVoiceKey = `review_move_${game.id}_${analyzedMove.ply}`;
                            const moveNarrationText = buildMoveNarrationText(analyzedMove);
                            const moveMood = getCoachMood(analyzedMove.classification);
                            const isSpeakingMove =
                              coachVoice.isSpeaking &&
                              (coachVoice.activeKey === moveVoiceKey ||
                                Boolean(coachVoice.activeKey?.startsWith(`ai_explain_${analyzedMove.ply}_`)));
                            const isLoadingMove =
                              coachVoice.isLoading && coachVoice.activeKey === moveVoiceKey;

                            return (
                              <>
                                <div className="flex items-start gap-3">
                                  <div
                                    className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border bg-[#1b2228] shadow transition-colors ${
                                      isSpeakingMove
                                        ? 'border-emerald-400 ring-2 ring-emerald-500/30'
                                        : 'border-[#2f3942]'
                                    }`}
                                  >
                                    <CoachAvatarSvg
                                      mood={moveMood}
                                      isSpeaking={isSpeakingMove}
                                      speechLevel={isSpeakingMove ? coachVoice.speechLevel : 0}
                                      gaze={isSpeakingMove ? 'user' : 'auto'}
                                      className="h-full w-full"
                                    />
                                  </div>
                                  <div className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-3 text-xs leading-snug text-[#111827] shadow-sm">
                                    <span
                                      aria-hidden="true"
                                      className="absolute top-4 -left-1.5 h-3 w-3 rotate-45 bg-slate-100"
                                    />
                                    <div className="relative z-10 space-y-1.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                          <span className="font-mono text-base font-extrabold text-[#0b0e10]">
                                            {analyzedMove.moveNumber}
                                            {analyzedMove.color === 'w' ? '.' : '...'} {analyzedMove.san}
                                          </span>
                                          <ClassificationCircleIcon classification={analyzedMove.classification} size="sm" />
                                          <span className="font-bold text-[#111827]">
                                            {analyzedMove.classification === 'Missed Win' ? 'Miss' : analyzedMove.classification}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              coachVoice.unlockAudio();
                                              if (isSpeakingMove || isLoadingMove) {
                                                coachVoice.stop();
                                              } else {
                                                void coachVoice.speak({
                                                  text: moveNarrationText,
                                                  mood: moveMood,
                                                  key: moveVoiceKey,
                                                });
                                              }
                                            }}
                                            aria-label={isSpeakingMove ? 'Stop voice narration' : 'Speak move explanation aloud'}
                                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-200"
                                          >
                                            {isLoadingMove ? (
                                              <Loader2 className="h-3 w-3 animate-spin" />
                                            ) : isSpeakingMove ? (
                                              <StopIcon className="h-3 w-3 text-emerald-600" />
                                            ) : (
                                              <Volume2 className="h-3 w-3 text-emerald-600" />
                                            )}
                                            <span>{isLoadingMove ? 'Loading' : isSpeakingMove ? 'Stop' : 'Speak'}</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              coachVoice.unlockAudio();
                                              coachVoice.setAutoSpeak(!coachVoice.autoSpeak);
                                            }}
                                            title={coachVoice.autoSpeak ? 'Auto-speak enabled' : 'Auto-speak muted'}
                                            aria-label={coachVoice.autoSpeak ? 'Mute automatic narration' : 'Enable automatic narration'}
                                            className={`inline-flex items-center justify-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                                              coachVoice.autoSpeak
                                                ? 'border-emerald-500/40 bg-emerald-100 text-emerald-800'
                                                : 'border-slate-300 bg-white text-slate-500 hover:text-slate-800'
                                            }`}
                                          >
                                            {coachVoice.autoSpeak ? (
                                              <Volume2 className="h-3 w-3" />
                                            ) : (
                                              <VolumeX className="h-3 w-3" />
                                            )}
                                          </button>
                                          <span className="font-mono text-[11px] font-bold text-slate-600 tabular-nums">
                                            {formatEval(analyzedMove.evalAfter.scoreCp, analyzedMove.evalAfter.mateIn)}
                                          </span>
                                        </div>
                                      </div>
                                      <p className="font-medium text-slate-800">{analyzedMove.shortExplanation}</p>
                                      {analyzedMove.bestMoveSan && analyzedMove.bestMoveSan !== analyzedMove.san && (
                                        <p className="rounded-md bg-emerald-100 px-2.5 py-1.5 font-semibold text-emerald-950">
                                          Best move was{' '}
                                          <span className="font-mono font-extrabold">{analyzedMove.bestMoveSan}</span>
                                          {' — '}
                                          {analyzedMove.suggestedImprovement}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                {coachVoice.status === 'error' && coachVoice.error && (
                                  <p className="text-[11px] text-amber-300/90">{coachVoice.error}</p>
                                )}
                              </>
                            );
                          })()}

                          {/* Action Row: Retry Move, Show best continuation, Why was my move bad?, Ask AI Coach */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {canRetryCurrent && (
                              <button
                                type="button"
                                onClick={() => handleStartRetry(analyzedMove)}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-amber-500 px-2.5 py-1.5 text-[11px] font-extrabold text-[#0b0e10] transition-colors hover:bg-amber-400"
                              >
                                <Target className="h-3.5 w-3.5" />
                                {retriedPlys.has(analyzedMove.ply) ? 'Retry Again' : 'Retry Move'}
                              </button>
                            )}
                            {bestFollowUpSteps.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handlePlayBestContinuation(analyzedMove)}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-sky-400 hover:text-white"
                              >
                                <FastForward className="h-3.5 w-3.5 text-sky-400" />
                                Show best continuation
                              </button>
                            )}
                            {canRetryCurrent && refutationSteps.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handlePlayWhyMoveBad(analyzedMove)}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 hover:border-rose-400"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Why was my move bad?
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (!coachDrawerOpen && !activeCoachResponse) {
                                  void handleAskCoach();
                                } else {
                                  setCoachDrawerOpen((v) => !v);
                                }
                              }}
                              className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              {coachDrawerOpen ? 'Hide AI Coach' : 'Ask AI Coach'}
                            </button>
                          </div>

                          {/* Compact Eval & Win% Summary */}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#272f36] bg-[#0e1113] px-3 py-2 font-mono text-xs tabular-nums">
                            <span className="text-slate-400">
                              Eval: {formatEval(analyzedMove.evalBefore.scoreCp, analyzedMove.evalBefore.mateIn)} →{' '}
                              <strong className="text-white">
                                {formatEval(analyzedMove.evalAfter.scoreCp, analyzedMove.evalAfter.mateIn)}
                              </strong>
                            </span>
                            <span className="text-slate-400">
                              Win%: {analyzedMove.winPctBefore.toFixed(0)}% →{' '}
                              <strong className="text-white">{analyzedMove.winPctAfter.toFixed(0)}%</strong>
                            </span>
                            <span className="text-slate-400">
                              CP Loss:{' '}
                              <strong className={analyzedMove.cpLoss > 100 ? 'text-red-400' : 'text-emerald-400'}>
                                {analyzedMove.cpLoss}
                              </strong>
                            </span>
                          </div>

                          {/* Tactical Motifs */}
                          {analyzedMove.tacticalMotifs.length > 0 && (
                            <div className="space-y-1">
                              {analyzedMove.tacticalMotifs.map((m, idx) => (
                                <div
                                  key={`${m.type}_${idx}`}
                                  className="rounded-md border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-xs text-slate-200"
                                >
                                  <span className="font-semibold text-amber-300">{m.type}: </span>
                                  <span>{m.description}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Collapsible AI Coach Q&A Drawer (available in standard review & after Retry/Brilliant moments) */}
                      {coachDrawerOpen && coachTargetMove && (!retryState || retryState.revealed) && (
                        <div className="space-y-3 rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex rounded-md border border-[#2c353d] bg-[#15191d] p-0.5 text-[11px]">
                              {(['beginner', 'intermediate', 'advanced'] as CoachLevel[]).map((lvl) => (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() => setCoachLevel(lvl)}
                                  className={`rounded px-2 py-1 capitalize transition-colors ${
                                    coachLevel === lvl
                                      ? 'bg-emerald-600 font-semibold text-white'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {lvl}
                                </button>
                              ))}
                            </div>
                            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                              <input
                                type="checkbox"
                                checked={preferEngineOnly}
                                onChange={(e) => setPreferEngineOnly(e.target.checked)}
                                className="accent-emerald-500"
                              />
                              Engine-only
                            </label>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {QUICK_QUESTIONS.slice(0, 3).map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => handleAskCoach(q)}
                                disabled={coachLoading}
                                className="rounded-md border border-[#2c353d] bg-[#15191d] px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-500/60 hover:text-white disabled:opacity-50"
                              >
                                {q}
                              </button>
                            ))}
                          </div>

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAskCoach();
                            }}
                            className="flex gap-2"
                          >
                            <input
                              type="text"
                              value={coachQuestion}
                              onChange={(e) => setCoachQuestion(e.target.value)}
                              placeholder="Ask the coach about this position..."
                              aria-label="Ask the AI chess coach a question"
                              className="flex-1 rounded-lg border border-[#2c353d] bg-[#15191d] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={coachLoading}
                              aria-label="Send question to coach"
                              className="rounded-lg border border-[#2c353d] bg-[#1d242b] px-3 py-1.5 text-slate-200 hover:border-emerald-500 hover:text-white disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                            </button>
                          </form>

                          {coachLoading && (
                            <div className="text-xs text-slate-400">Coach analyzing Stockfish lines...</div>
                          )}

                          {activeCoachResponse && !coachLoading && (
                            <div className="space-y-1.5 rounded-lg border border-emerald-500/25 bg-[#15191d] p-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-emerald-300">{activeCoachResponse.headline}</span>
                                <div className="flex items-center gap-2">
                                  {(() => {
                                    const aiVoiceKey = `ai_explain_${coachTargetMove.ply}_${currentCoachKey}`;
                                    const isSpeakingAi =
                                      coachVoice.isSpeaking && coachVoice.activeKey === aiVoiceKey;
                                    const isLoadingAi =
                                      coachVoice.isLoading && coachVoice.activeKey === aiVoiceKey;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          coachVoice.unlockAudio();
                                          if (isSpeakingAi || isLoadingAi) {
                                            coachVoice.stop();
                                          } else {
                                            void coachVoice.speak({
                                              text: `${activeCoachResponse.explanation} ${activeCoachResponse.tacticalIdea}`,
                                              mood: getCoachMood(coachTargetMove.classification),
                                              key: aiVoiceKey,
                                            });
                                          }
                                        }}
                                        className="inline-flex items-center gap-1 rounded border border-[#2c353d] bg-[#0e1113] px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-500"
                                      >
                                        {isLoadingAi ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : isSpeakingAi ? (
                                          <StopIcon className="h-3 w-3" />
                                        ) : (
                                          <Volume2 className="h-3 w-3" />
                                        )}
                                        <span>{isSpeakingAi ? 'Stop' : 'Speak'}</span>
                                      </button>
                                    );
                                  })()}
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {activeCoachResponse.source === 'gemini' ? 'AI + Stockfish' : 'Engine Mode'}
                                  </span>
                                </div>
                              </div>
                              {activeCoachResponse.warning && (
                                <p className="rounded bg-amber-950/40 px-2 py-1 text-[11px] text-amber-300">
                                  {activeCoachResponse.warning}
                                </p>
                              )}
                              <p className="leading-relaxed text-slate-200">{activeCoachResponse.explanation}</p>
                              {activeCoachResponse.tacticalIdea && (
                                <p className="text-slate-300">
                                  <strong className="text-slate-100">Tactical Idea: </strong>
                                  {activeCoachResponse.tacticalIdea}
                                </p>
                              )}
                              {activeCoachResponse.opponentThreats && (
                                <p className="text-slate-300">
                                  <strong className="text-amber-200">Refutation PV: </strong>
                                  {activeCoachResponse.opponentThreats}
                                </p>
                              )}
                              {activeCoachResponse.positionalPlan && (
                                <p className="text-slate-300">
                                  <strong className="text-sky-200">Plan: </strong>
                                  {activeCoachResponse.positionalPlan}
                                </p>
                              )}
                              {activeCoachResponse.candidateComparisons &&
                                activeCoachResponse.candidateComparisons.length > 0 && (
                                  <div className="space-y-1 pt-1">
                                    <div className="text-[11px] font-semibold text-slate-300">
                                      Top 3 Stockfish Lines
                                    </div>
                                    {activeCoachResponse.candidateComparisons.map((c) => (
                                      <div
                                        key={c.moveSan}
                                        className="flex items-start justify-between gap-2 rounded bg-[#0e1113] px-2 py-1 text-[11px]"
                                      >
                                        <span>
                                          <strong className="font-mono text-emerald-300">
                                            {c.moveSan}
                                          </strong>{' '}
                                          <span className="text-slate-300">— {c.summary}</span>
                                        </span>
                                        <span className="shrink-0 font-mono text-slate-400">
                                          {c.evalLabel}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              {activeCoachResponse.validatedVariations &&
                                activeCoachResponse.validatedVariations.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 pt-1">
                                    {activeCoachResponse.validatedVariations.map((v, vIdx) => (
                                      <button
                                        key={`${v.label}_${vIdx}`}
                                        type="button"
                                        onClick={() =>
                                          handleLaunchFollowUp(
                                            v.label,
                                            v.label.startsWith('Refutation')
                                              ? coachTargetMove.fenAfter
                                              : coachTargetMove.fenBefore,
                                            v.movesUci,
                                            true,
                                            retryState
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20"
                                      >
                                        <FastForward className="h-3 w-3" />
                                        Demonstrate: {v.label} ({v.movesSan.slice(0, 3).join(' ')})
                                      </button>
                                    ))}
                                  </div>
                                )}
                              {activeCoachResponse.suggestedFocus && (
                                <p className="text-slate-400">
                                  <strong className="text-slate-200">Takeaway: </strong>
                                  {activeCoachResponse.suggestedFocus}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Inline Move List with Classification Icons & Key Moments Filter */}
                      {(!guidedReview?.active || (guidedReview.phase === 'stepping' && !retryState)) && (
                        <ReviewMoveList
                          moves={game.moves}
                          analyzedMoves={game.analysis.moves}
                          currentPly={currentPly}
                          isInVariation={Boolean(variationFens)}
                          retriedPlys={retriedPlys}
                          maxHeightClass="max-h-56"
                          onSelectPly={(ply) => navigateToPly(ply)}
                        />
                      )}
                    </div>
                  )}
                </>
              )}

              {inspectorTab === 'engine' && (
                <ErrorBoundary
                  compact
                  title="Engine Lines View Error"
                  description="Unable to display Stockfish lines for this position."
                  resetKey={`${game.id}_${currentPly}`}
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-slate-400">
                        {activeEvaluation
                          ? `${activeEvaluation.engineName} · Depth ${activeEvaluation.depth} · ${activeEvaluation.nodes.toLocaleString()} nodes${
                              activeEvaluation.nps > 0
                                ? ` (${Math.round(activeEvaluation.nps / 1000)}k nps)`
                                : ''
                            }`
                          : 'Run analysis or evaluate position to inspect Multi-PV lines.'}
                      </div>
                      <button
                        type="button"
                        onClick={handleAnalyzeSinglePosition}
                        disabled={isEvaluatingPos}
                        className="rounded-md border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-emerald-300 hover:border-emerald-500 disabled:opacity-50"
                      >
                        {isEvaluatingPos ? 'Searching...' : 'Analyze Current FEN'}
                      </button>
                    </div>
                    {(() => {
                      const cfg = activeEvaluation?.configUsed || game.analysis?.engineConfig || stockfishService.getStatus().config;
                      return (
                        <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-400">
                          <span className="rounded bg-[#0e1113] px-2 py-0.5">
                            Build: {cfg.flavor.replace('.js', '')}
                          </span>
                          <span className="rounded bg-[#0e1113] px-2 py-0.5">
                            Threads: {cfg.threads}
                          </span>
                          <span className="rounded bg-[#0e1113] px-2 py-0.5">
                            Hash: {cfg.hashMb}MB
                          </span>
                          <span className="rounded bg-[#0e1113] px-2 py-0.5">
                            SIMD: {cfg.simd ? 'Yes' : 'No'}
                          </span>
                        </div>
                      );
                    })()}

                    {activeEvaluation?.wdl && (
                      <div className="space-y-1">
                        <div className="flex justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                          <span>White Win {(activeEvaluation.wdl[0] / 10).toFixed(1)}%</span>
                          <span>Draw {(activeEvaluation.wdl[1] / 10).toFixed(1)}%</span>
                          <span>Black Win {(activeEvaluation.wdl[2] / 10).toFixed(1)}%</span>
                        </div>
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#0e1113]">
                          <div className="bg-slate-100" style={{ width: `${activeEvaluation.wdl[0] / 10}%` }} />
                          <div className="bg-slate-500" style={{ width: `${activeEvaluation.wdl[1] / 10}%` }} />
                          <div className="bg-[#232a31]" style={{ width: `${activeEvaluation.wdl[2] / 10}%` }} />
                        </div>
                      </div>
                    )}

                    {evalBeforeCurrentMove && evalBeforeCurrentMove.lines.length > 0 && (
                      <div className="space-y-2 border-b border-[#272f36] pb-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-300">
                            Top Engine Lines Before {analyzedMove?.san}
                          </span>
                          <span className="text-[11px] text-slate-500">Click any line to preview</span>
                        </div>
                        {evalBeforeCurrentMove.lines.map((line) => (
                          <button
                            key={`before_${line.multipv}`}
                            type="button"
                            onClick={() =>
                              analyzedMove &&
                              handleLaunchFollowUp(
                                `Engine Line #${line.multipv} (${line.pvSan[0] || ''})`,
                                analyzedMove.fenBefore,
                                line.pvUci,
                                false
                              )
                            }
                            className="flex w-full items-start gap-3 rounded-md border border-[#272f36] bg-[#0e1113] px-3 py-2 text-left font-mono text-xs transition-colors hover:border-emerald-500/60 hover:bg-[#171e24]"
                          >
                            <span className="w-12 shrink-0 font-bold text-emerald-400 tabular-nums">
                              {formatEval(line.scoreCp ?? 0, line.mateIn)}
                            </span>
                            <span className="text-slate-200">{line.pvSan.join(' ')}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-300">Current Position Continuations</div>
                      {activeEvaluation && activeEvaluation.lines.length > 0 ? (
                        activeEvaluation.lines.map((line) => (
                          <button
                            key={`cur_${line.multipv}`}
                            type="button"
                            onClick={() =>
                              handleLaunchFollowUp(
                                `Continuation #${line.multipv} (${line.pvSan[0] || ''})`,
                                activeFen,
                                line.pvUci,
                                false
                              )
                            }
                            className="flex w-full items-start gap-3 rounded-md border border-[#272f36] bg-[#0e1113] px-3 py-2 text-left font-mono text-xs transition-colors hover:border-emerald-500/60 hover:bg-[#171e24]"
                          >
                            <span className="w-12 shrink-0 font-bold text-emerald-400 tabular-nums">
                              {formatEval(line.scoreCp ?? 0, line.mateIn)}
                            </span>
                            <span className="text-slate-200">{line.pvSan.join(' ')}</span>
                          </button>
                        ))
                      ) : (
                        <p className="text-xs text-slate-500">No engine lines cached for this position yet.</p>
                      )}
                    </div>
                  </div>
                </ErrorBoundary>
              )}

              {inspectorTab === 'opening' && openingInfo && (
                <div className="space-y-4 text-xs">
                  <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                    <div className="text-slate-400">ECO Classification</div>
                    <div className="mt-1 text-base font-semibold text-white">
                      {openingInfo.eco} · {openingInfo.name}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                      <div className="text-slate-400">Theory Depth</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                        {openingInfo.bookPly} half-moves
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3">
                      <div className="text-slate-400">Left Theory At</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
                        {openingInfo.departurePly ? (
                          <button
                            type="button"
                            onClick={() => navigateToPly(openingInfo.departurePly!)}
                            className="underline hover:text-emerald-300"
                          >
                            Ply {openingInfo.departurePly} ({game.moves[openingInfo.departurePly - 1]?.san || '?'})
                          </button>
                        ) : (
                          'Stayed in book'
                        )}
                      </div>
                    </div>
                  </div>

                  {openingInfo.firstInaccuracyPly && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
                      First opening inaccuracy detected at{' '}
                      <button
                        type="button"
                        onClick={() => navigateToPly(openingInfo.firstInaccuracyPly!)}
                        className="font-mono font-bold underline"
                      >
                        Ply {openingInfo.firstInaccuracyPly}
                      </button>
                      .
                    </div>
                  )}

                  {openingInfo.alternatives.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-300">Main Theory Continuations</div>
                      <div className="flex flex-wrap gap-2">
                        {openingInfo.alternatives.map((alt) => (
                          <span
                            key={alt}
                            className="rounded border border-[#2c353d] bg-[#0e1113] px-2.5 py-1 font-mono text-emerald-300"
                          >
                            {alt}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM SECTION: Full-Width Synchronized Evaluation Timeline */}
      <ErrorBoundary
        compact
        title="Evaluation Timeline Unavailable"
        resetKey={`${game.id}_${evalChartData.length}`}
      >
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-200">
              Evaluation Timeline
              {isAnalyzingGame && progress
                ? ` · Live (${progress.completedPositions}/${progress.totalPositions})`
                : ' · Click any point to jump to move'}
            </h3>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {currentPly > 0 && game.moves[currentPly - 1]
                ? `Active: ${game.moves[currentPly - 1].moveNumber}${
                    game.moves[currentPly - 1].color === 'w' ? '.' : '...'
                  } ${game.moves[currentPly - 1].san}`
                : 'Start Position'}
            </span>
          </div>
          <EvaluationChart
            data={evalChartData}
            currentPly={currentPly}
            heightClass="h-40"
            showAxes={true}
            showModeToggle={true}
            onSelectPly={(ply) => navigateToPly(ply)}
          />
        </div>
      </ErrorBoundary>
    </div>
  );
};
