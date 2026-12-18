import React from 'react';
import { evalToWinPercent, formatEval } from '../chess/classification';
import type { PieceColor } from '../chess/types';

interface EvalBarProps {
  scoreCpWhite: number;
  mateInWhite: number | null;
  wdlWhite?: [number, number, number];
  orientation: PieceColor;
  heightClass?: string;
  isLive?: boolean;
  masked?: boolean;
}

export const EvalBar: React.FC<EvalBarProps> = ({
  scoreCpWhite,
  mateInWhite,
  wdlWhite,
  orientation,
  heightClass = 'h-full',
  isLive = false,
  masked = false,
}) => {
  const whitePct = evalToWinPercent(scoreCpWhite, mateInWhite, wdlWhite);
  const label = formatEval(scoreCpWhite, mateInWhite);
  const whiteAdvantage = mateInWhite !== null ? mateInWhite > 0 : scoreCpWhite >= 0;
  const wdlTooltip = wdlWhite
    ? ` | WDL W:${(wdlWhite[0] / 10).toFixed(0)}% D:${(wdlWhite[1] / 10).toFixed(0)}% L:${(wdlWhite[2] / 10).toFixed(0)}%`
    : '';

  // When orientation is 'w', White is at bottom. When 'b', White is at top.
  const whiteHeight = `${Math.max(4, Math.min(96, whitePct))}%`;

  if (masked) {
    return (
      <div
        className={`relative flex w-6 sm:w-8 shrink-0 flex-col items-center justify-center overflow-hidden rounded border border-[#272f36] bg-[#1a1f24] select-none ${heightClass}`}
        aria-label="Evaluation hidden during challenge"
        title="Evaluation hidden — find a better move"
        data-testid="eval-bar-masked"
      >
        <div className="h-px w-full bg-[#2c353d]" />
        <span className="absolute font-mono text-xs font-bold text-slate-500">?</span>
      </div>
    );
  }

  return (
    <div
      className={`relative flex w-6 sm:w-8 shrink-0 flex-col overflow-hidden rounded border border-[#272f36] bg-[#1a1f24] select-none ${heightClass}`}
      aria-label={`Engine evaluation ${label}`}
      title={`Evaluation: ${label}${wdlTooltip}`}
    >
      {orientation === 'w' ? (
        <>
          <div className="flex-1 bg-[#1e2329] transition-all duration-300 ease-out" />
          <div
            className="w-full bg-[#eef2f6] transition-all duration-300 ease-out"
            style={{ height: whiteHeight }}
          />
        </>
      ) : (
        <>
          <div
            className="w-full bg-[#eef2f6] transition-all duration-300 ease-out"
            style={{ height: whiteHeight }}
          />
          <div className="flex-1 bg-[#1e2329] transition-all duration-300 ease-out" />
        </>
      )}

      {/* Center 0.0 tick */}
      <div
        className={`pointer-events-none absolute top-1/2 right-0 left-0 h-px ${
          isLive ? 'bg-emerald-400/80' : 'bg-emerald-500/40'
        }`}
      />

      {/* Evaluation readout */}
      <span
        className={`pointer-events-none absolute right-0 left-0 text-center font-mono text-[10px] font-bold tracking-tight tabular-nums ${
          whiteAdvantage
            ? orientation === 'w'
              ? 'bottom-1.5 text-[#11161b]'
              : 'top-1.5 text-[#11161b]'
            : orientation === 'w'
              ? 'top-1.5 text-[#eef2f6]'
              : 'bottom-1.5 text-[#eef2f6]'
        }`}
      >
        {label}
      </span>
    </div>
  );
};
