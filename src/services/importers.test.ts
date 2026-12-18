import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchChessComPaginatedHistory,
  fetchLichessPaginatedHistory,
  filterImportedPreview,
} from './importers';

test('fetchChessComPaginatedHistory handles 429 retry, date/time-control filters, and archive cursor pagination', async () => {
  const prevFetch = globalThis.fetch;
  let archiveMonthCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/games/archives')) {
      return new Response(
        JSON.stringify({
          archives: [
            'https://api.chess.com/pub/player/hero/games/2025/12',
            'https://api.chess.com/pub/player/hero/games/2026/01',
            'https://api.chess.com/pub/player/hero/games/2026/02',
          ],
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/2026/02')) {
      archiveMonthCalls++;
      if (archiveMonthCalls === 1) {
        return new Response('Rate limited', {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return new Response(
        JSON.stringify({
          games: [
            {
              url: 'https://www.chess.com/game/live/101',
              pgn: '[White "Hero"][Black "Rival"][Result "1-0"]\n1. e4 e5 1-0',
              time_control: '180+2',
              time_class: 'blitz',
              rated: true,
              rules: 'chess',
              end_time: Math.floor(Date.parse('2026-02-15T12:00:00Z') / 1000),
              white: { username: 'Hero', rating: 1500, result: 'win' },
              black: { username: 'Rival', rating: 1490, result: 'resigned' },
            },
            {
              url: 'https://www.chess.com/game/live/102',
              pgn: '[White "Hero"][Black "Rival"][Result "1-0"]\n1. d4 d5 1-0',
              time_control: '60+0',
              time_class: 'bullet',
              rated: true,
              rules: 'chess',
              end_time: Math.floor(Date.parse('2026-02-10T12:00:00Z') / 1000),
              white: { username: 'Hero', rating: 1480, result: 'win' },
              black: { username: 'Rival', rating: 1470, result: 'resigned' },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (url.endsWith('/2026/01')) {
      return new Response(
        JSON.stringify({
          games: [
            {
              url: 'https://www.chess.com/game/live/103',
              pgn: '[White "Other"][Black "Hero"][Result "0-1"]\n1. c4 e5 0-1',
              time_control: '180',
              time_class: 'blitz',
              rated: false,
              rules: 'chess',
              end_time: Math.floor(Date.parse('2026-01-20T12:00:00Z') / 1000),
              white: { username: 'Other', rating: 1450, result: 'resigned' },
              black: { username: 'Hero', rating: 1510, result: 'win' },
            },
          ],
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ games: [] }), { status: 200 });
  }) as typeof fetch;

  try {
    const res = await fetchChessComPaginatedHistory({
      username: 'hero',
      filter: {
        perfType: 'blitz',
        sinceDate: '2026-01-01',
        untilDate: '2026-02-28',
      },
    });
    assert.equal(res.exhausted, true);
    // 2025/12 skipped by sinceDate; bullet game 102 filtered out; blitz games 101 & 103 kept
    assert.equal(res.games.length, 2);
    assert.deepEqual(
      res.games.map((g) => g.id),
      ['https://www.chess.com/game/live/101', 'https://www.chess.com/game/live/103']
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('fetchLichessPaginatedHistory paginates via untilMs cursor without artificial 25-game limit', async () => {
  const prevFetch = globalThis.fetch;
  const pageCalls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    pageCalls.push(url);
    if (pageCalls.length === 1) {
      const p1 = [
        JSON.stringify({
          id: 'g1',
          variant: 'standard',
          rated: true,
          speed: 'rapid',
          status: 'mate',
          winner: 'white',
          createdAt: Date.parse('2026-02-05T10:00:00Z'),
          pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0',
          players: { white: { user: { name: 'Hero' }, rating: 1600 }, black: { user: { name: 'B' }, rating: 1580 } },
        }),
        JSON.stringify({
          id: 'g2',
          variant: 'standard',
          rated: true,
          speed: 'rapid',
          status: 'draw',
          createdAt: Date.parse('2026-02-04T10:00:00Z'),
          pgn: '1. d4 d5 1/2-1/2',
          players: { white: { user: { name: 'A' }, rating: 1590 }, black: { user: { name: 'Hero' }, rating: 1600 } },
        }),
      ].join('\n');
      return new Response(p1, { status: 200 });
    }
    // Second call returns empty NDJSON (end of history)
    return new Response('', { status: 200 });
  }) as typeof fetch;

  try {
    const res = await fetchLichessPaginatedHistory({
      filter: {
        username: 'Hero',
        perfType: 'rapid',
        rated: 'rated',
      },
      pageSize: 2,
    });
    assert.equal(res.exhausted, true);
    assert.equal(res.games.length, 2);
    assert.equal(pageCalls.length, 2);
    assert.ok(pageCalls[1].includes('until='));
    assert.equal(filterImportedPreview(res.games[0], { perfType: 'rapid', rated: 'rated' }), true);
    assert.equal(filterImportedPreview(res.games[0], { perfType: 'bullet' }), false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
