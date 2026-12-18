import type { GameRecord, MoveClassification, PieceColor } from './types';

export interface OpeningStatRow {
  eco: string;
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  avgAccuracy: number;
}

export interface TimeControlStatRow {
  category: string;
  games: number;
  winRate: number;
  avgAccuracy: number;
}

export interface TimelinePoint {
  index: number;
  date: string;
  label: string;
  accuracy: number;
  acpl: number;
}

export interface ImprovementWindowSummary {
  windowSize: 20 | 50 | 100;
  sampleCount: number;
  avgAccuracy: number;
  avgAcpl: number;
  blundersPer10: number;
  winPct: number;
  accuracyDelta: number | null;
  acplDelta: number | null;
  trend: 'improving' | 'stable' | 'declining' | 'insufficient';
}

export interface WeaknessCategoryItem {
  name: string;
  count: number;
  description: string;
}

export interface WeaknessSummary {
  tacticalWeaknesses: WeaknessCategoryItem[];
  positionalWeaknesses: WeaknessCategoryItem[];
  endgameWeaknesses: WeaknessCategoryItem[];
  positionalIssues: number;
  endgameIssues: number;
  openingIssues: number;
  middlegameIssues: number;
}

export interface PlayerStatistics {
  totalGames: number;
  analyzedGames: number;
  wins: number;
  losses: number;
  draws: number;
  winPct: number;
  lossPct: number;
  drawPct: number;
  avgAccuracy: number;
  avgAcpl: number;
  blundersPerGame: number;
  mistakesPerGame: number;
  inaccuraciesPerGame: number;
  blundersPer10Games: number;
  mistakesPer10Games: number;
  inaccuraciesPer10Games: number;
  whiteStats: { games: number; winPct: number; avgAccuracy: number };
  blackStats: { games: number; winPct: number; avgAccuracy: number };
  bestOpening: OpeningStatRow | null;
  worstOpening: OpeningStatRow | null;
  openings: OpeningStatRow[];
  timeControls: TimeControlStatRow[];
  timeline: TimelinePoint[];
  acplTrend: Array<{ index: number; date: string; acpl: number; label: string }>;
  improvementWindows: {
    last20: ImprovementWindowSummary;
    last50: ImprovementWindowSummary;
    last100: ImprovementWindowSummary;
  };
  weaknesses: WeaknessSummary;
  classificationTotals: Record<MoveClassification, number>;
}

