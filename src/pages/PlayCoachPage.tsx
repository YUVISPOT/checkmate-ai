import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  ArrowRight,
  Award,
  BookOpen,
  Cpu,
  Flag,
  GraduationCap,
  Lightbulb,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Square as StopSquare,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  buildGameRecordFromCoachSession,
  COACH_PERSONAS,
  createOpeningBaselineEval,
  derivePostMoveEval,
  evaluateLiveMoveNudge,
  getCoachPersona,
  getCoachStrengthOptions,
  selectCoachMove,
  type LiveCoachFeedback,
  type PlayedCoachMove,
} from '../chess/coaches';
import { formatEval } from '../chess/classification';
import { calculateMaterialBalance } from '../chess/tactics';
import type {
  AnalysisSettings,
  ChessPuzzle,
  CoachPersona,
  EngineEvaluation,
  GameLessonResponse,
  GameRecord,
  MoveClassification,
  PieceColor,
} from '../chess/types';
import { Chessboard, type BoardArrow } from '../components/Chessboard';
import { ClassificationMarker } from '../components/ClassificationBadge';
import { CoachAvatarSvg, type CoachMood } from '../components/CoachAvatarSvg';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { EvalBar } from '../components/EvalBar';
import { analyzeFullGame, type GameAnalysisProgress } from '../engine/gameAnalyzer';
import { stockfishService } from '../engine/stockfishService';
import { requestGameLesson } from '../services/coachClient';
import { useCoachVoice } from '../services/coachVoice';
import { playChessSound } from '../utils/sound';

function classificationToMood(classification?: MoveClassification): CoachMood {
  if (!classification) return 'neutral';
  if (classification === 'Brilliant' || classification === 'Great') return 'brilliant';
  if (
    classification === 'Best' ||
    classification === 'Excellent' ||
    classification === 'Good' ||
    classification === 'Book'
  ) {
    return 'praise';
  }
  if (classification === 'Blunder' || classification === 'Missed Win') return 'blunder';
  if (classification === 'Inaccuracy' || classification === 'Mistake') return 'warning';
  return 'neutral';
}

interface PlayCoachPageProps {
  games: GameRecord[];
  settings: AnalysisSettings;
  onGameCreated: (game: GameRecord) => Promise<void>;
  onGameUpdated: (game: GameRecord, extractedPuzzles: ChessPuzzle[]) => void;
  onOpenInAnalyze: (gameId: string) => void;
  onGoToPuzzles: () => void;
}

type CoachMode = 'guided' | 'challenge';

