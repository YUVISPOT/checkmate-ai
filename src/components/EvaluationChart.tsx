import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { evalToWinPercent } from '../chess/classification';
import type { EvalChartPoint } from '../chess/reviewHelpers';
import type { MoveClassification } from '../chess/types';
import { CLASSIFICATION_META } from './ClassificationBadge';
import { ErrorBoundary } from './ErrorBoundary';

interface EvaluationChartProps {
  data: EvalChartPoint[];
  currentPly?: number;
  heightClass?: string;
  showAxes?: boolean;
  defaultMode?: 'eval' | 'win';
  showModeToggle?: boolean;
  onSelectPly: (ply: number) => void;
}

const HIGHLIGHTED_CLASSIFICATIONS = new Set<MoveClassification>([
  'Brilliant',
  'Great',
  'Inaccuracy',
  'Mistake',
  'Blunder',
  'Missed Win',
]);

export const EvaluationChart: React.FC<EvaluationChartProps> = ({
  data,
  currentPly = 0,
  heightClass = 'h-32',
  showAxes = false,
  defaultMode = 'eval',
  showModeToggle = true,
  onSelectPly,
}) => {
  const [mode, setMode] = useState<'eval' | 'win'>(defaultMode);

  if (data.length === 0) {
    return (
      <div className={`flex ${heightClass} items-center justify-center rounded-lg border border-[#272f36] bg-[#14181c] text-xs text-slate-500`}>
        Run Game Review to plot move-by-move advantage.
      </div>
    );
  }

  const dataKey = mode === 'eval' ? 'evalPawns' : 'whiteWinPct';
  const domain: [number, number] = mode === 'eval' ? [-10, 10] : [0, 100];
  const baseValue = mode === 'eval' ? -10 : 0;
  const midline = mode === 'eval' ? 0 : 50;

  const renderDot = (props: {
    cx?: number;
    cy?: number;
    payload?: EvalChartPoint;
  }) => {
    const { cx, cy, payload } = props;
    if (cx === undefined || cy === undefined || !payload?.classification) return null;
    if (!HIGHLIGHTED_CLASSIFICATIONS.has(payload.classification)) return null;
    const isCurrent = payload.ply === currentPly;
    return (
      <circle
        key={`dot_${payload.ply}`}
        cx={cx}
        cy={cy}
        r={isCurrent ? 5 : 3.5}
        fill={CLASSIFICATION_META[payload.classification].color}
        stroke="#0b0e10"
        strokeWidth={1.3}
      />
    );
  };

  return (
    <div className="space-y-1.5">
      {showModeToggle && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-400">
            {mode === 'eval' ? 'Engine Advantage (±10)' : 'Win Probability (%)'}
          </span>
          <div className="inline-flex rounded-md border border-[#272f36] bg-[#0e1113] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setMode('eval')}
              className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                mode === 'eval' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Eval
            </button>
            <button
              type="button"
              onClick={() => setMode('win')}
              className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                mode === 'win' ? 'bg-[#252d35] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Win %
            </button>
          </div>
        </div>
      )}

      <ErrorBoundary
        compact
        title="Evaluation Chart Unavailable"
        description="Unable to render the evaluation chart for this game."
        resetKey={`${data.length}_${mode}`}
      >
        <div
          className="overflow-hidden rounded-lg border border-[#2c353d] bg-[#1b2025] p-1"
          data-testid="evaluation-chart"
        >
          <div className={`${heightClass} w-full cursor-pointer`}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={data}
                margin={{ top: 6, right: 6, left: showAxes ? 0 : 2, bottom: 2 }}
                onClick={(state) => {
                  if (state && typeof state.activeTooltipIndex === 'number') {
                    const pt = data[state.activeTooltipIndex];
                    if (pt) onSelectPly(pt.ply);
                  }
                }}
              >
                {showAxes && <CartesianGrid stroke="#262e36" strokeDasharray="3 3" vertical={false} />}
                <XAxis
                  dataKey="ply"
                  hide={!showAxes}
                  tick={{ fill: '#64748b', fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  domain={domain}
                  hide={!showAxes}
                  tick={{ fill: '#64748b', fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                  width={30}
                  tickFormatter={(v) => (mode === 'win' ? `${v}%` : `${v > 0 ? `+${v}` : v}`)}
                />
                <ReferenceLine y={midline} stroke="#64748b" strokeOpacity={0.65} />
                {currentPly > 0 && (
                  <ReferenceLine x={currentPly} stroke="#81b64c" strokeWidth={2} />
                )}
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0e1113',
                    borderColor: '#2c353d',
                    borderRadius: '8px',
                    fontSize: '11px',
                    color: '#f8fafc',
                  }}
                  formatter={(_, __, item) => {
                    const pt = item?.payload as EvalChartPoint | undefined;
                    if (!pt) return ['', ''];
                    return mode === 'eval'
                      ? [`${pt.evalLabel} (${pt.whiteWinPct}% White)`, 'Evaluation']
                      : [`${pt.whiteWinPct}% White (${pt.evalLabel})`, 'Win Chance'];
                  }}
                  labelFormatter={(_, payload) => {
                    const pt = payload?.[0]?.payload as EvalChartPoint | undefined;
                    if (!pt) return '';
                    return pt.classification ? `${pt.label} · ${pt.classification}` : pt.label;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={dataKey}
                  stroke="#f1f5f9"
                  strokeWidth={1.6}
                  fill="#eef2f6"
                  fillOpacity={0.86}
                  baseValue={baseValue}
                  isAnimationActive={false}
                  dot={renderDot}
                  activeDot={{ r: 5, fill: '#81b64c', stroke: '#0b0e10', strokeWidth: 1.5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </ErrorBoundary>
    </div>
  );
};
