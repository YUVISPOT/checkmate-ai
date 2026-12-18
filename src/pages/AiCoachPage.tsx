import React, { useState } from 'react';
import { CheckSquare, Loader2, Play, RefreshCw, Sparkles, Square } from 'lucide-react';
import { computePlayerStatistics } from '../chess/stats';
import { formatDrillThemeLabel, resolveTaskPuzzleTheme } from '../chess/trainingSessions';
import type { ChessPuzzle, GameRecord, TrainingPlan, TrainingTask } from '../chess/types';
import { requestTrainingPlan } from '../services/coachClient';

interface AiCoachPageProps {
  games: GameRecord[];
  puzzles: ChessPuzzle[];
  trainingPlan: TrainingPlan | null;
  onSaveTrainingPlan: (plan: TrainingPlan) => Promise<void>;
  onLaunchTaskDrill: (task: TrainingTask) => void;
  onNavigateToPuzzles: () => void;
  onNavigateToImport: () => void;
}

export const AiCoachPage: React.FC<AiCoachPageProps> = ({
  games,
  puzzles,
  trainingPlan,
  onSaveTrainingPlan,
  onLaunchTaskDrill,
  onNavigateToPuzzles,
  onNavigateToImport,
}) => {
  const stats = computePlayerStatistics(games);
  const [loading, setLoading] = useState(false);
  const [preferEngineOnly, setPreferEngineOnly] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const handleGeneratePlan = async () => {
    setLoading(true);
    setWarning(null);
    try {
      const { plan, warning: warn } = await requestTrainingPlan(stats, preferEngineOnly);
      if (warn) setWarning(warn);
      await onSaveTrainingPlan(plan);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleTask = async (taskId: string) => {
    if (!trainingPlan) return;
    const updated: TrainingPlan = {
      ...trainingPlan,
      tasks: trainingPlan.tasks.map((t) =>
        t.id === taskId ? { ...t, completed: !t.completed } : t
      ),
    };
    await onSaveTrainingPlan(updated);
  };

  const completedCount = trainingPlan
    ? trainingPlan.tasks.filter((t) => t.completed).length
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">AI Coach &amp; Training Plan</h1>
          <p className="mt-1 text-sm text-slate-400">
            Tailored study sessions built from your real Stockfish-analyzed mistakes, opening departures, and endgame accuracy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={preferEngineOnly}
              onChange={(e) => setPreferEngineOnly(e.target.checked)}
              className="accent-emerald-500"
            />
            Engine-only plan
          </label>
          <button
            type="button"
            onClick={handleGeneratePlan}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {trainingPlan ? 'Refresh Training Plan' : 'Generate Training Plan'}
          </button>
        </div>
      </div>

      {warning && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200">
          {warning}
        </div>
      )}

      {stats.analyzedGames === 0 && (
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-5 text-xs text-slate-300">
          <p>
            You have <strong>0 analyzed games</strong> in IndexedDB right now. You can still generate a starter plan, or import and review a game first for weakness-specific coaching.
          </p>
          <button
            type="button"
            onClick={onNavigateToImport}
            className="mt-3 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-semibold text-emerald-300 hover:bg-emerald-500/25"
          >
            Import a Game
          </button>
        </div>
      )}

      {trainingPlan ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Plan Summary */}
          <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <span>Coach Diagnosis</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                {trainingPlan.source === 'gemini' ? 'Gemini AI + Stockfish' : 'Engine Analysis'}
              </span>
            </div>

            <p className="text-sm leading-relaxed text-slate-200">{trainingPlan.summary}</p>

            <div className="space-y-3 border-t border-[#272f36] pt-3 text-xs">
              <div>
                <div className="text-slate-400">Primary Focus Area</div>
                <div className="mt-0.5 font-semibold text-emerald-300">
                  {trainingPlan.primaryWeakness}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Opening Recommendation</div>
                <div className="mt-0.5 text-slate-200">{trainingPlan.openingRecommendation}</div>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onNavigateToPuzzles}
                  className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/15 py-2 font-semibold text-emerald-300 hover:bg-emerald-500/25"
                >
                  Practice {puzzles.filter((p) => p.status !== 'solved').length} Pending Puzzles
                </button>
              </div>
            </div>
          </div>

          {/* Daily Checklist */}
          <div className="space-y-4 rounded-xl border border-[#272f36] bg-[#15191d] p-5 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Daily Training Session</h2>
              <span className="font-mono text-xs text-emerald-400 tabular-nums">
                {completedCount} / {trainingPlan.tasks.length} completed
              </span>
            </div>

            <div className="space-y-2.5">
              {trainingPlan.tasks.map((task) => {
                const resolvedTheme = resolveTaskPuzzleTheme(task, trainingPlan.primaryWeakness);
                const themeLabel = formatDrillThemeLabel(resolvedTheme);
                const progress = Math.min(task.targetCount, task.progressCount ?? 0);
                return (
                  <div
                    key={task.id}
                    data-testid={`training-task-${task.id}`}
                    className={`flex flex-col justify-between gap-3 rounded-lg border p-3.5 transition-colors sm:flex-row sm:items-center ${
                      task.completed
                        ? 'border-emerald-500/30 bg-emerald-950/20 text-slate-400'
                        : 'border-[#272f36] bg-[#0e1113] text-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleTask(task.id)}
                      aria-label={`Mark "${task.title}" as ${task.completed ? 'incomplete' : 'completed'}`}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      {task.completed ? (
                        <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className={`text-sm font-semibold ${task.completed ? 'line-through' : 'text-white'}`}>
                            {task.title}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {task.category} · {themeLabel} · {progress}/{task.targetCount}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">{task.description}</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onLaunchTaskDrill(task)}
                      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        task.completed
                          ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      {task.completed ? 'Drill Again' : `Start Drill (${task.targetCount})`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#272f36] bg-[#15191d] p-10 text-center">
          <p className="text-sm text-slate-300">
            Click <strong>Generate Training Plan</strong> above to create your personalized study checklist.
          </p>
        </div>
      )}
    </div>
  );
};
