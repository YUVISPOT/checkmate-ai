import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  Square as StopSquare,
  Star,
  ThumbsUp,
  Volume2,
} from 'lucide-react';
import {
  buildCoachHeadline,
  CLASSIFICATION_DISPLAY_ORDER,
  computeGameReviewReport,
  computePhaseInsights,
  estimateGameRating,
  type PhaseRatingTier,
} from '../chess/gameInsights';
import { buildEvalChartSeries, extractKeyTurningPoints } from '../chess/reviewHelpers';
import type { GameRecord } from '../chess/types';
import { useCoachVoice } from '../services/coachVoice';
import { CLASSIFICATION_META, ClassificationCircleIcon } from './ClassificationBadge';
import { CoachAvatarSvg } from './CoachAvatarSvg';
import { EvaluationChart } from './EvaluationChart';

export { ClassificationCircleIcon };

interface GameReportCardProps {
  game: GameRecord;
  analysis: NonNullable<GameRecord['analysis']>;
  currentPly?: number;
  retriedCount?: number;
  totalRetryableCount?: number;
  onSelectPly: (ply: number) => void;
  onStartReview: () => void;
}

const PhaseTierBadge: React.FC<{ tier: PhaseRatingTier; note: string }> = ({ tier, note }) => {
  if (tier === 'none') {
    return (
      <span
        title={note}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#2c353d] bg-[#1a2026] text-[10px] font-bold text-slate-500"
      >
        —
      </span>
    );
  }
  if (tier === 'best') {
    return (
      <span title={note} className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#81b64c] text-[#0b0e10]">
          <Star className="h-3.5 w-3.5 fill-current" />
        </span>
      </span>
    );
  }
  if (tier === 'excellent') {
    return (
      <span title={note} className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#81b64c] text-[#0b0e10]">
          <ThumbsUp className="h-3 w-3 stroke-[2.5]" />
        </span>
      </span>
    );
  }
  if (tier === 'good') {
    return (
      <span title={note} className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#95af82] text-[#0b0e10]">
          <Check className="h-3.5 w-3.5 stroke-[3]" />
        </span>
      </span>
    );
  }
  if (tier === 'inaccuracy') {
    return (
      <span title={note} className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#facc15] font-mono text-[10px] font-extrabold text-[#0b0e10]">
          ?!
        </span>
      </span>
    );
  }
  if (tier === 'mistake') {
    return (
      <span title={note} className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#f97316] font-mono text-[11px] font-extrabold text-[#0b0e10]">
          ?
        </span>
      </span>
    );
  }
  return (
    <span title={note} className="inline-flex items-center gap-1.5">
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#ef4444] text-white">
        <AlertCircle className="h-3.5 w-3.5 stroke-[2.5]" />
      </span>
    </span>
  );
};

