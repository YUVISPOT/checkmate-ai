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
  timestampMs?: number;
  timeControl: string;
  timeClass?: string;
  rated?: boolean;
  pgn: string;
  url?: string;
}

export interface ImportProgressUpdate {
  fetchedCount: number;
  pagesCompleted: number;
  totalPages?: number;
  currentLabel: string;
  nextCursor: string | number | null;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Import cancelled', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Import cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRateLimitRetry(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  maxRetries = 3
): Promise<Response> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Import cancelled', 'AbortError');
    }
    const res = await fetch(url, { ...init, signal });
    if (res.status === 429 && attempt < maxRetries) {
      const retryHeader = Number(res.headers.get('Retry-After') || '0');
      const delayMs = retryHeader > 0 ? Math.min(15000, retryHeader * 1000) : 1500 * Math.pow(2, attempt);
      attempt++;
      await sleepWithAbort(delayMs, signal);
      continue;
    }
    return res;
  }
}

export async function fetchChessComArchives(
  username: string,
  signal?: AbortSignal
): Promise<ChessComArchiveEntry[]> {
  const clean = username.trim().toLowerCase();
  if (!clean) throw new Error('Enter a Chess.com username.');

  const res = await fetchWithRateLimitRetry(
    `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`,
    { headers: { Accept: 'application/json' } },
    signal
  );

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

export interface ChessComGameFilter {
  perfType?: string; // all | bullet | blitz | rapid | classical | daily
  rated?: 'all' | 'rated' | 'casual';
  sinceDate?: string; // YYYY-MM-DD
  untilDate?: string; // YYYY-MM-DD
}

export function filterImportedPreview(
  preview: ImportedGamePreview,
  filter?: ChessComGameFilter
): boolean {
  if (!filter) return true;
  if (filter.perfType && filter.perfType !== 'all') {
    const tc = (preview.timeClass || preview.timeControl || '').toLowerCase();
    if (!tc.includes(filter.perfType.toLowerCase())) return false;
  }
  if (filter.rated === 'rated' && preview.rated !== true) return false;
  if (filter.rated === 'casual' && preview.rated !== false) return false;
  if (filter.sinceDate && preview.date !== 'Unknown' && preview.date < filter.sinceDate) return false;
  if (filter.untilDate && preview.date !== 'Unknown' && preview.date > filter.untilDate) return false;
  return true;
}

export async function fetchChessComMonthGames(
  archiveUrl: string,
  filter?: ChessComGameFilter,
  signal?: AbortSignal
): Promise<ImportedGamePreview[]> {
  if (!archiveUrl.startsWith('https://api.chess.com/pub/player/')) {
    throw new Error('Invalid Chess.com archive URL.');
  }

  const res = await fetchWithRateLimitRetry(
    archiveUrl,
    { headers: { Accept: 'application/json' } },
    signal
  );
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
    if (g.rules && g.rules !== 'chess') continue;

    let result = '*';
    if (g.white?.result === 'win') result = '1-0';
    else if (g.black?.result === 'win') result = '0-1';
    else if (
      g.white?.result &&
      ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(
        g.white.result
      )
    ) {
      result = '1/2-1/2';
    }

    const timestampMs = g.end_time ? g.end_time * 1000 : undefined;
    const date = timestampMs ? new Date(timestampMs).toISOString().slice(0, 10) : 'Unknown';

    const preview: ImportedGamePreview = {
      id: g.url || `chesscom_${i}_${date}`,
      source: 'chesscom',
      white: g.white?.username || 'White',
      black: g.black?.username || 'Black',
      whiteElo: g.white?.rating,
      blackElo: g.black?.rating,
      result,
      date,
      timestampMs,
      timeControl: `${g.time_class || ''} (${g.time_control || '?'})`.trim(),
      timeClass: g.time_class,
      rated: g.rated,
      pgn: g.pgn,
      url: g.url,
    };

    if (filterImportedPreview(preview, filter)) {
      previews.push(preview);
    }
  }

  return previews;
}

/**
 * Paginated multi-archive Chess.com importer with date filtering, rate-limit backoff,
 * cancellation, and resume checkpoint index support.
 */