export const PlayCoachPage: React.FC<PlayCoachPageProps> = ({
  games,
  settings,
  onGameCreated,
  onGameUpdated,
  onOpenInAnalyze,
  onGoToPuzzles,
}) => {
  const [selectedCoachId, setSelectedCoachId] = useState<CoachPersona['id']>('mateo');
  const [preferredSide, setPreferredSide] = useState<'w' | 'b' | 'random'>('w');
  const [coachMode, setCoachMode] = useState<CoachMode>('guided');

  // Active match state
  const [matchStarted, setMatchStarted] = useState(false);
  const [playerColor, setPlayerColor] = useState<PieceColor>('w');
  const [moves, setMoves] = useState<PlayedCoachMove[]>([]);
  const [currentFen, setCurrentFen] = useState<string>(() => new Chess().fen());
  const [isCoachThinking, setIsCoachThinking] = useState(false);
  const [matchResult, setMatchResult] = useState<{
    result: '1-0' | '0-1' | '1/2-1/2';
    termination: string;
  } | null>(null);

  // Live evaluation, hints & coaching feedback
  const [liveEval, setLiveEval] = useState<EngineEvaluation | null>(null);
  const [liveNudge, setLiveNudge] = useState<LiveCoachFeedback | null>(null);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [hintEval, setHintEval] = useState<EngineEvaluation | null>(null);
  const [hintLoading, setHintLoading] = useState(false);

  // Post-game Stockfish + AI Coach Lesson state
  const [savedGameRecord, setSavedGameRecord] = useState<GameRecord | null>(null);
  const [isTeaching, setIsTeaching] = useState(false);
  const [teachProgress, setTeachProgress] = useState<GameAnalysisProgress | null>(null);
  const [lesson, setLesson] = useState<GameLessonResponse | null>(null);
  const [inspectedMistakePly, setInspectedMistakePly] = useState<number | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [selectedSavedGameId, setSelectedSavedGameId] = useState<string>('');

  const matchAbortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<number>(0);
  const evalByFenRef = useRef<Map<string, EngineEvaluation>>(new Map());

  const coach = useMemo(() => getCoachPersona(selectedCoachId), [selectedCoachId]);
  const coachVoice = useCoachVoice();
  const autoSpeakRef = useRef(coachVoice.autoSpeak);
  autoSpeakRef.current = coachVoice.autoSpeak;

  useEffect(() => {
    return () => {
      matchAbortRef.current?.abort();
      coachVoice.stop();
    };
  }, [coachVoice.stop]);

  const cancelInFlight = () => {
    matchAbortRef.current?.abort();
    stockfishService.stopActiveSearch();
    matchAbortRef.current = new AbortController();
    return matchAbortRef.current;
  };

  const recordLiveEval = (ev: EngineEvaluation, saveForReuse = true) => {
    if (saveForReuse) {
      evalByFenRef.current.set(ev.fen, ev);
    }
    setLiveEval(ev);
  };

  const resetToSetup = () => {
    cancelInFlight();
    coachVoice.stop();
    sessionIdRef.current++;
    evalByFenRef.current.clear();
    setMatchStarted(false);
    setMoves([]);
    setCurrentFen(new Chess().fen());
    setIsCoachThinking(false);
    setMatchResult(null);
    setLiveEval(null);
    setLiveNudge(null);
    setHintLevel(0);
    setHintEval(null);
    setSavedGameRecord(null);
    setLesson(null);
    setInspectedMistakePly(null);
    setTeachProgress(null);
    setReviewError(null);
  };

  const runCoachTurn = async (
    fen: string,
    activeMoves: PlayedCoachMove[],
    activePlayerColor: PieceColor,
    activeCoach: CoachPersona,
    sessionNum: number,
    precomputedEval?: EngineEvaluation
  ) => {
    const controller = cancelInFlight();
    setIsCoachThinking(true);
    setHintLevel(0);
    setHintEval(null);

    try {
      const evaluation =
        precomputedEval && precomputedEval.fen === fen
          ? precomputedEval
          : await stockfishService.analyzePosition({
              fen,
              depth: activeCoach.searchDepth,
              multiPV: activeCoach.multiPV,
              strength: getCoachStrengthOptions(activeCoach),
              signal: controller.signal,
              useCache: false,
            });

      if (controller.signal.aborted || sessionIdRef.current !== sessionNum) return;
      recordLiveEval(evaluation);

      const chosen = selectCoachMove(
        fen,
        evaluation.lines,
        activeCoach,
        Math.random,
        evaluation.bestMoveUci
      );
      if (!chosen) {
        setIsCoachThinking(false);
        return;
      }

      const sim = new Chess(fen);
      const res = sim.move({
        from: chosen.from as Square,
        to: chosen.to as Square,
        promotion: chosen.promotion || 'q',
      });
      if (!res) {
        setIsCoachThinking(false);
        return;
      }

      const nextPly = activeMoves.length + 1;
      const moveRecord: PlayedCoachMove = {
        ply: nextPly,
        moveNumber: Math.ceil(nextPly / 2),
        color: res.color,
        san: res.san,
        uci: `${res.from}${res.to}${res.promotion || ''}`,
        from: res.from,
        to: res.to,
        fenBefore: fen,
        fenAfter: sim.fen(),
        isCapture: Boolean(res.captured),
        isCheck: sim.inCheck(),
        isCheckmate: sim.isCheckmate(),
      };

      const nextMoves = [...activeMoves, moveRecord];
      setMoves(nextMoves);
      setCurrentFen(sim.fen());
      playChessSound(
        sim.inCheck() ? 'check' : res.captured ? 'capture' : 'move',
        settings.soundEnabled
      );

      // Derive post-move eval directly from the already-computed MultiPV line (no redundant 2nd search)
      const { evalForUi, cacheableForNextTurn } = derivePostMoveEval({
        fenAfter: sim.fen(),
        playedUci: moveRecord.uci,
        sourceEval: evaluation,
        sim,
        moverColor: res.color,
      });
      recordLiveEval(evalForUi, cacheableForNextTurn);

      if (sim.isGameOver()) {
        const resTag: '1-0' | '0-1' | '1/2-1/2' = sim.isCheckmate()
          ? res.color === 'w'
            ? '1-0'
            : '0-1'
          : '1/2-1/2';
        const term = sim.isCheckmate()
          ? 'Checkmate'
          : sim.isStalemate()
            ? 'Stalemate'
            : sim.isThreefoldRepetition()
              ? 'Threefold Repetition'
              : 'Draw';
        setIsCoachThinking(false);
        await finishMatchAndTeach(nextMoves, resTag, term, activePlayerColor, activeCoach, sessionNum);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setReviewError(err instanceof Error ? err.message : 'Engine encountered an error.');
      }
    } finally {
      if (sessionIdRef.current === sessionNum) {
        setIsCoachThinking(false);
      }
    }
  };

  const finishMatchAndTeach = async (
    finalMoves: PlayedCoachMove[],
    result: '1-0' | '0-1' | '1/2-1/2',
    termination: string,
    activePlayerColor: PieceColor,
    activeCoach: CoachPersona,
    sessionNum: number
  ) => {
    setMatchResult({ result, termination });
    const record = buildGameRecordFromCoachSession({
      coach: activeCoach,
      playerColor: activePlayerColor,
      moves: finalMoves,
      result,
      termination,
    });
    setSavedGameRecord(record);
    await onGameCreated(record);

    if (finalMoves.length >= 2 && sessionIdRef.current === sessionNum) {
      await runPostGameLesson(record, activeCoach);
    }
  };

  const runPostGameLesson = async (record: GameRecord, activeCoach: CoachPersona) => {
    const controller = cancelInFlight();
    setIsTeaching(true);
    setReviewError(null);
    setLesson(null);
    setInspectedMistakePly(null);

    try {
      let analyzed = record;
      if (!analyzed.analysis) {
        const { analyzedGame, extractedPuzzles } = await analyzeFullGame({
          game: record,
          settings: {
            ...settings,
            defaultDepth: Math.min(14, settings.defaultDepth),
            multiPV: Math.min(2, settings.multiPV),
          },
          signal: controller.signal,
          onProgress: (p) => setTeachProgress(p),
        });
        analyzed = analyzedGame;
        setSavedGameRecord(analyzedGame);
        onGameUpdated(analyzedGame, extractedPuzzles);
      }

      if (controller.signal.aborted) return;

      const generatedLesson = await requestGameLesson({
        game: analyzed,
        coach: activeCoach,
      });
      if (!controller.signal.aborted) {
        setLesson(generatedLesson);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setReviewError(err instanceof Error ? err.message : 'Could not complete coach review.');
      }
    } finally {
      setIsTeaching(false);
      setTeachProgress(null);
    }
  };

  const handleStartMatch = async () => {
    cancelInFlight();
    coachVoice.unlockAudio();
    coachVoice.stop();
    const nextSession = ++sessionIdRef.current;
    const assignedColor: PieceColor =
      preferredSide === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : preferredSide;
    const startFen = new Chess().fen();
    const baselineEval = createOpeningBaselineEval(startFen);

    evalByFenRef.current.clear();
    evalByFenRef.current.set(startFen, baselineEval);

    setMatchStarted(true);
    setPlayerColor(assignedColor);
    setMoves([]);
    setCurrentFen(startFen);
    setMatchResult(null);
    setLiveEval(assignedColor === 'w' ? baselineEval : null);
    setLiveNudge(null);
    setHintLevel(0);
    setHintEval(null);
    setSavedGameRecord(null);
    setLesson(null);
    setInspectedMistakePly(null);
    setReviewError(null);

    if (assignedColor === 'b') {
      await runCoachTurn(startFen, [], assignedColor, coach, nextSession);
    }
  };

  const handlePlayerMove = ({
    from,
    to,
    promotion,
  }: {
    from: string;
    to: string;
    promotion?: PieceSymbol;
  }) => {
    if (!matchStarted || matchResult || isCoachThinking || inspectedMistakePly !== null) {
      return false;
    }

    const sessionNum = sessionIdRef.current;
    const fenBefore = currentFen;
    const sim = new Chess(fenBefore);
    if (sim.turn() !== playerColor) return false;
    coachVoice.unlockAudio();

    const res = sim.move({
      from: from as Square,
      to: to as Square,
      promotion: promotion || 'q',
    });
    if (!res) return false;

    const nextPly = moves.length + 1;
    const moveRecord: PlayedCoachMove = {
      ply: nextPly,
      moveNumber: Math.ceil(nextPly / 2),
      color: res.color,
      san: res.san,
      uci: `${res.from}${res.to}${res.promotion || ''}`,
      from: res.from,
      to: res.to,
      fenBefore,
      fenAfter: sim.fen(),
      isCapture: Boolean(res.captured),
      isCheck: sim.inCheck(),
      isCheckmate: sim.isCheckmate(),
    };

    const nextMoves = [...moves, moveRecord];
    setMoves(nextMoves);
    setCurrentFen(sim.fen());
    setHintLevel(0);
    setHintEval(null);
    playChessSound(
      sim.inCheck() ? 'check' : res.captured ? 'capture' : 'move',
      settings.soundEnabled
    );

    void (async () => {
      const controller = cancelInFlight();
      setIsCoachThinking(true);

      try {
        let precomputedPostEval: EngineEvaluation | undefined;
        if (coachMode === 'guided') {
          const cachedPreEval =
            evalByFenRef.current.get(fenBefore) ||
            (liveEval && liveEval.fen === fenBefore ? liveEval : undefined);

          const preEval =
            cachedPreEval ||
            (await stockfishService.analyzePosition({
              fen: fenBefore,
              depth: Math.max(7, coach.searchDepth),
              multiPV: Math.max(2, coach.multiPV),
              signal: controller.signal,
              useCache: true,
            }));
          evalByFenRef.current.set(fenBefore, preEval);

          // Single Stockfish search on sim.fen() serves both Guided move grading and Coach move selection
          const postEval = await stockfishService.analyzePosition({
            fen: sim.fen(),
            depth: Math.max(7, coach.searchDepth),
            multiPV: Math.max(2, coach.multiPV),
            strength: getCoachStrengthOptions(coach),
            signal: controller.signal,
            useCache: false,
          });

          if (controller.signal.aborted || sessionIdRef.current !== sessionNum) return;
          recordLiveEval(postEval);
          precomputedPostEval = postEval;

          const nudge = evaluateLiveMoveNudge({
            coach,
            ply: nextPly,
            playerColor,
            playedSan: res.san,
            playedUci: moveRecord.uci,
            fenBefore,
            fenAfter: sim.fen(),
            evalBefore: preEval,
            evalAfter: postEval,
          });
          setLiveNudge(nudge);

          if (autoSpeakRef.current && !sim.isGameOver()) {
            void coachVoice.speak({
              text: nudge.message,
              mood: classificationToMood(nudge.classification),
              coachId: coach.id,
              key: `play_nudge_${nudge.ply}`,
            });
          }
        }

        if (sim.isGameOver()) {
          const resTag: '1-0' | '0-1' | '1/2-1/2' = sim.isCheckmate()
            ? res.color === 'w'
              ? '1-0'
              : '0-1'
            : '1/2-1/2';
          const term = sim.isCheckmate()
            ? 'Checkmate'
            : sim.isStalemate()
              ? 'Stalemate'
              : sim.isThreefoldRepetition()
                ? 'Threefold Repetition'
                : 'Draw';
          setIsCoachThinking(false);
          await finishMatchAndTeach(nextMoves, resTag, term, playerColor, coach, sessionNum);
          return;
        }

        await runCoachTurn(
          sim.fen(),
          nextMoves,
          playerColor,
          coach,
          sessionNum,
          precomputedPostEval
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && sessionIdRef.current === sessionNum) {
          setIsCoachThinking(false);
        }
      }
    })();

    return true;
  };

  const handleTakeBack = () => {
    if (coachMode !== 'guided' || moves.length === 0 || matchResult) return;
    const controller = cancelInFlight();
    setIsCoachThinking(false);

    // Rewind to before the player's last move
    let targetMoves = [...moves];
    if (targetMoves[targetMoves.length - 1]?.color !== playerColor) {
      targetMoves = targetMoves.slice(0, -1);
    }
    if (targetMoves[targetMoves.length - 1]?.color === playerColor) {
      targetMoves = targetMoves.slice(0, -1);
    }

    const targetFen =
      targetMoves.length > 0 ? targetMoves[targetMoves.length - 1].fenAfter : new Chess().fen();
    const restoredEval = evalByFenRef.current.get(targetFen) ?? null;

    setMoves(targetMoves);
    setCurrentFen(targetFen);
    setLiveEval(restoredEval);
    setLiveNudge(null);
    setHintLevel(0);
    setHintEval(null);

    if (!restoredEval) {
      const sessionNum = sessionIdRef.current;
      void stockfishService
        .analyzePosition({
          fen: targetFen,
          depth: Math.max(7, coach.searchDepth),
          multiPV: Math.max(2, coach.multiPV),
          signal: controller.signal,
          useCache: true,
        })
        .then((ev) => {
          if (!controller.signal.aborted && sessionIdRef.current === sessionNum) {
            recordLiveEval(ev);
          }
        })
        .catch(() => {
          // Ignore cancellations
        });
    }
  };

  const handleAskHint = async () => {
    if (!matchStarted || matchResult || isCoachThinking) return;
    if (hintLevel >= 2) return;
    coachVoice.unlockAudio();

    if (hintEval && hintEval.fen === currentFen) {
      setHintLevel(2);
      if (autoSpeakRef.current) {
        void coachVoice.speak({
          text: `Best continuation is ${hintEval.bestMoveSan}.`,
          mood: 'praise',
          coachId: coach.id,
          key: `play_hint2_${currentFen}`,
        });
      }
      return;
    }

    const controller = cancelInFlight();
    setHintLoading(true);
    try {
      const ev = await stockfishService.analyzePosition({
        fen: currentFen,
        depth: 12,
        multiPV: 2,
        signal: controller.signal,
        useCache: true,
      });
      if (!controller.signal.aborted) {
        setHintEval(ev);
        recordLiveEval(ev);
        setHintLevel(1);
        if (autoSpeakRef.current && ev.bestMoveUci) {
          void coachVoice.speak({
            text: `Check your highlighted piece on ${ev.bestMoveUci.slice(0, 2).toUpperCase()}.`,
            mood: 'thinking',
            coachId: coach.id,
            key: `play_hint1_${currentFen}`,
          });
        }
      }
    } finally {
      setHintLoading(false);
    }
  };

  const handleResign = async () => {
    if (!matchStarted || matchResult) return;
    const sessionNum = sessionIdRef.current;
    cancelInFlight();
    setIsCoachThinking(false);
    const resTag: '1-0' | '0-1' = playerColor === 'w' ? '0-1' : '1-0';
    await finishMatchAndTeach(moves, resTag, 'Resignation', playerColor, coach, sessionNum);
  };

  const handleTeachSavedGame = async () => {
    const target = games.find((g) => g.id === selectedSavedGameId) || games[0];
    if (!target) return;
    cancelInFlight();
    sessionIdRef.current++;
    setMatchStarted(true);
    setPlayerColor(target.playerPerspective || 'w');
    setMoves(target.moves);
    const finalFen =
      target.moves.length > 0
        ? target.moves[target.moves.length - 1].fenAfter
        : new Chess().fen();
    setCurrentFen(finalFen);
    setMatchResult({
      result: target.headers.result === '*' ? '1/2-1/2' : target.headers.result,
      termination: target.headers.termination || 'Saved Game Review',
    });
    setSavedGameRecord(target);
    setLiveNudge(null);
    await runPostGameLesson(target, coach);
  };

  const inspectedMistake = useMemo(() => {
    if (inspectedMistakePly === null || !lesson) return null;
    return lesson.mistakes.find((m) => m.ply === inspectedMistakePly) || null;
  }, [inspectedMistakePly, lesson]);

  const boardFen = inspectedMistake ? inspectedMistake.fenBefore : currentFen;
  const lastMove = useMemo(() => {
    if (inspectedMistake) return null;
    const last = moves[moves.length - 1];
    return last ? { from: last.from, to: last.to } : null;
  }, [moves, inspectedMistake]);

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (inspectedMistake && savedGameRecord?.analysis) {
      const m = savedGameRecord.analysis.moves.find((am) => am.ply === inspectedMistake.ply);
      if (m?.bestMoveUci) {
        return [
          {
            from: m.bestMoveUci.slice(0, 2),
            to: m.bestMoveUci.slice(2, 4),
            color: '#10b981',
            opacity: 0.9,
          },
        ];
      }
    }
    if (hintLevel >= 2 && hintEval?.bestMoveUci) {
      return [
        {
          from: hintEval.bestMoveUci.slice(0, 2),
          to: hintEval.bestMoveUci.slice(2, 4),
          color: '#10b981',
          opacity: 0.9,
        },
      ];
    }
    return [];
  }, [inspectedMistake, savedGameRecord, hintLevel, hintEval]);

  const hintHighlightSquares = useMemo(() => {
    if (hintLevel === 1 && hintEval?.bestMoveUci) {
      return [hintEval.bestMoveUci.slice(0, 2)];
    }
    return [];
  }, [hintLevel, hintEval]);

  const activeEvalScore = useMemo(() => {
    if (inspectedMistake && savedGameRecord?.analysis) {
      const m = savedGameRecord.analysis.moves.find((am) => am.ply === inspectedMistake.ply);
      if (m) return { cp: m.evalBefore.scoreCp, mate: m.evalBefore.mateIn };
    }
    return {
      cp: liveEval?.scoreCp ?? 0,
      mate: liveEval?.mateIn ?? null,
    };
  }, [inspectedMistake, savedGameRecord, liveEval]);

  const material = useMemo(() => calculateMaterialBalance(boardFen), [boardFen]);

  // Setup screen when no match is active
  if (!matchStarted) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">Play Against AI Coaches</h1>
            <p className="mt-1 text-sm text-slate-400">
              Challenge calibrated Stockfish coach personalities and learn from your mistakes during and after every game.
            </p>
          </div>
          {games.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#272f36] bg-[#15191d] px-3 py-2">
              <select
                aria-label="Select saved game for coach lesson"
                value={selectedSavedGameId || games[0]?.id || ''}
                onChange={(e) => setSelectedSavedGameId(e.target.value)}
                className="max-w-[230px] rounded-md border border-[#2c353d] bg-[#0e1113] px-2.5 py-1.5 text-xs text-white"
              >
                {games.slice(0, 12).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.headers.white} vs {g.headers.black} ({g.headers.result})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleTeachSavedGame}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                Teach From Saved Game
              </button>
            </div>
          )}
        </div>

        {/* Coach Persona Roster */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {COACH_PERSONAS.map((c) => {
            const active = c.id === selectedCoachId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCoachId(c.id)}
                className={`flex flex-col justify-between rounded-xl border p-5 text-left transition-colors ${
                  active
                    ? 'border-emerald-500 bg-emerald-500/10'
                    : 'border-[#272f36] bg-[#15191d] hover:border-slate-500'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-base font-bold text-white">{c.name}</div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        {c.title} · {c.levelLabel}
                      </div>
                    </div>
                    <span className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                      {c.elo}
                    </span>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-slate-300">{c.tagline}</p>
                </div>

                <div className="mt-4 border-t border-[#272f36] pt-3 text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-200">Focus: </span>
                  {c.specialty}
                </div>
              </button>
            );
          })}
        </div>

        {/* Match Settings & Start Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-400">Play As</div>
              <div className="flex rounded-lg border border-[#2c353d] bg-[#0e1113] p-1 text-xs">
                {(
                  [
                    { id: 'w', label: 'White' },
                    { id: 'random', label: 'Random' },
                    { id: 'b', label: 'Black' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPreferredSide(opt.id)}
                    className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                      preferredSide === opt.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-400">Coaching Style</div>
              <div className="flex rounded-lg border border-[#2c353d] bg-[#0e1113] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setCoachMode('guided')}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    coachMode === 'guided'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Guided (Live Tips &amp; Undo)
                </button>
                <button
                  type="button"
                  onClick={() => setCoachMode('challenge')}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    coachMode === 'challenge'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Challenge (Post-Game Review)
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleStartMatch}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            Start Match vs {coach.name} ({coach.elo})
          </button>
        </div>
      </div>
    );
  }

  // Active Match & Post-Game Teaching View
  const chessTurn = new Chess(boardFen).turn();
  const isPlayerTurn = !matchResult && !isCoachThinking && inspectedMistakePly === null && chessTurn === playerColor;

  return (
    <div className="space-y-4">
      {/* Top Match Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272f36] bg-[#15191d] px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
            <span>{coach.name}</span>
            <span className="font-mono text-xs text-emerald-400">Elo {coach.elo}</span>
            <span className="text-slate-500">·</span>
            <span className="text-xs font-normal text-slate-300">
              {coachMode === 'guided' ? 'Guided Teaching Mode' : 'Challenge Mode'}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-slate-400">{coach.specialty}</div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedGameRecord && (
            <button
              type="button"
              onClick={() => onOpenInAnalyze(savedGameRecord.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
            >
              <Cpu className="h-3.5 w-3.5" />
              Open Full Game Review
            </button>
          )}
          <button
            type="button"
            onClick={resetToSetup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Change Coach / New Match
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Eval Bar + Board + Match Controls */}
        <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-3 lg:col-span-6 lg:max-w-none">
          {/* Coach Top Strip */}
          <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#15191d] px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-white">
              <span
                className={`h-3 w-3 rounded-sm border border-slate-500 ${
                  playerColor === 'w' ? 'bg-[#1b2026]' : 'bg-slate-100'
                }`}
              />
              <span>{coach.name}</span>
              <span className="font-mono text-slate-400">({coach.elo})</span>
              {isCoachThinking && (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Thinking...
                </span>
              )}
            </div>
            <span className="font-mono text-slate-300 tabular-nums">
              {playerColor === 'w' && material.diff < 0
                ? `+${Math.abs(material.diff)}`
                : playerColor === 'b' && material.diff > 0
                  ? `+${material.diff}`
                  : ''}
            </span>
          </div>

          <div className="flex items-stretch gap-2 sm:gap-2.5">
            <EvalBar
              scoreCpWhite={activeEvalScore.cp}
              mateInWhite={activeEvalScore.mate}
              orientation={playerColor}
              heightClass="min-h-[220px] sm:min-h-[260px]"
              isLive={isCoachThinking || isTeaching}
            />
            <div className="min-w-0 flex-1">
              <Chessboard
                fen={boardFen}
                orientation={playerColor}
                interactive={isPlayerTurn}
                showCoordinates={settings.showCoordinates}
                theme={settings.boardTheme}
                pieceStyle={settings.pieceStyle}
                lastMove={lastMove}
                arrows={boardArrows}
                highlightSquares={hintHighlightSquares}
                badge={
                  liveNudge &&
                  !inspectedMistake &&
                  moves[moves.length - 1]?.ply === liveNudge.ply
                    ? { square: moves[moves.length - 1].to, classification: liveNudge.classification }
                    : null
                }
                onMove={handlePlayerMove}
              />
            </div>
          </div>

          {/* Player Bottom Strip */}
          <div className="flex items-center justify-between rounded-lg border border-[#272f36] bg-[#15191d] px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-white">
              <span
                className={`h-3 w-3 rounded-sm border border-slate-500 ${
                  playerColor === 'w' ? 'bg-slate-100' : 'bg-[#1b2026]'
                }`}
              />
              <span>You ({playerColor === 'w' ? 'White' : 'Black'})</span>
              {isPlayerTurn && <span className="text-emerald-400">· Your turn</span>}
            </div>
            <span className="font-mono text-slate-300 tabular-nums">
              {playerColor === 'w' && material.diff > 0
                ? `+${material.diff}`
                : playerColor === 'b' && material.diff < 0
                  ? `+${Math.abs(material.diff)}`
                  : ''}
            </span>
          </div>

          {/* Match Action Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#272f36] bg-[#15191d] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {!matchResult && (
                <>
                  <button
                    type="button"
                    onClick={handleAskHint}
                    disabled={!isPlayerTurn || hintLoading || hintLevel >= 2}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-500 disabled:opacity-40"
                  >
                    <Lightbulb className="h-3.5 w-3.5" />
                    {hintLoading
                      ? 'Finding Hint...'
                      : hintLevel === 0
                        ? 'Ask Coach Hint'
                        : hintLevel === 1
                          ? 'Show Best Move Arrow'
                          : 'Hint Active'}
                  </button>
                  {coachMode === 'guided' && (
                    <button
                      type="button"
                      onClick={handleTakeBack}
                      disabled={moves.length === 0 || isCoachThinking}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#2c353d] bg-[#0e1113] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500 disabled:opacity-40"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      Take Back
                    </button>
                  )}
                </>
              )}
              {inspectedMistake && (
                <button
                  type="button"
                  onClick={() => setInspectedMistakePly(null)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300"
                >
                  Return to Final Position
                </button>
              )}
            </div>

            {!matchResult ? (
              <button
                type="button"
                onClick={handleResign}
                disabled={moves.length === 0}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-red-500/40 bg-red-950/25 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/45 disabled:opacity-40"
              >
                <Flag className="h-3.5 w-3.5" />
                Resign &amp; Review
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartMatch}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Play className="h-3.5 w-3.5" />
                Rematch
              </button>
            )}
          </div>

          {/* Mobile-only compact horizontal move ribbon */}
          {moves.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#272f36] bg-[#121619] px-2.5 py-2 font-mono text-xs lg:hidden">
              {moves.map((m, idx) => (
                <span
                  key={`${m.ply}_${idx}`}
                  className={`shrink-0 rounded px-2 py-1 whitespace-nowrap ${
                    idx === moves.length - 1
                      ? 'bg-[#81b64c]/25 font-bold text-white ring-1 ring-[#81b64c]/60'
                      : 'text-slate-300'
                  }`}
                >
                  {m.color === 'w' && (
                    <span className="mr-1 text-[11px] text-slate-500">{m.moveNumber}.</span>
                  )}
                  {m.san}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Live Coach Feedback + Post-Game Teaching Breakdown */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-6">
          {/* Live Coach Speech Card */}
          {!matchResult && (
            <ErrorBoundary
              compact
              title="Live Coach Engine Unavailable"
              description="Live Stockfish narration hit an error. You can continue playing on the board."
              resetKey={`${boardFen}_${coach.id}`}
            >
              <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <span>{coach.name}</span>
                  <span className="font-mono text-[11px] font-normal text-slate-400">
                    ({coach.title})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {liveEval && (
                    <span className="font-mono text-xs text-slate-400">
                      Eval {formatEval(liveEval.scoreCp, liveEval.mateIn)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      coachVoice.unlockAudio();
                      coachVoice.setAutoSpeak(!coachVoice.autoSpeak);
                    }}
                    title={coachVoice.autoSpeak ? 'Mute automatic coach voice' : 'Enable automatic coach voice'}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                      coachVoice.autoSpeak
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-[#2c353d] bg-[#0e1113] text-slate-400 hover:text-white'
                    }`}
                  >
                    {coachVoice.autoSpeak ? (
                      <Volume2 className="h-3.5 w-3.5" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" />
                    )}
                    <span>{coachVoice.autoSpeak ? 'Voice On' : 'Voice Off'}</span>
                  </button>
                </div>
              </div>

              {(() => {
                const liveMood: CoachMood = isCoachThinking
                  ? 'thinking'
                  : hintLevel > 0
                    ? hintLevel === 1
                      ? 'thinking'
                      : 'praise'
                    : liveNudge
                      ? classificationToMood(liveNudge.classification)
                      : 'neutral';

                const activeSpeechText =
                  hintLevel > 0 && hintEval
                    ? hintLevel === 1
                      ? `Check your highlighted piece on ${hintEval.bestMoveUci.slice(0, 2).toUpperCase()}.`
                      : `Best continuation is ${hintEval.bestMoveSan}.`
                    : liveNudge
                      ? liveNudge.message
                      : coachMode === 'guided'
                        ? `Make your move on the board! I will evaluate every move with Stockfish and explain strong ideas or tactics aloud.`
                        : `Play a full unassisted match against me. When the game ends, I will analyze every move with Stockfish and teach you from your mistakes.`;

                const speechKey =
                  hintLevel > 0 && hintEval
                    ? `play_hint_${hintLevel}_${currentFen}`
                    : liveNudge
                      ? `play_nudge_${liveNudge.ply}`
                      : `play_intro_${coach.id}_${coachMode}`;

                const isThisSpeaking =
                  coachVoice.status === 'speaking' &&
                  (coachVoice.activeKey === speechKey ||
                    Boolean(coachVoice.activeKey?.startsWith('play_')));
                const isThisLoading =
                  coachVoice.status === 'loading' &&
                  (coachVoice.activeKey === speechKey ||
                    Boolean(coachVoice.activeKey?.startsWith('play_')));

                return (
                  <div className="flex items-start gap-3">
                    <div
                      className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border bg-[#1b2228] shadow transition-colors ${
                        isThisSpeaking
                          ? 'border-emerald-400 ring-2 ring-emerald-500/30'
                          : 'border-[#2f3942]'
                      }`}
                    >
                      <CoachAvatarSvg
                        coachId={coach.id}
                        mood={liveMood}
                        isSpeaking={isThisSpeaking}
                        speechLevel={isThisSpeaking ? coachVoice.speechLevel : 0}
                        gaze={isCoachThinking ? 'board' : isThisSpeaking ? 'user' : 'auto'}
                        className="h-full w-full"
                      />
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      {hintLevel > 0 && hintEval ? (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-amber-300">
                              {hintLevel === 1
                                ? `Check your highlighted piece on ${hintEval.bestMoveUci.slice(0, 2).toUpperCase()}`
                                : `Best continuation: ${hintEval.bestMoveSan}`}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                coachVoice.unlockAudio();
                                if (isThisSpeaking || isThisLoading) {
                                  coachVoice.stop();
                                } else {
                                  void coachVoice.speak({
                                    text: activeSpeechText,
                                    mood: liveMood,
                                    coachId: coach.id,
                                    key: speechKey,
                                  });
                                }
                              }}
                              aria-label={isThisSpeaking ? 'Stop coach voice' : 'Speak hint aloud'}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                            >
                              {isThisLoading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : isThisSpeaking ? (
                                <StopSquare className="h-3 w-3" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{isThisSpeaking ? 'Stop' : 'Speak'}</span>
                            </button>
                          </div>
                          <p className="mt-1 text-amber-200/90">
                            {hintLevel === 1
                              ? 'Look at what squares that piece can control or attack, then click "Show Best Move Arrow" if you want the exact move.'
                              : `Stockfish prefers ${hintEval.lines[0]?.pvSan.slice(0, 4).join(' ') || hintEval.bestMoveSan}.`}
                          </p>
                        </div>
                      ) : liveNudge ? (
                        <div
                          className={`space-y-2 rounded-lg border p-3 text-xs ${
                            liveNudge.isMistakeOrWorse
                              ? 'border-amber-500/35 bg-amber-950/20'
                              : 'border-emerald-500/25 bg-[#0e1113]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-white">{liveNudge.headline}</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  coachVoice.unlockAudio();
                                  if (isThisSpeaking || isThisLoading) {
                                    coachVoice.stop();
                                  } else {
                                    void coachVoice.speak({
                                      text: liveNudge.message,
                                      mood: liveMood,
                                      coachId: coach.id,
                                      key: speechKey,
                                    });
                                  }
                                }}
                                aria-label={isThisSpeaking ? 'Stop coach voice' : 'Speak move explanation aloud'}
                                className="inline-flex items-center gap-1 rounded border border-[#2c353d] bg-[#15191d] px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-500"
                              >
                                {isThisLoading ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : isThisSpeaking ? (
                                  <StopSquare className="h-3 w-3" />
                                ) : (
                                  <Volume2 className="h-3 w-3" />
                                )}
                                <span>{isThisLoading ? 'Loading' : isThisSpeaking ? 'Stop' : 'Speak'}</span>
                              </button>
                              <ClassificationMarker classification={liveNudge.classification} />
                            </div>
                          </div>
                          <p className="leading-relaxed text-slate-200">{liveNudge.message}</p>
                          {liveNudge.isMistakeOrWorse && (
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2">
                              <span className="text-[11px] text-amber-300">{liveNudge.hintTip}</span>
                              {coachMode === 'guided' && (
                                <button
                                  type="button"
                                  onClick={handleTakeBack}
                                  className="rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                                >
                                  Undo &amp; Fix Move
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-xs leading-relaxed text-slate-300">
                          <div className="flex items-start justify-between gap-2">
                            <p>{activeSpeechText}</p>
                            <button
                              type="button"
                              onClick={() => {
                                coachVoice.unlockAudio();
                                if (isThisSpeaking || isThisLoading) {
                                  coachVoice.stop();
                                } else {
                                  void coachVoice.speak({
                                    text: activeSpeechText,
                                    mood: liveMood,
                                    coachId: coach.id,
                                    key: speechKey,
                                  });
                                }
                              }}
                              aria-label={isThisSpeaking ? 'Stop coach voice' : 'Speak greeting aloud'}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2c353d] bg-[#15191d] px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-500"
                            >
                              {isThisLoading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : isThisSpeaking ? (
                                <StopSquare className="h-3 w-3" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{isThisSpeaking ? 'Stop' : 'Speak'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {coachVoice.status === 'error' && coachVoice.error && (
                        <p className="text-[11px] text-amber-300/90">{coachVoice.error}</p>
                      )}
                    </div>
                  </div>
                );
              })()}
              </div>
            </ErrorBoundary>
          )}

          {/* Match Result + Coach Post-Game Teaching Card */}
          {matchResult && (
            <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#272f36] pb-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`h-12 w-12 shrink-0 overflow-hidden rounded-xl border bg-[#1b2228] shadow ${
                      coachVoice.isSpeaking ? 'border-emerald-400 ring-2 ring-emerald-500/30' : 'border-[#2f3942]'
                    }`}
                  >
                    <CoachAvatarSvg
                      coachId={coach.id}
                      mood={
                        isTeaching
                          ? 'thinking'
                          : lesson?.mistakes.length === 0
                            ? 'brilliant'
                            : 'praise'
                      }
                      isSpeaking={coachVoice.isSpeaking}
                      speechLevel={coachVoice.isSpeaking ? coachVoice.speechLevel : 0}
                      className="h-full w-full"
                    />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <Award className="h-4 w-4 text-emerald-400" />
                      <span>
                        Result: {matchResult.result} · {matchResult.termination}
                      </span>
                    </div>
                    {savedGameRecord?.analysis && (
                      <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                        Your Accuracy:{' '}
                        <strong className="text-emerald-400">
                          {playerColor === 'w'
                            ? savedGameRecord.analysis.whiteAccuracy
                            : savedGameRecord.analysis.blackAccuracy}
                          %
                        </strong>{' '}
                        ·{' '}
                        {playerColor === 'w'
                          ? savedGameRecord.analysis.whiteAcpl
                          : savedGameRecord.analysis.blackAcpl}{' '}
                        ACPL
                      </div>
                    )}
                  </div>
                </div>

                {!isTeaching && savedGameRecord && (
                  <button
                    type="button"
                    onClick={() => runPostGameLesson(savedGameRecord, coach)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {lesson ? 'Refresh Coach Lesson' : 'Analyze & Teach Me'}
                  </button>
                )}
              </div>

              {reviewError && (
                <div className="rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-xs text-red-200">
                  {reviewError}
                </div>
              )}

              {isTeaching && (
                <div className="space-y-2 py-4 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-emerald-400" />
                  <p className="text-xs font-semibold text-emerald-300">
                    {teachProgress
                      ? `${coach.name} is reviewing position ${teachProgress.completedPositions} / ${teachProgress.totalPositions} with Stockfish...`
                      : `${coach.name} is preparing your personalized game breakdown...`}
                  </p>
                </div>
              )}

              {lesson && !isTeaching && (
                <div className="space-y-3">
                  {lesson.warning && (
                    <p className="text-[11px] text-amber-300">{lesson.warning}</p>
                  )}
                  <div className="space-y-2 rounded-lg border border-emerald-500/25 bg-[#0e1113] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-300">
                        {lesson.coachName}&apos;s Post-Game Breakdown
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            coachVoice.unlockAudio();
                            const summaryKey = `lesson_summary_${savedGameRecord?.id || coach.id}`;
                            if (
                              (coachVoice.isSpeaking || coachVoice.isLoading) &&
                              coachVoice.activeKey === summaryKey
                            ) {
                              coachVoice.stop();
                            } else {
                              void coachVoice.speak({
                                text: `${lesson.summary} ${lesson.turningPoint}`,
                                mood: lesson.mistakes.length === 0 ? 'brilliant' : 'praise',
                                coachId: coach.id,
                                key: summaryKey,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#2c353d] bg-[#15191d] px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-500"
                        >
                          {coachVoice.isSpeaking &&
                          coachVoice.activeKey === `lesson_summary_${savedGameRecord?.id || coach.id}` ? (
                            <>
                              <StopSquare className="h-3 w-3" /> Stop
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3 w-3" /> Speak Summary
                            </>
                          )}
                        </button>
                        <span className="font-mono text-[10px] text-slate-500">
                          {lesson.source === 'gemini' ? 'Gemini AI + Stockfish' : 'Stockfish Coach'}
                        </span>
                      </div>
                    </div>
                    <p className="leading-relaxed text-slate-200">{lesson.summary}</p>
                    <p className="text-slate-300">
                      <strong className="text-white">Turning Point: </strong>
                      {lesson.turningPoint}
                    </p>
                    <p className="text-emerald-300/90">
                      <strong className="text-emerald-200">Next-Game Focus: </strong>
                      {lesson.keyTakeaway}
                    </p>
                  </div>

                  {/* Step-by-Step Mistake Cards */}
                  {lesson.mistakes.length > 0 ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                        <span>Moments to Learn From ({lesson.mistakes.length})</span>
                        <button
                          type="button"
                          onClick={onGoToPuzzles}
                          className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                        >
                          Practice Extracted Puzzles
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                        {lesson.mistakes.map((m) => {
                          const active = inspectedMistakePly === m.ply;
                          const mistakeVoiceKey = `lesson_mistake_${m.ply}`;
                          const isSpeakingThis =
                            coachVoice.isSpeaking && coachVoice.activeKey === mistakeVoiceKey;
                          return (
                            <div
                              key={m.ply}
                              className={`space-y-1.5 rounded-lg border p-3 text-xs transition-colors ${
                                active
                                  ? 'border-emerald-500 bg-emerald-500/10'
                                  : 'border-[#272f36] bg-[#0e1113]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-white">
                                    {m.moveNumber}
                                    {m.color === 'w' ? '.' : '...'} {m.playedSan}
                                  </span>
                                  <ClassificationMarker classification={m.classification} />
                                  <span className="font-mono text-[11px] text-slate-400">
                                    Best: <strong className="text-emerald-400">{m.bestMoveSan}</strong>
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      coachVoice.unlockAudio();
                                      if (isSpeakingThis) {
                                        coachVoice.stop();
                                      } else {
                                        void coachVoice.speak({
                                          text: `${m.whatWentWrong} Better plan: ${m.betterPlan}`,
                                          mood: classificationToMood(m.classification),
                                          coachId: coach.id,
                                          key: mistakeVoiceKey,
                                        });
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-[#2c353d] bg-[#161c22] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-500"
                                  >
                                    {isSpeakingThis ? (
                                      <StopSquare className="h-3 w-3 text-emerald-400" />
                                    ) : (
                                      <Volume2 className="h-3 w-3 text-emerald-400" />
                                    )}
                                    <span>{isSpeakingThis ? 'Stop' : 'Speak'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedMistakePly(active ? null : m.ply)
                                    }
                                    className="rounded border border-[#2c353d] bg-[#161c22] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:border-emerald-500"
                                  >
                                    {active ? 'Hide Board' : 'Show on Board'}
                                  </button>
                                </div>
                              </div>
                              <p className="leading-relaxed text-slate-200">{m.whatWentWrong}</p>
                              <p className="text-slate-300">
                                <strong className="text-slate-100">Better Plan: </strong>
                                {m.betterPlan}
                              </p>
                              <p className="text-[11px] text-amber-300/90">
                                <strong>Habit: </strong>
                                {m.habitTip}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-[#272f36] bg-[#0e1113] p-3 text-xs text-slate-300">
                      Zero flagged errors in this game! Try challenging a higher-rated coach next.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Game Notation */}
          <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
                <span>Match Notation</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {moves.length} half-moves
              </span>
            </div>
            {moves.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                Moves will appear here as you play against {coach.name}.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto pr-1">
                <div className="grid grid-cols-2 gap-1">
                  {Array.from({ length: Math.ceil(moves.length / 2) }).map((_, idx) => {
                    const w = moves[idx * 2];
                    const b = moves[idx * 2 + 1];
                    return (
                      <div
                        key={idx}
                        className="flex items-center gap-2 rounded border border-[#222930] bg-[#0e1113] px-2 py-1 font-mono text-xs"
                      >
                        <span className="w-6 text-slate-500 tabular-nums">{idx + 1}.</span>
                        <span className="flex-1 text-slate-100">{w?.san}</span>
                        <span className="flex-1 text-slate-300">{b?.san || ''}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
