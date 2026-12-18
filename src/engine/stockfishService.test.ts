import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { getEffectiveDepth, StockfishEngineService } from './stockfishService';

type Listener = (ev: { data?: string; message?: string }) => void;

class MockStockfishWorker {
  public static instances: MockStockfishWorker[] = [];
  public static delayReadyOkMs = 0;

  public sent: string[] = [];
  public terminated = false;
  private listeners = new Map<string, Set<Listener>>();

  constructor(_url: string) {
    MockStockfishWorker.instances.push(this);
  }

  addEventListener(type: string, fn: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  private emit(data: string): void {
    if (this.terminated) return;
    for (const fn of this.listeners.get('message') || []) {
      fn({ data });
    }
  }

  postMessage(cmd: string): void {
    this.sent.push(cmd);
    if (cmd === 'uci') {
      queueMicrotask(() => {
        this.emit('id name Stockfish 19 Mock');
        this.emit('option name Hash type spin default 16 min 1 max 2048');
        this.emit('option name Threads type spin default 1 min 1 max 16');
        this.emit('option name UCI_ShowWDL type check default false');
        this.emit('uciok');
      });
      return;
    }

    if (cmd === 'isready') {
      const reply = () => this.emit('readyok');
      if (MockStockfishWorker.delayReadyOkMs > 0) {
        setTimeout(reply, MockStockfishWorker.delayReadyOkMs);
      } else {
        queueMicrotask(reply);
      }
      return;
    }

    if (cmd.startsWith('go depth ')) {
      queueMicrotask(() => {
        this.emit(
          'info depth 14 multipv 1 score cp 28 wdl 220 660 120 nodes 42000 nps 700000 pv e2e4 e7e5 g1f3'
        );
        this.emit('bestmove e2e4 ponder e7e5');
      });
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

test('StockfishEngineService handles configuration, early cancellation readyok drain, and worker restart', async () => {
  const prevWorker = (globalThis as { Worker?: unknown }).Worker;
  MockStockfishWorker.instances = [];
  MockStockfishWorker.delayReadyOkMs = 0;
  (globalThis as { Worker?: unknown }).Worker = MockStockfishWorker;

  const service = new StockfishEngineService();
  try {
    service.configure({ threads: 2, hashMb: 64 });
    const startFen = new Chess().fen();

    const first = await service.analyzePosition({
      fen: startFen,
      depth: 14,
      multiPV: 1,
      useCache: false,
    });
    assert.equal(first.bestMoveUci, 'e2e4');
    assert.deepEqual(first.wdl, [220, 660, 120]);
    assert.equal(first.configUsed?.hashMb, 64);

    // Trigger an early abort during the pre-search `isready` fence
    MockStockfishWorker.delayReadyOkMs = 25;
    const ac = new AbortController();
    const cancelledPromise = service.analyzePosition({
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      depth: 14,
      multiPV: 1,
      useCache: false,
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 5);
    await assert.rejects(cancelledPromise, /cancelled/i);

    // Wait for the delayed readyok of the aborted request, then run a fresh search;
    // staleReadyOkCount should drain cleanly without cutting off or corrupting this search
    MockStockfishWorker.delayReadyOkMs = 0;
    const afterAbort = await service.analyzePosition({
      fen: startFen,
      depth: 14,
      multiPV: 1,
      useCache: false,
    });
    assert.equal(afterAbort.bestMoveUci, 'e2e4');

    // Restart worker cleanly spawns a fresh instance and terminates old one
    const beforeWorkerCount = MockStockfishWorker.instances.length;
    await service.restartWorker();
    assert.equal(MockStockfishWorker.instances.length, beforeWorkerCount + 1);
    assert.equal(MockStockfishWorker.instances[0].terminated, true);

    const afterRestart = await service.analyzePosition({
      fen: startFen,
      depth: 14,
      multiPV: 1,
      useCache: false,
    });
    assert.equal(afterRestart.bestMoveSan, 'e4');
  } finally {
    service.terminate();
    if (prevWorker === undefined) {
      delete (globalThis as { Worker?: unknown }).Worker;
    } else {
      (globalThis as { Worker?: unknown }).Worker = prevWorker;
    }
  }
});

test('getEffectiveDepth adapts deep sweeps on single-threaded devices', () => {
  const singleThreadCaps = {
    wasmSupported: true,
    simdSupported: true,
    crossOriginIsolated: false,
    hardwareConcurrency: 4,
    selectedFlavor: 'stockfish-19-lite-single.js',
  };
  assert.equal(getEffectiveDepth(28, true, singleThreadCaps), 20);
  assert.equal(getEffectiveDepth(28, false, singleThreadCaps), 28);

  const multiThreadCaps = {
    ...singleThreadCaps,
    crossOriginIsolated: true,
    hardwareConcurrency: 8,
  };
  if (typeof SharedArrayBuffer !== 'undefined') {
    assert.equal(getEffectiveDepth(26, true, multiThreadCaps), 26);
  }
});

test('StockfishEngineService analyzePositionsBatch runs in parallel, deduplicates FENs, and caches hits', async () => {
  const prevWorker = (globalThis as { Worker?: unknown }).Worker;
  MockStockfishWorker.instances = [];
  MockStockfishWorker.delayReadyOkMs = 0;
  (globalThis as { Worker?: unknown }).Worker = MockStockfishWorker;

  const service = new StockfishEngineService();
  try {
    const f1 = new Chess().fen();
    const c2 = new Chess();
    c2.move('e4');
    const f2 = c2.fen();
    c2.move('e5');
    const f3 = c2.fen();

    const completed: number[] = [];
    const results = await service.analyzePositionsBatch(
      [
        { fen: f1, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true },
        { fen: f2, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true },
        { fen: f1, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true }, // duplicate FEN
        { fen: f3, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true },
      ],
      {
        concurrency: 3,
        onItemComplete: (idx) => completed.push(idx),
      }
    );

    assert.equal(results.length, 4);
    assert.equal(completed.length, 4);
    assert.equal(results[0].fen, f1);
    assert.equal(results[2].fen, f1);
    assert.equal(results[0].bestMoveUci, 'e2e4');
    // Only 3 unique positions -> max 3 workers spawned
    assert.ok(MockStockfishWorker.instances.length >= 2 && MockStockfishWorker.instances.length <= 3);
    assert.ok(MockStockfishWorker.instances[0].sent.some((cmd) => cmd === 'go depth 14 movetime 400'));

    // Second run on same positions should resolve strictly from memory cache without searching
    const sentCountsBefore = MockStockfishWorker.instances.map((w) => w.sent.length);
    const cachedResults = await service.analyzePositionsBatch(
      [
        { fen: f1, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true },
        { fen: f2, depth: 14, multiPV: 2, movetimeMs: 400, skipTerminalCheck: true },
      ],
      { concurrency: 2 }
    );
    assert.equal(cachedResults.length, 2);
    assert.deepEqual(
      MockStockfishWorker.instances.map((w) => w.sent.length),
      sentCountsBefore
    );

    // Abort mid-batch rejects cleanly
    MockStockfishWorker.delayReadyOkMs = 30;
    const ac = new AbortController();
    const abortedBatch = service.analyzePositionsBatch(
      [
        { fen: f3, depth: 16, multiPV: 2, useCache: false },
      ],
      { concurrency: 1, signal: ac.signal }
    );
    setTimeout(() => ac.abort(), 5);
    await assert.rejects(abortedBatch, /cancelled/i);
  } finally {
    service.terminate();
    if (prevWorker === undefined) {
      delete (globalThis as { Worker?: unknown }).Worker;
    } else {
      (globalThis as { Worker?: unknown }).Worker = prevWorker;
    }
  }
});

