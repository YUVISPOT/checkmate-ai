import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { formatEval } from '../chess/classification';
import { isKeyMomentClassification } from '../chess/reviewHelpers';
import type { AnalyzedMove, GameRecord, MoveClassification } from '../chess/types';
import { CLASSIFICATION_META, ClassificationCircleIcon } from './ClassificationBadge';

interface ReviewMoveListProps {
  moves: GameRecord['moves'];
  analyzedMoves?: AnalyzedMove[];
  currentPly: number;
  isInVariation: boolean;
  retriedPlys?: Set<number>;
  maxHeightClass?: string;
  variant?: 'panel' | 'strip';
  onSelectPly: (ply: number) => void;
}

const PROMINENT_BADGE_TYPES = new Set<MoveClassification>([
  'Brilliant',
  'Great',
  'Book',
  'Inaccuracy',
  'Mistake',
  'Blunder',
  'Missed Win',
]);

export const ReviewMoveList: React.FC<ReviewMoveListProps> = ({
  moves,
  analyzedMoves,
  currentPly,
  isInVariation,
  retriedPlys,
  maxHeightClass = 'max-h-60',
  variant = 'panel',
  onSelectPly,
}) => {
  const [filter, setFilter] = useState<'all' | 'key'>('all');
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const keyMoments = useMemo(() => {
    if (!analyzedMoves) return [];
    return analyzedMoves.filter((m) => isKeyMomentClassification(m.classification));
  }, [analyzedMoves]);

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({
        block: 'nearest',
        inline: variant === 'strip' ? 'center' : 'nearest',
        behavior: 'smooth',
      });
    }
  }, [currentPly, filter, variant]);

  if (variant === 'strip') {
    if (moves.length === 0) return null;
    return (
      <div
        data-testid="review-move-strip"
        className="flex items-center gap-1 overflow-x-auto rounded-xl border border-[#272f36] bg-[#121619] px-2 py-1.5"
      >
        <button
          type="button"
          onClick={() => onSelectPly(0)}
          className={`min-h-[36px] shrink-0 rounded-md px-2.5 font-mono text-xs font-medium whitespace-nowrap transition-colors ${
            currentPly === 0 && !isInVariation
              ? 'bg-[#81b64c]/25 font-bold text-white ring-1 ring-[#81b64c]/60'
              : 'text-slate-400 hover:bg-[#1c232a] hover:text-white'
          }`}
        >
          Start
        </button>
        {moves.map((move, idx) => {
          const isActive = currentPly === move.ply && !isInVariation;
          const analyzed = analyzedMoves?.[idx];
          const cls = analyzed?.classification;
          const showCircle = cls && PROMINENT_BADGE_TYPES.has(cls);

          return (
            <button
              key={move.ply}
              ref={isActive ? activeRef : undefined}
              type="button"
              onClick={() => onSelectPly(move.ply)}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md px-2.5 font-mono text-xs whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-[#81b64c]/25 font-bold text-white ring-1 ring-[#81b64c]/60'
                  : 'text-slate-200 hover:bg-[#1c232a]'
              }`}
            >
              {move.color === 'w' && (
                <span className="text-[11px] text-slate-500">{move.moveNumber}.</span>
              )}
              {showCircle && cls && (
                <ClassificationCircleIcon classification={cls} size="sm" />
              )}
              <span
                style={
                  cls && showCircle && !isActive
                    ? { color: CLASSIFICATION_META[cls].color }
                    : undefined
                }
              >
                {move.san}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  const pairCount = Math.ceil(moves.length / 2);

  return (
    <div className="space-y-2" data-testid="review-move-list">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-300">Moves</span>
        {analyzedMoves && analyzedMoves.length > 0 && (
          <div className="inline-flex rounded-md border border-[#272f36] bg-[#0e1113] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                filter === 'all' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              All ({moves.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('key')}
              className={`rounded px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                filter === 'key' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Key Moments ({keyMoments.length})
            </button>
          </div>
        )}
      </div>

      <div className={`${maxHeightClass} overflow-y-auto rounded-lg border border-[#272f36] bg-[#0e1113] p-1.5`}>
        {filter === 'key' && analyzedMoves ? (
          keyMoments.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              No inaccuracies, mistakes, blunders, or tactical highlights found in this game.
            </div>
          ) : (
            <div className="space-y-1">
              {keyMoments.map((m) => {
                const isActive = currentPly === m.ply && !isInVariation;
                const isSolved = retriedPlys?.has(m.ply);
                return (
                  <button
                    key={m.ply}
                    ref={isActive ? activeRef : undefined}
                    type="button"
                    onClick={() => onSelectPly(m.ply)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isActive
                        ? 'bg-[#81b64c]/20 text-white ring-1 ring-[#81b64c]/60'
                        : 'text-slate-200 hover:bg-[#192026]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <ClassificationCircleIcon classification={m.classification} size="sm" />
                      <span className="font-mono font-bold text-white tabular-nums">
                        {m.moveNumber}
                        {m.color === 'w' ? '.' : '...'} {m.san}
                      </span>
                      <span
                        className="truncate text-[11px] font-medium"
                        style={{ color: CLASSIFICATION_META[m.classification].color }}
                      >
                        {m.classification === 'Missed Win' ? 'Miss' : m.classification}
                      </span>
                      {isSolved && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-400">
                          <Check className="h-3 w-3" /> Retried
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                      {m.bestMoveSan !== m.san && (
                        <span className="text-emerald-400">Best {m.bestMoveSan}</span>
                      )}
                      <span className="text-slate-400">
                        {formatEval(m.evalAfter.scoreCp, m.evalAfter.mateIn)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-0.5">
            {Array.from({ length: pairCount }).map((_, pairIdx) => {
              const wMove = moves[pairIdx * 2];
              const bMove = moves[pairIdx * 2 + 1];
              const wAnalyzed = analyzedMoves?.[pairIdx * 2];
              const bAnalyzed = analyzedMoves?.[pairIdx * 2 + 1];

              return (
                <div
                  key={pairIdx}
                  className="grid grid-cols-[28px_1fr_1fr] sm:grid-cols-[34px_1fr_1fr] items-center gap-1 rounded px-1 py-0.5 text-xs odd:bg-[#12171b]"
                >
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {pairIdx + 1}.
                  </span>

                  {[
                    { move: wMove, analyzed: wAnalyzed },
                    { move: bMove, analyzed: bAnalyzed },
                  ].map(({ move, analyzed }, sideIdx) => {
                    if (!move) return <div key={`empty_${pairIdx}_${sideIdx}`} />;
                    const isActive = currentPly === move.ply && !isInVariation;
                    const isSolved = retriedPlys?.has(move.ply);
                    const cls = analyzed?.classification;
                    const showCircle = cls && PROMINENT_BADGE_TYPES.has(cls);

                    return (
                      <button
                        key={move.ply}
                        ref={isActive ? activeRef : undefined}
                        type="button"
                        onClick={() => onSelectPly(move.ply)}
                        className={`flex min-h-[36px] sm:min-h-0 items-center justify-between gap-1.5 rounded px-2 py-1.5 sm:py-1 font-mono transition-colors ${
                          isActive
                            ? 'bg-[#81b64c]/25 font-bold text-white ring-1 ring-[#81b64c]/60'
                            : 'text-slate-200 hover:bg-[#1c232a]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          {showCircle && cls && (
                            <ClassificationCircleIcon classification={cls} size="sm" />
                          )}
                          <span
                            className="truncate"
                            style={
                              cls && !showCircle
                                ? { color: isActive ? '#ffffff' : undefined }
                                : cls && showCircle
                                  ? { color: isActive ? '#ffffff' : CLASSIFICATION_META[cls].color }
                                  : undefined
                            }
                          >
                            {move.san}
                          </span>
                          {isSolved && (
                            <Check className="h-3 w-3 shrink-0 text-emerald-400" aria-label="Retried" />
                          )}
                        </span>
                        {analyzed && (
                          <span className="shrink-0 text-[10px] text-slate-500 tabular-nums">
                            {formatEval(analyzed.evalAfter.scoreCp, analyzed.evalAfter.mateIn)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