export const GameReportCard: React.FC<GameReportCardProps> = ({
  game,
  analysis,
  currentPly = 0,
  retriedCount = 0,
  totalRetryableCount = 0,
  onSelectPly,
  onStartReview,
}) => {
  const [showAllCounts, setShowAllCounts] = useState(false);

  const headline = useMemo(
    () => buildCoachHeadline(analysis, game.headers),
    [analysis, game.headers]
  );

  const phaseInsights = useMemo(
    () => computePhaseInsights(analysis.moves),
    [analysis.moves]
  );

  const turningPoints = useMemo(
    () => extractKeyTurningPoints(analysis.moves, 4),
    [analysis.moves]
  );

  const reviewReport = useMemo(
    () => computeGameReviewReport(analysis),
    [analysis]
  );

  const whiteRating = useMemo(
    () =>
      estimateGameRating({
        accuracy: analysis.whiteAccuracy,
        acpl: analysis.whiteAcpl,
        baseElo: game.headers.whiteElo,
        blunders: analysis.counts.white.Blunder + analysis.counts.white['Missed Win'],
      }),
    [analysis, game.headers.whiteElo]
  );

  const blackRating = useMemo(
    () =>
      estimateGameRating({
        accuracy: analysis.blackAccuracy,
        acpl: analysis.blackAcpl,
        baseElo: game.headers.blackElo,
        blunders: analysis.counts.black.Blunder + analysis.counts.black['Missed Win'],
      }),
    [analysis, game.headers.blackElo]
  );

  const chartData = useMemo(() => buildEvalChartSeries(analysis.moves), [analysis.moves]);

  const compactKeys = new Set(['Brilliant', 'Great', 'Best', 'Mistake', 'Blunder']);
  const displayedRows = showAllCounts
    ? CLASSIFICATION_DISPLAY_ORDER
    : CLASSIFICATION_DISPLAY_ORDER.filter((r) => compactKeys.has(r.key));

  const jumpToClassification = (classification: (typeof CLASSIFICATION_DISPLAY_ORDER)[number]['key'], color: 'w' | 'b') => {
    const match = analysis.moves.find((m) => m.classification === classification && m.color === color);
    if (match) onSelectPly(match.ply);
  };

  const coachVoice = useCoachVoice();
  const reportKey = `report_headline_${game.id}`;
  const isSpeakingReport = coachVoice.isSpeaking && coachVoice.activeKey === reportKey;
  const isLoadingReport = coachVoice.isLoading && coachVoice.activeKey === reportKey;

  return (
    <div className="space-y-3" data-testid="game-report-card">
      {/* Coach Avatar + Summary Speech Bubble */}
      <div className="flex items-center gap-3">
        <div
          className={`h-14 w-14 shrink-0 overflow-hidden rounded-xl border bg-[#1b2228] shadow transition-colors ${
            isSpeakingReport
              ? 'border-emerald-400 ring-2 ring-emerald-500/30'
              : 'border-[#2f3942]'
          }`}
        >
          <CoachAvatarSvg
            mood="praise"
            isSpeaking={isSpeakingReport}
            speechLevel={isSpeakingReport ? coachVoice.speechLevel : 0}
            className="h-full w-full"
          />
        </div>
        <div className="relative flex-1 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold leading-snug text-[#111827] shadow-sm">
          <span
            aria-hidden="true"
            className="absolute top-1/2 -left-1.5 h-3 w-3 -translate-y-1/2 rotate-45 bg-slate-100"
          />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <p>{headline}</p>
            <button
              type="button"
              onClick={() => {
                coachVoice.unlockAudio();
                if (isSpeakingReport || isLoadingReport) {
                  coachVoice.stop();
                } else {
                  void coachVoice.speak({
                    text: headline,
                    mood: 'praise',
                    key: reportKey,
                  });
                }
              }}
              aria-label={isSpeakingReport ? 'Stop report narration' : 'Speak game report summary'}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
            >
              {isLoadingReport ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : isSpeakingReport ? (
                <StopSquare className="h-3 w-3 text-emerald-600" />
              ) : (
                <Volume2 className="h-3 w-3 text-emerald-600" />
              )}
              <span>{isSpeakingReport ? 'Stop' : 'Speak'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Advantage / Win Probability Graph */}
      {chartData.length > 0 && (
        <EvaluationChart
          data={chartData}
          currentPly={currentPly}
          heightClass="h-20"
          showAxes={false}
          showModeToggle={true}
          onSelectPly={onSelectPly}
        />
      )}

      {/* Players, Accuracy & ACPL Row */}
      <div className="space-y-2 border-b border-[#272f36] pb-3">
        <div className="grid grid-cols-[1fr_64px_20px_64px] sm:grid-cols-[1fr_88px_24px_88px] items-center gap-1.5 sm:gap-2 text-center">
          <span className="text-left text-xs font-medium text-slate-400">Players</span>
          <span className="truncate text-xs font-semibold text-white" title={game.headers.white}>
            {game.headers.white}
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">vs</span>
          <span className="truncate text-xs font-semibold text-white" title={game.headers.black}>
            {game.headers.black}
          </span>
        </div>

        <div className="grid grid-cols-[1fr_64px_20px_64px] sm:grid-cols-[1fr_88px_24px_88px] items-center gap-1.5 sm:gap-2 text-center">
          <div className="text-left">
            <div className="text-xs font-medium text-slate-300">Accuracy</div>
            <div className="text-[10px] text-slate-500">Avg Centipawn Loss</div>
          </div>
          <div className="rounded-md bg-slate-100 py-1.5 text-[#111827] shadow-sm">
            <div className="font-mono text-sm font-extrabold leading-tight tabular-nums">
              {analysis.whiteAccuracy}%
            </div>
            <div className="font-mono text-[10px] font-semibold text-slate-600 tabular-nums">
              {analysis.whiteAcpl} ACPL
            </div>
          </div>
          <span />
          <div className="rounded-md border border-[#323b44] bg-[#22282f] py-1.5 text-white">
            <div className="font-mono text-sm font-extrabold leading-tight tabular-nums">
              {analysis.blackAccuracy}%
            </div>
            <div className="font-mono text-[10px] font-medium text-slate-400 tabular-nums">
              {analysis.blackAcpl} ACPL
            </div>
          </div>
        </div>
      </div>

      {/* Classification Counts Breakdown */}
      <div className="space-y-1 border-b border-[#272f36] pb-2.5">
        {displayedRows.map((row) => {
          const wCount = analysis.counts.white[row.key] || 0;
          const bCount = analysis.counts.black[row.key] || 0;
          const color = CLASSIFICATION_META[row.key].color;
          return (
            <div
              key={row.key}
              className="grid grid-cols-[1fr_64px_20px_64px] sm:grid-cols-[1fr_88px_24px_88px] items-center gap-1.5 sm:gap-2 text-center text-xs"
            >
              <span className="text-left font-medium text-slate-300">{row.label}</span>
              {wCount > 0 ? (
                <button
                  type="button"
                  onClick={() => jumpToClassification(row.key, 'w')}
                  title={`Jump to White ${row.label}`}
                  className="rounded py-0.5 font-mono font-bold tabular-nums transition-colors hover:bg-[#1e252c]"
                  style={{ color }}
                >
                  {wCount}
                </button>
              ) : (
                <span className="font-mono font-bold tabular-nums opacity-40" style={{ color }}>
                  0
                </span>
              )}
              <div className="flex justify-center">
                <ClassificationCircleIcon classification={row.key} size="sm" />
              </div>
              {bCount > 0 ? (
                <button
                  type="button"
                  onClick={() => jumpToClassification(row.key, 'b')}
                  title={`Jump to Black ${row.label}`}
                  className="rounded py-0.5 font-mono font-bold tabular-nums transition-colors hover:bg-[#1e252c]"
                  style={{ color }}
                >
                  {bCount}
                </button>
              ) : (
                <span className="font-mono font-bold tabular-nums opacity-40" style={{ color }}>
                  0
                </span>
              )}
            </div>
          );
        })}

        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            onClick={() => setShowAllCounts((s) => !s)}
            aria-label={showAllCounts ? 'Collapse classification breakdown' : 'Expand classification breakdown'}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-400 hover:bg-[#1d242a] hover:text-white"
          >
            {showAllCounts ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" /> Less
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" /> Show all 10 classifications
              </>
            )}
          </button>
        </div>
      </div>

      {/* Game Rating Row */}
      <div className="grid grid-cols-[1fr_64px_20px_64px] sm:grid-cols-[1fr_88px_24px_88px] items-center gap-1.5 sm:gap-2 text-center">
        <span className="text-left text-xs font-medium text-slate-300">Game Rating</span>
        <div className="rounded-md bg-slate-100 py-1 font-mono text-sm font-extrabold text-[#111827] tabular-nums">
          {whiteRating}
        </div>
        <span />
        <div className="rounded-md border border-[#323b44] bg-[#22282f] py-1 font-mono text-sm font-extrabold text-white tabular-nums">
          {blackRating}
        </div>
      </div>

      {/* Prominent Start Review CTA (visible above the desktop fold) */}
      <button
        type="button"
        onClick={onStartReview}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#81b64c] px-4 py-2.5 text-sm font-extrabold text-[#0b0e10] shadow-md transition-colors hover:bg-[#91c75a]"
      >
        <Play className="h-4 w-4 fill-current" />
        Start Review
      </button>

      {/* Key Turning Points (Chessigma + Chess.com shared critical moment jump list) */}
      {turningPoints.length > 0 && (
        <div className="space-y-2 border-t border-[#272f36] pt-3" data-testid="turning-points-section">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-white">Key Turning Points</span>
            {totalRetryableCount > 0 && (
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {retriedCount}/{totalRetryableCount} retried
              </span>
            )}
          </div>
          <div className="space-y-1.5">
            {turningPoints.map((tp) => (
              <button
                key={tp.ply}
                type="button"
                onClick={() => onSelectPly(tp.ply)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#272f36] bg-[#0e1113] px-3 py-2 text-left text-xs transition-colors hover:border-[#81b64c]/60 hover:bg-[#171e24]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ClassificationCircleIcon classification={tp.classification} size="sm" />
                  <span className="truncate font-medium text-slate-200">{tp.summary}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                  {tp.evalAfterLabel}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Phase Performance */}
      <div className="space-y-2 border-t border-[#272f36] pt-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold tracking-wide text-white">Game Phases</span>
          <span className="text-[11px] text-slate-400">Accuracy by phase</span>
        </div>
        <div className="space-y-2">
          {phaseInsights.map((row) => (
            <div
              key={row.key}
              className="grid grid-cols-[1fr_64px_20px_64px] sm:grid-cols-[1fr_88px_24px_88px] items-center gap-1.5 sm:gap-2 text-center text-xs"
            >
              <span className="text-left font-medium text-slate-300">{row.label}</span>
              <div className="flex flex-col items-center">
                <PhaseTierBadge tier={row.white.tier} note={`White ${row.label}: ${row.white.note}`} />
                <span className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                  {row.white.accuracy !== null ? `${row.white.accuracy}%` : '—'}
                </span>
              </div>
              <span />
              <div className="flex flex-col items-center">
                <PhaseTierBadge tier={row.black.tier} note={`Black ${row.label}: ${row.black.note}`} />
                <span className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                  {row.black.accuracy !== null ? `${row.black.accuracy}%` : '—'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Detailed Game Review Report */}
      <div className="space-y-2 border-t border-[#272f36] pt-3" data-testid="full-game-review-report">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold tracking-wide text-white">Game Review Breakdown</span>
          <span className="text-[11px] text-slate-400">
            {analysis.engineConfig?.wdlEnabled ? 'WDL + CP' : 'Stockfish CP'} · d{analysis.depth}
          </span>
        </div>

        <div className="space-y-1.5">
          {[
            { title: 'Turning Point', item: reviewReport.turningPoint },
            { title: 'Biggest Blunder', item: reviewReport.biggestBlunder },
            { title: 'Biggest Mistake', item: reviewReport.biggestMistake },
            { title: 'Missed Win', item: reviewReport.missedWinningOpportunity },
            { title: 'Best Move', item: reviewReport.bestMove },
            { title: 'Best Tactic', item: reviewReport.bestTacticalOpportunity },
          ]
            .filter((entry) => entry.item !== null)
            .map((entry) => {
              const item = entry.item!;
              return (
                <button
                  key={`${entry.title}-${item.ply}`}
                  type="button"
                  onClick={() => onSelectPly(item.ply)}
                  className="flex w-full items-start justify-between gap-2 rounded-lg border border-[#272f36] bg-[#0e1113] px-2.5 py-2 text-left text-xs transition-colors hover:border-[#81b64c]/60 hover:bg-[#171e24]"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <ClassificationCircleIcon classification={item.classification} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          {entry.title}
                        </span>
                        <span className="font-mono font-bold text-white">{item.label}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{item.detail}</p>
                    </div>
                  </div>
                </button>
              );
            })}
        </div>

        <div className="grid grid-cols-3 gap-1.5 pt-1 text-center text-[11px]">
          <div className="rounded-md border border-[#272f36] bg-[#0e1113] p-1.5">
            <div className="text-[10px] text-slate-400">Opening Slips</div>
            <div className="font-mono font-bold text-slate-200">
              {reviewReport.openingMistakes.length}
            </div>
          </div>
          <div className="rounded-md border border-[#272f36] bg-[#0e1113] p-1.5">
            <div className="text-[10px] text-slate-400">Middlegame</div>
            <div className="font-mono font-bold text-slate-200">
              {reviewReport.middlegameWeaknesses.length}
            </div>
          </div>
          <div className="rounded-md border border-[#272f36] bg-[#0e1113] p-1.5">
            <div className="text-[10px] text-slate-400">Endgame</div>
            <div className="font-mono font-bold text-slate-200">
              {reviewReport.endgameMistakes.length}
            </div>
          </div>
        </div>

        <p className="rounded-md border border-[#272f36] bg-[#0e1113] px-2.5 py-1.5 text-[11px] text-slate-300">
          {reviewReport.positionControl.summary} (W {reviewReport.positionControl.whiteWinningPlies} ·
          Equal {reviewReport.positionControl.balancedPlies} · B {reviewReport.positionControl.blackWinningPlies})
        </p>
      </div>
    </div>
  );
};
