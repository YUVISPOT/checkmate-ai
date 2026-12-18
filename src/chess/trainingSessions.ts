import { formatLichessTheme } from './lichessCsv';
import type { TrainingPlan, TrainingTask } from './types';

export interface PuzzleDrillSession {
  taskId: string;
  taskTitle: string;
  theme: string;
  themeLabel: string;
  targetCount: number;
  solvedCount: number;
  startedAt: number;
}

const KEYWORD_THEME_RULES: Array<{ pattern: RegExp; theme: string }> = [
  { pattern: /\bhanging[- ]?piece|undefended\b/i, theme: 'hangingPiece' },
  { pattern: /\bfork|double[- ]?attack\b/i, theme: 'fork' },
  { pattern: /\bpin(s|ned|ning)?\b/i, theme: 'pin' },
  { pattern: /\bskewer\b/i, theme: 'skewer' },
  { pattern: /\bdiscovered\b/i, theme: 'discoveredAttack' },
  { pattern: /\bback[- ]?rank\b/i, theme: 'backRankMate' },
  { pattern: /\bmate[- ]?in[- ]?1|1[- ]?move mate|one[- ]?move\b/i, theme: 'mateIn1' },
  { pattern: /\bcheckmate|mating|mate\b/i, theme: 'mateIn2' },
  { pattern: /\bdeflect|decoy\b/i, theme: 'deflection' },
  { pattern: /\bsacrifice\b/i, theme: 'sacrifice' },
  { pattern: /\btrapped\b/i, theme: 'trappedPiece' },
  { pattern: /\bpromot/i, theme: 'promotion' },
  { pattern: /\bendgame|king opposition|passed pawn\b/i, theme: 'endgame' },
  { pattern: /\bopening|repertoire|theory\b/i, theme: 'opening' },
  { pattern: /\bblunder|threat|check|calculat/i, theme: 'short' },
];

export function resolveTaskPuzzleTheme(
  task: Pick<TrainingTask, 'title' | 'category' | 'description' | 'puzzleTheme'>,
  primaryWeakness?: string
): string {
  if (task.puzzleTheme && task.puzzleTheme.trim()) {
    return task.puzzleTheme.trim();
  }

  const taskText = `${task.title} ${task.description}`;
  for (const rule of KEYWORD_THEME_RULES) {
    if (rule.pattern.test(taskText)) {
      return rule.theme;
    }
  }

  if (task.category === 'Endgame') return 'endgame';
  if (task.category === 'Opening') return 'opening';

  if (primaryWeakness) {
    for (const rule of KEYWORD_THEME_RULES) {
      if (rule.pattern.test(primaryWeakness)) {
        return rule.theme;
      }
    }
  }

  if (task.category === 'Calculation') return 'short';
  return 'middlegame';
}

export function formatDrillThemeLabel(theme: string): string {
  if (!theme || theme === 'all') return 'Mixed Tactics';
  return formatLichessTheme(theme);
}

export function createPuzzleDrillSession(
  task: TrainingTask,
  primaryWeakness?: string
): PuzzleDrillSession {
  const theme = resolveTaskPuzzleTheme(task, primaryWeakness);
  return {
    taskId: task.id,
    taskTitle: task.title,
    theme,
    themeLabel: formatDrillThemeLabel(theme),
    targetCount: Math.max(1, task.targetCount || 5),
    solvedCount: Math.max(0, task.progressCount || 0),
    startedAt: Date.now(),
  };
}

export function advancePuzzleDrillSession(params: {
  session: PuzzleDrillSession;
  plan: TrainingPlan | null;
}): {
  nextSession: PuzzleDrillSession;
  nextPlan: TrainingPlan | null;
  justCompleted: boolean;
} {
  const { session, plan } = params;
  const nextSolved = session.solvedCount + 1;
  const justCompleted =
    session.solvedCount < session.targetCount && nextSolved >= session.targetCount;

  const nextSession: PuzzleDrillSession = {
    ...session,
    solvedCount: nextSolved,
  };

  if (!plan) {
    return { nextSession, nextPlan: null, justCompleted };
  }

  const targetExists = plan.tasks.some((t) => t.id === session.taskId);
  if (!targetExists) {
    return { nextSession, nextPlan: plan, justCompleted };
  }

  const nextPlan: TrainingPlan = {
    ...plan,
    tasks: plan.tasks.map((t) => {
      if (t.id !== session.taskId) return t;
      const reached = nextSolved >= t.targetCount;
      return {
        ...t,
        progressCount: nextSolved,
        completed: t.completed || reached,
      };
    }),
  };

  return { nextSession, nextPlan, justCompleted };
}
