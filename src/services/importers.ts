import { parsePgnGame } from '../chess/pgn';
import type { GameRecord } from '../chess/types';

export interface ChessComArchiveEntry {
  url: string;
  year: string;
  month: string;
  label: string;
}

export interface ImportedGamePreview {
  id: string;
  source: 'chesscom' | 'lichess';
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  result: string;
  date: string;
  timeControl: string;
  rated?: boolean;
  pgn: string;
  url?: string;
}

export async function fetchChessComArchives(username: string): Promise<ChessComArchiveEntry[]> {
  const clean = username.trim().toLowerCase();
  if (!clean) throw new Error('Enter a Chess.com username.');

  const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`, {
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) {
    throw new Error(`Chess.com player "${username}" was not found.`);
  }
  if (res.status === 429) {
    throw new Error('Chess.com rate limit reached. Wait a few seconds and try again.');
  }
  if (!res.ok) {
    throw new Error(`Chess.com API error (${res.status}). Unable to fetch archives.`);
  }

  const data = (await res.json()) as { archives?: string[] };
  const archives = data.archives || [];
  if (archives.length === 0) {
    throw new Error(`No public game archives found for "${username}".`);
  }

  return archives
    .slice()
    .reverse()
    .map((url) => {
      const parts = url.split('/');
      const month = parts[parts.length - 1] || '01';
      const year = parts[parts.length - 2] || '2026';
      const dateObj = new Date(Number(year), Number(month) - 1, 1);
      const label = dateObj.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
      return { url, year, month, label };
    });
}

export async function fetchChessComMonthGames(archiveUrl: string): Promise<ImportedGamePreview[]> {
  if (!archiveUrl.startsWith('https://api.chess.com/pub/player/')) {
    throw new Error('Invalid Chess.com archive URL.');
  }

  const res = await fetch(archiveUrl, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) {
    throw new Error('Selected monthly archive is unavailable.');
  }
  if (res.status === 429) {
    throw new Error('Chess.com API rate limited. Please wait briefly and retry.');
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch Chess.com games (${res.status}).`);
  }

  const data = (await res.json()) as {
    games?: Array<{
      url?: string;
      pgn?: string;
      time_control?: string;
      time_class?: string;
      rated?: boolean;
      rules?: string;
      end_time?: number;
      white?: { username?: string; rating?: number; result?: string };
      black?: { username?: string; rating?: number; result?: string };
    }>;
  };

  const games = data.games || [];
  const previews: ImportedGamePreview[] = [];

  for (let i = games.length - 1; i >= 0; i--) {
    const g = games[i];
    if (!g.pgn) continue;
    if (g.rules && g.rules !== 'chess') continue; // Skip Chess960/variants cleanly or let parser flag if imported directly

    let result = '*';
    if (g.white?.result === 'win') result = '1-0';
    else if (g.black?.result === 'win') result = '0-1';
    else if (g.white?.result && ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(g.white.result)) {
      result = '1/2-1/2';
    }

    const date = g.end_time
      ? new Date(g.end_time * 1000).toISOString().slice(0, 10)
      : 'Unknown';

    previews.push({
      id: g.url || `chesscom_${i}_${date}`,
      source: 'chesscom',
      white: g.white?.username || 'White',
      black: g.black?.username || 'Black',
      whiteElo: g.white?.rating,
      blackElo: g.black?.rating,
      result,
      date,
      timeControl: `${g.time_class || ''} (${g.time_control || '?'})`.trim(),
      rated: g.rated,
      pgn: g.pgn,
      url: g.url,
    });
  }

  return previews;
}

export interface LichessFilterOptions {
  username: string;
  max?: number;
  perfType?: string; // bullet, blitz, rapid, classical
  rated?: 'all' | 'rated' | 'casual';
  sinceDate?: string; // YYYY-MM-DD
  untilDate?: string; // YYYY-MM-DD
}

export async function fetchLichessGames(opts: LichessFilterOptions): Promise<ImportedGamePreview[]> {
  const clean = opts.username.trim();
  if (!clean) throw new Error('Enter a Lichess username.');

  const params = new URLSearchParams();
  params.set('max', String(Math.min(50, Math.max(1, opts.max ?? 20))));
  params.set('pgnInJson', 'true');
  params.set('opening', 'true');

  if (opts.perfType && opts.perfType !== 'all') {
    params.set('perfType', opts.perfType);
  }
  if (opts.rated === 'rated') params.set('rated', 'true');
  if (opts.rated === 'casual') params.set('rated', 'false');
  if (opts.sinceDate) {
    const ms = Date.parse(opts.sinceDate);
    if (!Number.isNaN(ms)) params.set('since', String(ms));
  }
  if (opts.untilDate) {
    const ms = Date.parse(opts.untilDate);
    if (!Number.isNaN(ms)) params.set('until', String(ms + 86399999));
  }

  const res = await fetch(
    `https://lichess.org/api/games/user/${encodeURIComponent(clean)}?${params.toString()}`,
    {
      headers: { Accept: 'application/x-ndjson' },
    }
  );

  if (res.status === 404) {
    throw new Error(`Lichess user "${clean}" was not found.`);
  }
  if (res.status === 429) {
    throw new Error('Lichess API rate limit reached. Wait 1 minute before requesting more games.');
  }
  if (!res.ok) {
    throw new Error(`Lichess API error (${res.status}). Unable to export games.`);
  }

  const text = await res.text();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const previews: ImportedGamePreview[] = [];

  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as {
        id: string;
        variant?: string;
        rated?: boolean;
        speed?: string;
        status?: string;
        winner?: 'white' | 'black';
        createdAt?: number;
        pgn?: string;
        clock?: { initial: number; increment: number };
        players?: {
          white?: { user?: { name?: string }; rating?: number };
          black?: { user?: { name?: string }; rating?: number };
        };
      };

      if (!obj.pgn) continue;
      if (obj.variant && obj.variant !== 'standard') continue;

      const result =
        obj.winner === 'white'
          ? '1-0'
          : obj.winner === 'black'
            ? '0-1'
            : obj.status === 'draw' || obj.status === 'stalemate'
              ? '1/2-1/2'
              : '*';

      const tc = obj.clock
        ? `${obj.speed || ''} (${Math.round(obj.clock.initial / 60)}+${obj.clock.increment})`
        : obj.speed || 'unknown';

      previews.push({
        id: `lichess_${obj.id}`,
        source: 'lichess',
        white: obj.players?.white?.user?.name || 'Anonymous',
        black: obj.players?.black?.user?.name || 'Anonymous',
        whiteElo: obj.players?.white?.rating,
        blackElo: obj.players?.black?.rating,
        result,
        date: obj.createdAt ? new Date(obj.createdAt).toISOString().slice(0, 10) : 'Unknown',
        timeControl: tc,
        rated: obj.rated,
        pgn: obj.pgn,
        url: `https://lichess.org/${obj.id}`,
      });
    } catch {
      // Skip malformed NDJSON line
    }
  }

  return previews;
}

export function previewToGameRecord(preview: ImportedGamePreview, playerUsername?: string): GameRecord {
  const parsed = parsePgnGame(preview.pgn, {
    source: preview.source,
    playerUsername,
    idPrefix: preview.source,
  });
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return {
    ...parsed.game,
    headers: {
      ...parsed.game.headers,
      url: preview.url || parsed.game.headers.url,
    },
  };
}