export async function fetchChessComPaginatedHistory(params: {
  username: string;
  archives?: ChessComArchiveEntry[];
  filter?: ChessComGameFilter;
  maxGames?: number; // undefined = unlimited within filtered archives
  startArchiveIndex?: number;
  signal?: AbortSignal;
  onProgress?: (update: ImportProgressUpdate) => void;
  onBatch?: (batch: ImportedGamePreview[]) => Promise<void> | void;
}): Promise<{
  games: ImportedGamePreview[];
  nextArchiveIndex: number | null;
  exhausted: boolean;
}> {
  const archives = params.archives || (await fetchChessComArchives(params.username, params.signal));
  const startMonth = params.filter?.sinceDate?.slice(0, 7); // YYYY-MM
  const endMonth = params.filter?.untilDate?.slice(0, 7);

  const matchingArchives = archives.filter((a) => {
    const ym = `${a.year}-${a.month.padStart(2, '0')}`;
    if (startMonth && ym < startMonth) return false;
    if (endMonth && ym > endMonth) return false;
    return true;
  });

  const allGames: ImportedGamePreview[] = [];
  const startIdx = Math.max(0, params.startArchiveIndex ?? 0);

  for (let idx = startIdx; idx < matchingArchives.length; idx++) {
    if (params.signal?.aborted) {
      return { games: allGames, nextArchiveIndex: idx, exhausted: false };
    }

    const archive = matchingArchives[idx];
    const batch = await fetchChessComMonthGames(archive.url, params.filter, params.signal);

    let accepted = batch;
    if (params.maxGames && allGames.length + batch.length > params.maxGames) {
      accepted = batch.slice(0, params.maxGames - allGames.length);
    }

    allGames.push(...accepted);
    if (params.onBatch && accepted.length > 0) {
      await params.onBatch(accepted);
    }

    const nextIdx = idx + 1 < matchingArchives.length ? idx + 1 : null;
    params.onProgress?.({
      fetchedCount: allGames.length,
      pagesCompleted: idx + 1,
      totalPages: matchingArchives.length,
      currentLabel: archive.label,
      nextCursor: nextIdx,
    });

    if (params.maxGames && allGames.length >= params.maxGames) {
      return { games: allGames, nextArchiveIndex: nextIdx, exhausted: nextIdx === null };
    }

    if (nextIdx !== null) {
      await sleepWithAbort(120, params.signal);
    }
  }

  return { games: allGames, nextArchiveIndex: null, exhausted: true };
}

export interface LichessFilterOptions {
  username: string;
  max?: number;
  perfType?: string; // bullet, blitz, rapid, classical
  rated?: 'all' | 'rated' | 'casual';
  sinceDate?: string; // YYYY-MM-DD
  untilDate?: string; // YYYY-MM-DD
  untilMs?: number;
}

function parseLichessNdjson(text: string): ImportedGamePreview[] {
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
        timestampMs: obj.createdAt,
        timeControl: tc,
        timeClass: obj.speed,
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

export async function fetchLichessGames(
  opts: LichessFilterOptions,
  signal?: AbortSignal
): Promise<ImportedGamePreview[]> {
  const clean = (opts.username || '').trim();
  if (!clean) throw new Error('Enter a Lichess username.');

  const params = new URLSearchParams();
  params.set('max', String(Math.max(1, Math.min(300, opts.max ?? 100))));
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
  if (typeof opts.untilMs === 'number' && Number.isFinite(opts.untilMs)) {
    params.set('until', String(opts.untilMs));
  } else if (opts.untilDate) {
    const ms = Date.parse(opts.untilDate);
    if (!Number.isNaN(ms)) params.set('until', String(ms + 86399999));
  }

  const res = await fetchWithRateLimitRetry(
    `https://lichess.org/api/games/user/${encodeURIComponent(clean)}?${params.toString()}`,
    { headers: { Accept: 'application/x-ndjson' } },
    signal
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
  return parseLichessNdjson(text);
}

/**
 * Paginated Lichess history exporter iterating backwards with `until` timestamp cursor
 * so large histories can be imported safely without hitting artificial 25-game caps.
 */
export async function fetchLichessPaginatedHistory(params: {
  filter: LichessFilterOptions;
  pageSize?: number;
  maxGames?: number; // undefined = fetch full matching history
  resumeUntilMs?: number | null;
  signal?: AbortSignal;
  onProgress?: (update: ImportProgressUpdate) => void;
  onBatch?: (batch: ImportedGamePreview[]) => Promise<void> | void;
}): Promise<{
  games: ImportedGamePreview[];
  nextUntilMs: number | null;
  exhausted: boolean;
}> {
  const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 100));
  const allGames: ImportedGamePreview[] = [];
  const seenIds = new Set<string>();
  let cursorUntil: number | undefined = params.resumeUntilMs ?? undefined;
  let page = 0;

  while (true) {
    if (params.signal?.aborted) {
      return { games: allGames, nextUntilMs: cursorUntil ?? null, exhausted: false };
    }

    const remaining = params.maxGames ? params.maxGames - allGames.length : pageSize;
    const batchMax = Math.min(pageSize, Math.max(1, remaining));

    const batch = await fetchLichessGames(
      {
        ...params.filter,
        max: batchMax,
        untilMs: cursorUntil,
      },
      params.signal
    );

    page++;
    const fresh = batch.filter((g) => !seenIds.has(g.id));
    for (const g of fresh) seenIds.add(g.id);

    allGames.push(...fresh);
    if (params.onBatch && fresh.length > 0) {
      await params.onBatch(fresh);
    }

    const oldestTs = batch.reduce<number | null>(
      (min, g) => (g.timestampMs && (min === null || g.timestampMs < min) ? g.timestampMs : min),
      null
    );
    const nextCursor = oldestTs !== null ? oldestTs - 1 : null;
    const hitEnd = batch.length < batchMax || fresh.length === 0 || nextCursor === null;
    const hitCap = Boolean(params.maxGames && allGames.length >= params.maxGames);

    params.onProgress?.({
      fetchedCount: allGames.length,
      pagesCompleted: page,
      currentLabel: `Page ${page} (${allGames[allGames.length - 1]?.date || 'latest'})`,
      nextCursor: hitEnd ? null : nextCursor,
    });

    if (hitEnd || hitCap) {
      return {
        games: allGames,
        nextUntilMs: hitEnd ? null : nextCursor,
        exhausted: hitEnd,
      };
    }

    cursorUntil = nextCursor ?? undefined;
    await sleepWithAbort(350, params.signal);
  }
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
