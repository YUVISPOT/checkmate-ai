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

export interface WeaknessSummary {
  tacticalWeaknesses: Array<{ name: string; count: number; description: string }>;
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
  whiteStats: { games: number; winPct: number; avgAccuracy: number };
  blackStats: { games: number; winPct: number; avgAccuracy: number };
  bestOpening: OpeningStatRow | null;
  worstOpening: OpeningStatRow | null;
  openings: OpeningStatRow[];
  timeControls: TimeControlStatRow[];
  timeline: TimelinePoint[];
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

export function computePlayerStatistics(games: GameRecord[]): PlayerStatistics {
  const totalGames = games.length;
  const analyzed = games.filter((g) => Boolean(g.analysis)).sort((a, b) => a.importedAt - b.importedAt);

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
  let whiteWins = 0;
  let whiteAccSum = 0;

  let blackGames = 0;
  let blackWins = 0;
  let blackAccSum = 0;

  const openingMap = new Map<
    string,
    { eco: string; name: string; games: number; wins: number; draws: number; losses: number; accSum: number }
  >();
  const tcMap = new Map<string, { games: number; wins: number; accSum: number }>();
  const classificationTotals = { ...EMPTY_COUNTS };
  const motifCounts = new Map<string, number>();

  let openingIssues = 0;
  let middlegameIssues = 0;
  let endgameIssues = 0;
  let positionalIssues = 0;

  const timeline: TimelinePoint[] = [];

  for (const g of games) {
    const outcome = getOutcomeForColor(g.headers.result, g.playerPerspective);
    if (outcome !== 'unknown') {
      finishedGames++;
      if (outcome === 'win') wins++;
      else if (outcome === 'loss') losses++;
      else draws++;
    }
  }

  analyzed.forEach((g, idx) => {
    const analysis = g.analysis!;
    const side = g.playerPerspective;
    const acc = side === 'w' ? analysis.whiteAccuracy : analysis.blackAccuracy;
    const acpl = side === 'w' ? analysis.whiteAcpl : analysis.blackAcpl;
    const counts = side === 'w' ? analysis.counts.white : analysis.counts.black;
    const outcome = getOutcomeForColor(g.headers.result, side);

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
      if (outcome === 'win') whiteWins++;
    } else {
      blackGames++;
      blackAccSum += acc;
      if (outcome === 'win') blackWins++;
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
    const tcEntry = tcMap.get(tc) || { games: 0, wins: 0, accSum: 0 };
    tcEntry.games++;
    tcEntry.accSum += acc;
    if (outcome === 'win') tcEntry.wins++;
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

      if (m.tacticalMotifs.length === 0) {
        positionalIssues++;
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
      winRate: o.games > 0 ? Math.round(((o.wins + o.draws * 0.5) / o.games) * 100) : 0,
      avgAccuracy: o.games > 0 ? Number((o.accSum / o.games).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.games - a.games);

  const sortedByScore = [...openings].sort((a, b) => b.winRate - a.winRate || b.avgAccuracy - a.avgAccuracy);
  const bestOpening = sortedByScore[0] || null;
  const worstOpening = sortedByScore.length > 1 ? sortedByScore[sortedByScore.length - 1] : null;

  const timeControls: TimeControlStatRow[] = Array.from(tcMap.entries()).map(([category, tc]) => ({
    category: category.charAt(0).toUpperCase() + category.slice(1),
    games: tc.games,
    winRate: tc.games > 0 ? Math.round((tc.wins / tc.games) * 100) : 0,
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
  };

  const tacticalWeaknesses = Array.from(motifCounts.entries())
    .map(([name, count]) => ({
      name,
      count,
      description: MOTIF_DESCRIPTIONS[name] || 'Recurring tactical oversight in analyzed games.',
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const n = analyzed.length;
  return {
    totalGames,
    analyzedGames: n,
    wins,
    losses,
    draws,
    winPct: finishedGames > 0 ? Math.round((wins / finishedGames) * 100) : 0,
    lossPct: finishedGames > 0 ? Math.round((losses / finishedGames) * 100) : 0,
    drawPct: finishedGames > 0 ? Math.round((draws / finishedGames) * 100) : 0,
    avgAccuracy: n > 0 ? Number((accSum / n).toFixed(1)) : 0,
    avgAcpl: n > 0 ? Math.round(acplSum / n) : 0,
    blundersPerGame: n > 0 ? Number((blunders / n).toFixed(2)) : 0,
    mistakesPerGame: n > 0 ? Number((mistakes / n).toFixed(2)) : 0,
    inaccuraciesPerGame: n > 0 ? Number((inaccuracies / n).toFixed(2)) : 0,
    whiteStats: {
      games: whiteGames,
      winPct: whiteGames > 0 ? Math.round((whiteWins / whiteGames) * 100) : 0,
      avgAccuracy: whiteGames > 0 ? Number((whiteAccSum / whiteGames).toFixed(1)) : 0,
    },
    blackStats: {
      games: blackGames,
      winPct: blackGames > 0 ? Math.round((blackWins / blackGames) * 100) : 0,
      avgAccuracy: blackGames > 0 ? Number((blackAccSum / blackGames).toFixed(1)) : 0,
    },
    bestOpening,
    worstOpening,
    openings,
    timeControls,
    timeline,
    weaknesses: {
      tacticalWeaknesses,
      positionalIssues,
      endgameIssues,
      openingIssues,
      middlegameIssues,
    },
    classificationTotals,
  };
}
