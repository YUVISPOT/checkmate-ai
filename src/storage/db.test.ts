import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearImportCheckpoint,
  getAllGames,
  getCachedEval,
  getCachedEvalsBatch,
  getImportCheckpoint,
  saveGame,
  saveGamesBatch,
  saveImportCheckpoint,
  setCachedEval,
  setCachedEvalsBatch,
} from './db';
import type { EngineEvaluation, GameRecord } from '../chess/types';

function installMockIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const keyPaths = new Map<string, string>();

  function createRequest<T>(executor: () => T) {
    const req: {
      result?: T;
      error?: Error;
      onsuccess?: () => void;
      onerror?: () => void;
      onupgradeneeded?: () => void;
    } = {};
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.();
      } catch (err) {
        req.error = err instanceof Error ? err : new Error(String(err));
        req.onerror?.();
      }
    });
    return req;
  }

  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string, opts?: { keyPath?: string }) => {
      if (!stores.has(name)) stores.set(name, new Map());
      keyPaths.set(name, opts?.keyPath || 'id');
      return {};
    },
    transaction: (storeName: string) => {
      const tx: {
        objectStore: (n: string) => unknown;
        oncomplete?: () => void;
        onerror?: () => void;
        error?: Error;
      } = {
        objectStore: (n: string) => {
          const map = stores.get(n) || new Map();
          const kp = keyPaths.get(n) || 'id';
          return {
            getAll: () => createRequest(() => Array.from(map.values())),
            get: (key: string) => createRequest(() => map.get(key)),
            put: (val: Record<string, unknown>) =>
              createRequest(() => {
                const k = String(val[kp]);
                map.set(k, structuredClone(val));
                return k;
              }),
            delete: (key: string) =>
              createRequest(() => {
                map.delete(key);
                return undefined;
              }),
            count: () => createRequest(() => map.size),
          };
        },
      };
      // Trigger tx.oncomplete after synchronous puts settle
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const req: {
        result?: unknown;
        onsuccess?: () => void;
        onupgradeneeded?: () => void;
      } = { result: fakeDb };
      queueMicrotask(() => {
        if (!stores.has('games')) {
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
  };
}

test('IndexedDB persistence stores/retrieves games, batches, evalCache, and import checkpoints', async () => {
  const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
  installMockIndexedDb();

  try {
    const sampleGame = (id: string, importedAt: number): GameRecord => ({
      id,
      source: 'pgn',
      pgn: '1. e4 e5 1-0',
      playerPerspective: 'w',
      headers: {
        event: 'Test',
        site: 'Local',
        date: '2026-03-01',
        white: 'White',
        black: 'Black',
        result: '1-0',
      },
      moves: [],
      importedAt,
    });

    await saveGame(sampleGame('g1', 100));
    await saveGamesBatch([sampleGame('g2', 300), sampleGame('g3', 200)]);

    const all = await getAllGames();
    assert.deepEqual(
      all.map((g) => g.id),
      ['g2', 'g3', 'g1']
    );

    const evalObj: EngineEvaluation = {
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      depth: 18,
      nodes: 10000,
      nps: 500000,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      scoreCp: 32,
      mateIn: null,
      wdl: [220, 680, 100],
      lines: [],
      engineName: 'Stockfish 19 WASM',
      timestamp: Date.now(),
    };
    await setCachedEval('start|d18|pv1', evalObj);
    const cached = await getCachedEval('start|d18|pv1');
    assert.equal(cached?.bestMoveUci, 'e2e4');
    assert.deepEqual(cached?.wdl, [220, 680, 100]);

    await setCachedEvalsBatch([
      { key: 'k1', value: { ...evalObj, scoreCp: 45 } },
      { key: 'k2', value: { ...evalObj, scoreCp: -20 } },
    ]);
    const batchMap = await getCachedEvalsBatch(['k1', 'k2', 'missing']);
    assert.equal(batchMap.size, 2);
    assert.equal(batchMap.get('k1')?.scoreCp, 45);
    assert.equal(batchMap.get('k2')?.scoreCp, -20);

    await saveImportCheckpoint({
      source: 'chesscom',
      username: 'hero',
      filtersKey: 'all|all||',
      nextCursor: 2,
      importedCount: 40,
      skippedCount: 5,
      updatedAt: Date.now(),
    });
    const cp = await getImportCheckpoint('chesscom');
    assert.equal(cp?.nextCursor, 2);
    assert.equal(cp?.importedCount, 40);

    await clearImportCheckpoint('chesscom');
    const cleared = await getImportCheckpoint('chesscom');
    assert.equal(cleared, null);
  } finally {
    if (prevIdb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIdb;
    }
  }
});

test('withStore resolves on tx.oncomplete rather than req.onsuccess and rejects on tx.onerror', async () => {
  const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let triggerComplete: (() => void) | null = null;
  let triggerTxError: ((err: Error) => void) | null = null;
  let shouldFailTx = false;

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx: {
        objectStore: () => unknown;
        oncomplete?: () => void;
        onerror?: () => void;
        error?: Error;
      } = {
        objectStore: () => ({
          put: () => {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              req.result = 'saved_key';
              req.onsuccess?.();
            });
            return req;
          },
        }),
      };
      if (shouldFailTx) {
        triggerTxError = (err: Error) => {
          tx.error = err;
          tx.onerror?.();
        };
      } else {
        triggerComplete = () => tx.oncomplete?.();
      }
      return tx;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const req: { result?: unknown; onsuccess?: () => void } = { result: fakeDb };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  const sample: GameRecord = {
    id: 'tx_test',
    source: 'pgn',
    pgn: '1. e4 e5 1-0',
    playerPerspective: 'w',
    headers: {
      event: 'Test',
      site: 'Local',
      date: '2026-03-01',
      white: 'White',
      black: 'Black',
      result: '1-0',
    },
    moves: [],
    importedAt: 100,
  };

  try {
    let resolved = false;
    const p = saveGame(sample).then(() => {
      resolved = true;
    });

    // Wait long enough for req.onsuccess microtask to have fired
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(resolved, false, 'saveGame must not resolve before tx.oncomplete');

    triggerComplete!();
    await p;
    assert.equal(resolved, true);

    shouldFailTx = true;
    const pFail = saveGame({ ...sample, id: 'tx_fail' });
    await new Promise((r) => setTimeout(r, 15));
    triggerTxError!(new Error('Disk commit failed'));
    await assert.rejects(pFail, /Disk commit failed/);
  } finally {
    if (prevIdb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIdb;
    }
  }
});