const EMPTY_COUNTS: Record<MoveClassification, number> = {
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

function getOutcomeForColor(
  result: GameRecord['headers']['result'],
  color: PieceColor
): 'win' | 'loss' | 'draw' | 'unknown' {
  if (result === '1/2-1/2') return 'draw';
  if (result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (result === '0-1') return color === 'b' ? 'win' : 'loss';
  return 'unknown';
}

function parseGameDateTimestamp(dateStr?: string): number | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{4})[.\-/](\d{1,2}|\?\?)[.\-/](\d{1,2}|\?\?)/);
  if (match) {
    const year = Number(match[1]);
    const month = match[2] === '??' ? 1 : Math.max(1, Math.min(12, Number(match[2])));
    const day = match[3] === '??' ? 1 : Math.max(1, Math.min(31, Number(match[3])));
    return Date.UTC(year, month - 1, day);
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function computeWinRatePct(wins: number, draws: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round(((wins + draws * 0.5) / total) * 100);
}

function summarizeSlice(games: GameRecord[]): {
  avgAccuracy: number;
  avgAcpl: number;
  blundersPer10: number;
  winPct: number;
} {
  if (games.length === 0) {
    return { avgAccuracy: 0, avgAcpl: 0, blundersPer10: 0, winPct: 0 };
  }
  let accSum = 0;
  let acplSum = 0;
  let blunders = 0;
  let finished = 0;
  let sliceWins = 0;
  let sliceDraws = 0;

  for (const g of games) {
    const analysis = g.analysis!;
    const side = g.playerPerspective;
    accSum += side === 'w' ? analysis.whiteAccuracy : analysis.blackAccuracy;
    acplSum += side === 'w' ? analysis.whiteAcpl : analysis.blackAcpl;
    blunders += side === 'w' ? analysis.counts.white.Blunder : analysis.counts.black.Blunder;
    const outcome = getOutcomeForColor(g.headers.result, side);
    if (outcome !== 'unknown') {
      finished++;
      if (outcome === 'win') sliceWins++;
      else if (outcome === 'draw') sliceDraws++;
    }
  }

  return {
    avgAccuracy: Number((accSum / games.length).toFixed(1)),
    avgAcpl: Math.round(acplSum / games.length),
    blundersPer10: Number(((blunders / games.length) * 10).toFixed(1)),
    winPct: computeWinRatePct(sliceWins, sliceDraws, finished),
  };
}

function computeImprovementWindow(
  analyzed: GameRecord[],
  windowSize: 20 | 50 | 100
): ImprovementWindowSummary {
  const recent = analyzed.slice(-windowSize);
  const currentStats = summarizeSlice(recent);

  let baselineSlice: GameRecord[] = [];
  let comparisonSlice: GameRecord[] = recent;

  if (analyzed.length > windowSize) {
    baselineSlice = analyzed.slice(Math.max(0, analyzed.length - windowSize * 2), analyzed.length - windowSize);
  } else if (recent.length >= 4) {
    const mid = Math.floor(recent.length / 2);
    baselineSlice = recent.slice(0, mid);
    comparisonSlice = recent.slice(mid);
  }

  let accuracyDelta: number | null = null;
  let acplDelta: number | null = null;
  let trend: ImprovementWindowSummary['trend'] = 'insufficient';

  if (baselineSlice.length >= 2 && comparisonSlice.length >= 2) {
    const prev = summarizeSlice(baselineSlice);
    const curr = summarizeSlice(comparisonSlice);
    accuracyDelta = Number((curr.avgAccuracy - prev.avgAccuracy).toFixed(1));
    acplDelta = Math.round(curr.avgAcpl - prev.avgAcpl);

    if (accuracyDelta >= 1.0 || acplDelta <= -4) trend = 'improving';
    else if (accuracyDelta <= -1.0 || acplDelta >= 4) trend = 'declining';
    else trend = 'stable';
  }

  return {
    windowSize,
    sampleCount: recent.length,
    avgAccuracy: currentStats.avgAccuracy,
    avgAcpl: currentStats.avgAcpl,
    blundersPer10: currentStats.blundersPer10,
    winPct: currentStats.winPct,
    accuracyDelta,
    acplDelta,
    trend,
  };
}

export function computePlayerStatistics(games: GameRecord[]): PlayerStatistics {
  const totalGames = games.length;
  // Strictly compute all statistics from Stockfish-analyzed games only
  const analyzed = games
    .filter((g) => Boolean(g.analysis))
    .sort((a, b) => {
      const dateA = parseGameDateTimestamp(a.headers.date) ?? a.importedAt;
      const dateB = parseGameDateTimestamp(b.headers.date) ?? b.importedAt;
      if (dateA !== dateB) return dateA - dateB;
      return a.importedAt - b.importedAt;
    });

  let wins = 0;
  let losses = 0;
  let draws = 0;
  let finishedGames = 0;

  let accSum = 0;
  let acplSum = 0;
  let blunders = 0;
  let mistakes = 0;
  let inaccuracies = 0;

  let whiteGames = 0;
  let whiteFinished = 0;
  let whiteWins = 0;
  let whiteDraws = 0;
  let whiteAccSum = 0;

  let blackGames = 0;
  let blackFinished = 0;
  let blackWins = 0;
  let blackDraws = 0;
  let blackAccSum = 0;

  const openingMap = new Map<
    string,
    { eco: string; name: string; games: number; wins: number; draws: number; losses: number; accSum: number }
  >();
  const tcMap = new Map<string, { games: number; wins: number; draws: number; losses: number; accSum: number }>();
  const classificationTotals = { ...EMPTY_COUNTS };
  const motifCounts = new Map<string, number>();
  const positionalCounts = new Map<string, number>();
  const endgameCounts = new Map<string, number>();

  let openingIssues = 0;
  let middlegameIssues = 0;
  let endgameIssues = 0;
  let positionalIssues = 0;

  const timeline: TimelinePoint[] = [];

  analyzed.forEach((g, idx) => {
    const analysis = g.analysis!;
    const side = g.playerPerspective;
    const acc = side === 'w' ? analysis.whiteAccuracy : analysis.blackAccuracy;
    const acpl = side === 'w' ? analysis.whiteAcpl : analysis.blackAcpl;
    const counts = side === 'w' ? analysis.counts.white : analysis.counts.black;
    const outcome = getOutcomeForColor(g.headers.result, side);

    if (outcome !== 'unknown') {
      finishedGames++;
      if (outcome === 'win') wins++;
      else if (outcome === 'loss') losses++;
      else draws++;
    }

    accSum += acc;
    acplSum += acpl;
    blunders += counts.Blunder;
    mistakes += counts.Mistake;
    inaccuracies += counts.Inaccuracy;

    (Object.keys(counts) as MoveClassification[]).forEach((k) => {
      classificationTotals[k] += counts[k];
    });

    if (side === 'w') {
      whiteGames++;
      whiteAccSum += acc;
      if (outcome !== 'unknown') {
        whiteFinished++;
        if (outcome === 'win') whiteWins++;
        else if (outcome === 'draw') whiteDraws++;
      }
    } else {
      blackGames++;
      blackAccSum += acc;
      if (outcome !== 'unknown') {
        blackFinished++;
        if (outcome === 'win') blackWins++;
        else if (outcome === 'draw') blackDraws++;
      }
    }

    // Opening breakdown
    const opKey = `${analysis.opening.eco}:${analysis.opening.name}`;
    const opEntry = openingMap.get(opKey) || {
      eco: analysis.opening.eco,
      name: analysis.opening.name,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      accSum: 0,
    };
    opEntry.games++;
    opEntry.accSum += acc;
    if (outcome === 'win') opEntry.wins++;
    else if (outcome === 'draw') opEntry.draws++;
    else if (outcome === 'loss') opEntry.losses++;
    openingMap.set(opKey, opEntry);

    // Time control breakdown
    const tc = g.headers.timeCategory || 'unknown';
    const tcEntry = tcMap.get(tc) || { games: 0, wins: 0, draws: 0, losses: 0, accSum: 0 };
    tcEntry.games++;
    tcEntry.accSum += acc;
    if (outcome === 'win') tcEntry.wins++;
    else if (outcome === 'draw') tcEntry.draws++;
    else if (outcome === 'loss') tcEntry.losses++;
    tcMap.set(tc, tcEntry);

    // Weaknesses by phase & motif
    for (const m of analysis.moves) {
      if (m.color !== side) continue;
      const isError =
        m.classification === 'Inaccuracy' ||
        m.classification === 'Mistake' ||
        m.classification === 'Blunder' ||
        m.classification === 'Missed Win';
      if (!isError) continue;

      if (m.phase === 'opening') openingIssues++;
      else if (m.phase === 'middlegame') middlegameIssues++;
      else endgameIssues++;

      if (m.phase === 'endgame') {
        const endKey =
          m.classification === 'Missed Win'
            ? 'Missed Endgame Conversion'
            : m.classification === 'Blunder'
              ? 'Endgame Blunders'
              : 'Endgame Technique Slip';
        endgameCounts.set(endKey, (endgameCounts.get(endKey) || 0) + 1);
      }

      if (m.tacticalMotifs.length === 0) {
        positionalIssues++;
        if (m.phase === 'opening') {
          positionalCounts.set(
            'Opening Strategy Drift',
            (positionalCounts.get('Opening Strategy Drift') || 0) + 1
          );
        } else if (m.phase === 'middlegame') {
          const posKey =
            m.classification === 'Inaccuracy'
              ? 'Middlegame Positional Inaccuracy'
              : 'Middlegame Strategic Slip';
          positionalCounts.set(posKey, (positionalCounts.get(posKey) || 0) + 1);
        } else {
          positionalCounts.set(
            'Endgame Positional Misjudgment',
            (positionalCounts.get('Endgame Positional Misjudgment') || 0) + 1
          );
        }
      } else {
        for (const motif of m.tacticalMotifs) {
          motifCounts.set(motif.type, (motifCounts.get(motif.type) || 0) + 1);
        }
      }
    }

    timeline.push({
      index: idx + 1,
      date: g.headers.date,
      label: `${g.headers.white} vs ${g.headers.black}`,
      accuracy: Number(acc.toFixed(1)),
      acpl: Math.round(acpl),
    });
  });

  const openings: OpeningStatRow[] = Array.from(openingMap.values())
    .map((o) => ({
      eco: o.eco,
      name: o.name,
      games: o.games,
      wins: o.wins,
      draws: o.draws,
      losses: o.losses,
      winRate: computeWinRatePct(o.wins, o.draws, o.wins + o.draws + o.losses),
      avgAccuracy: o.games > 0 ? Number((o.accSum / o.games).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.games - a.games);

  const sortedByScore = [...openings].sort((a, b) => b.winRate - a.winRate || b.avgAccuracy - a.avgAccuracy);
  const bestOpening = sortedByScore[0] || null;
  const worstOpening = sortedByScore.length > 1 ? sortedByScore[sortedByScore.length - 1] : null;

  const timeControls: TimeControlStatRow[] = Array.from(tcMap.entries()).map(([category, tc]) => ({
    category: category.charAt(0).toUpperCase() + category.slice(1),
    games: tc.games,
    winRate: computeWinRatePct(tc.wins, tc.draws, tc.wins + tc.draws + tc.losses),
    avgAccuracy: tc.games > 0 ? Number((tc.accSum / tc.games).toFixed(1)) : 0,
  }));

  const MOTIF_DESCRIPTIONS: Record<string, string> = {
    'Hanging Piece': 'Leaving pieces undefended or failing to spot undefended opponent targets.',
    Fork: 'Missing knight or queen double attacks against two valuable targets.',
    'Missed Capture': 'Overlooking free material or favorable tactical captures.',
    Pin: 'Allowing pieces to be pinned to the king or queen along open files/diagonals.',
    'Checkmate Threat': 'Overlooking mating nets around the king.',
    'Missed Mate': 'Missing forced checkmate sequences in winning positions.',
    Skewer: 'Allowing long-range sliders to skewer high-value pieces.',
    'Back Rank Weakness': 'Leaving back-rank mate threats unaddressed without luft or guard.',
  };

  const POSITIONAL_DESCRIPTIONS: Record<string, string> = {
    'Opening Strategy Drift': 'Suboptimal development, pawn breaks, or king-safety timing in the opening.',
    'Middlegame Positional Inaccuracy': 'Minor piece-placement, square-control, or pawn-structure slips.',
    'Middlegame Strategic Slip': 'Significant strategic concessions without an immediate tactical refutation.',
    'Endgame Positional Misjudgment': 'King activity, opposition, or pawn-structure errors in the endgame.',
  };

  const ENDGAME_DESCRIPTIONS: Record<string, string> = {
    'Endgame Blunders': 'Decisive evaluation drops with few pieces left on the board.',
    'Missed Endgame Conversion': 'Letting a clearly winning endgame slip into a draw or loss.',
    'Endgame Technique Slip': 'Suboptimal king activation, rook placement, or pawn pushes.',
  };

  const tacticalWeaknesses: WeaknessCategoryItem[] = Array.from(motifCounts.entries())
    .map(([name, count]) => ({
      name,
      count,
      description: MOTIF_DESCRIPTIONS[name] || 'Recurring tactical oversight in analyzed games.',
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const positionalWeaknesses: WeaknessCategoryItem[] = Array.from(positionalCounts.entries())
    .map(([name, count]) => ({
      name,
      count,
      description: POSITIONAL_DESCRIPTIONS[name] || 'Positional concession detected by Stockfish evaluation.',
    }))
    .sort((a, b) => b.count - a.count);

  const endgameWeaknesses: WeaknessCategoryItem[] = Array.from(endgameCounts.entries())
    .map(([name, count]) => ({
      name,
      count,
      description: ENDGAME_DESCRIPTIONS[name] || 'Endgame error detected in Stockfish review.',
    }))
    .sort((a, b) => b.count - a.count);

  const n = analyzed.length;
  return {
    totalGames,
    analyzedGames: n,
    wins,
    losses,
    draws,
    winPct: computeWinRatePct(wins, draws, finishedGames),
    lossPct: finishedGames > 0 ? Math.round((losses / finishedGames) * 100) : 0,
    drawPct: finishedGames > 0 ? Math.round((draws / finishedGames) * 100) : 0,
    avgAccuracy: n > 0 ? Number((accSum / n).toFixed(1)) : 0,
    avgAcpl: n > 0 ? Math.round(acplSum / n) : 0,
    blundersPerGame: n > 0 ? Number((blunders / n).toFixed(2)) : 0,
    mistakesPerGame: n > 0 ? Number((mistakes / n).toFixed(2)) : 0,
    inaccuraciesPerGame: n > 0 ? Number((inaccuracies / n).toFixed(2)) : 0,
    blundersPer10Games: n > 0 ? Number(((blunders / n) * 10).toFixed(1)) : 0,
    mistakesPer10Games: n > 0 ? Number(((mistakes / n) * 10).toFixed(1)) : 0,
    inaccuraciesPer10Games: n > 0 ? Number(((inaccuracies / n) * 10).toFixed(1)) : 0,
    whiteStats: {
      games: whiteGames,
      winPct: computeWinRatePct(whiteWins, whiteDraws, whiteFinished),
      avgAccuracy: whiteGames > 0 ? Number((whiteAccSum / whiteGames).toFixed(1)) : 0,
    },
    blackStats: {
      games: blackGames,
      winPct: computeWinRatePct(blackWins, blackDraws, blackFinished),
      avgAccuracy: blackGames > 0 ? Number((blackAccSum / blackGames).toFixed(1)) : 0,
    },
    bestOpening,
    worstOpening,
    openings,
    timeControls,
    timeline,
    acplTrend: timeline.map((t) => ({
      index: t.index,
      date: t.date,
      acpl: t.acpl,
      label: t.label,
    })),
    improvementWindows: {
      last20: computeImprovementWindow(analyzed, 20),
      last50: computeImprovementWindow(analyzed, 50),
      last100: computeImprovementWindow(analyzed, 100),
    },
    weaknesses: {
      tacticalWeaknesses,
      positionalWeaknesses,
      endgameWeaknesses,
      positionalIssues,
      endgameIssues,
      openingIssues,
      middlegameIssues,
    },
    classificationTotals,
  };
}
