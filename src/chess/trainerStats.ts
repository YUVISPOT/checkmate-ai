import { updateGlicko2 } from './glicko2';
import { formatLichessTheme } from './lichessCsv';
import type { PuzzleTrainerProfile } from '../storage/db';

export interface ThemePerformanceRow {
  theme: string;
  label: string;
  attempts: number;
  solved: number;
  accuracyPct: number;
  avgTimeSec: number;
}

export function applyTrainerAttempt(params: {
  profile: PuzzleTrainerProfile;
  puzzleId: string;
  puzzleRating: number;
  puzzleRd: number;
  themes: string[];
  solved: boolean;
  solveTimeMs: number;
  mode: 'rated' | 'streak' | 'rush';
  streakScoreAfter?: number;
  rushScoreAfter?: number;
  now?: number;
}): {
  nextProfile: PuzzleTrainerProfile;
  ratingDelta: number;
} {
  const {
    profile,
    puzzleId,
    puzzleRating,
    puzzleRd,
    themes,
    solved,
    solveTimeMs,
    mode,
    streakScoreAfter,
    rushScoreAfter,
    now = Date.now(),
  } = params;

  const safeTime = Math.max(0, Math.round(solveTimeMs));
  let nextGlicko = profile.glicko;
  let ratingDelta = 0;
  let nextHistory = profile.ratingHistory;

  if (mode === 'rated') {
    const res = updateGlicko2(
      profile.glicko,
      puzzleRating,
      puzzleRd || 80,
      solved ? 1 : 0,
      now
    );
    nextGlicko = res.next;
    ratingDelta = res.delta;
    const nextIndex = (profile.ratingHistory[profile.ratingHistory.length - 1]?.index ?? 0) + 1;
    nextHistory = [
      ...profile.ratingHistory,
      {
        index: nextIndex,
        timestamp: now,
        rating: nextGlicko.rating,
        rd: nextGlicko.rd,
        delta: ratingDelta,
        puzzleId,
        puzzleRating,
        solved,
        mode,
      },
    ].slice(-400);
  }

  const nextThemeStats = { ...profile.themeStats };
  for (const rawTheme of themes) {
    if (!rawTheme) continue;
    const prev = nextThemeStats[rawTheme] || { attempts: 0, solved: 0, totalTimeMs: 0 };
    nextThemeStats[rawTheme] = {
      attempts: prev.attempts + 1,
      solved: prev.solved + (solved ? 1 : 0),
      totalTimeMs: prev.totalTimeMs + safeTime,
    };
  }

  const nextSolvedIds = solved
    ? Array.from(new Set([...profile.solvedPuzzleIds.slice(-900), puzzleId]))
    : profile.solvedPuzzleIds;

  return {
    nextProfile: {
      glicko: nextGlicko,
      ratingHistory: nextHistory,
      themeStats: nextThemeStats,
      totalAttempts: profile.totalAttempts + 1,
      totalSolved: profile.totalSolved + (solved ? 1 : 0),
      bestStreak:
        streakScoreAfter !== undefined
          ? Math.max(profile.bestStreak, streakScoreAfter)
          : profile.bestStreak,
      bestRushScore:
        rushScoreAfter !== undefined
          ? Math.max(profile.bestRushScore, rushScoreAfter)
          : profile.bestRushScore,
      solvedPuzzleIds: nextSolvedIds,
    },
    ratingDelta,
  };
}

export function computeThemePerformance(profile: PuzzleTrainerProfile): {
  allThemes: ThemePerformanceRow[];
  weakestThemes: ThemePerformanceRow[];
} {
  const rows: ThemePerformanceRow[] = Object.entries(profile.themeStats)
    .filter(([, s]) => s.attempts > 0)
    .map(([theme, s]) => ({
      theme,
      label: formatLichessTheme(theme),
      attempts: s.attempts,
      solved: s.solved,
      accuracyPct: Math.round((s.solved / Math.max(1, s.attempts)) * 100),
      avgTimeSec: Number((s.totalTimeMs / Math.max(1, s.attempts) / 1000).toFixed(1)),
    }));

  const allThemes = [...rows].sort(
    (a, b) => b.attempts - a.attempts || b.accuracyPct - a.accuracyPct
  );

  // Exclude purely length/outcome meta tags from "Weakest Themes" when tactical motifs exist
  const META_TAGS = new Set(['short', 'long', 'veryLong', 'oneMove', 'crushing', 'advantage', 'equality']);
  const tacticalRows = rows.filter((r) => !META_TAGS.has(r.theme));
  const candidatePool = tacticalRows.length > 0 ? tacticalRows : rows;

  const hasMultiAttempts = candidatePool.some((r) => r.attempts >= 2);
  const weakestThemes = [...candidatePool]
    .filter((r) => (hasMultiAttempts ? r.attempts >= 2 : r.attempts >= 1))
    .sort((a, b) => a.accuracyPct - b.accuracyPct || b.attempts - a.attempts)
    .slice(0, 6);

  return { allThemes, weakestThemes };
}
