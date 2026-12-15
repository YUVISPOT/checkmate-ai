import { Chess } from 'chess.js';
import type { EngineEvaluation, EngineLine } from '../chess/types';
import { getCachedEval, setCachedEval } from '../storage/db';
import { buildEngineLine, parseUciInfoLine, pvUciToSan } from './uciParser';

export interface EngineCapabilities {
  wasmSupported: boolean;
  simdSupported: boolean;
  crossOriginIsolated: boolean;
  hardwareConcurrency: number;
  selectedFlavor: string;
}

export interface AnalyzePositionOptions {
  fen: string;
  depth: number;
  multiPV: number;
  signal?: AbortSignal;
  useCache?: boolean;
  onProgress?: (partial: {
    depth: number;
    nodes: number;
    nps: number;
    lines: EngineLine[];
  }) => void;
}

function detectWasmSimd(): boolean {
  try {
    // Minimal valid WASM SIMD v128.const probe
    const simdBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
      0x03, 0x02, 0x01, 0x00,
      0x0a, 0x16, 0x01, 0x14, 0x00, 0xfd, 0x0c,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0b,
    ]);
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(simdBytes);
  } catch {
    return false;
  }
}

export function detectEngineCapabilities(): EngineCapabilities {
  const wasmSupported = typeof WebAssembly === 'object';
  const simdSupported = detectWasmSimd();
  const crossOriginIsolated = typeof globalThis !== 'undefined' && Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;

  let selectedFlavor = 'stockfish-19-lite-single.js';
  if (!wasmSupported) {
    selectedFlavor = 'stockfish-19-asm.js';
  } else if (crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') {
    selectedFlavor = 'stockfish-19-lite.js';
  }

  return {
    wasmSupported,
    simdSupported,
    crossOriginIsolated,
    hardwareConcurrency,
    selectedFlavor,
  };
}

class StockfishEngineService {
  private worker: Worker | null = null;
  private isReady = false;
  private engineName = 'Stockfish 19 WASM';
  private initPromise: Promise<void> | null = null;
  private activeQueue: Promise<void> = Promise.resolve();
  private memoryCache = new Map<string, EngineEvaluation>();
  private currentMultiPV = 1;
  private crashCount = 0;
  private lastError: string | null = null;

  getStatus(): { ready: boolean; engineName: string; lastError: string | null; capabilities: EngineCapabilities } {
    return {
      ready: this.isReady,
      engineName: this.engineName,
      lastError: this.lastError,
      capabilities: detectEngineCapabilities(),
    };
  }

  private createWorker(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      if (typeof Worker === 'undefined') {
        const err = new Error('Web Workers are not supported in this browser.');
        this.lastError = err.message;
        reject(err);
        return;
      }

      const caps = detectEngineCapabilities();
      const workerUrl = `/stockfish/${caps.selectedFlavor}`;
      let settled = false;

      const bootTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.initPromise = null;
          this.lastError = 'Stockfish WASM worker timed out during initialization.';
          reject(new Error(this.lastError));
        }
      }, 15000);

      try {
        const worker = new Worker(workerUrl);
        this.worker = worker;

        const onInitMessage = (ev: MessageEvent) => {
          const line = String(ev.data || '').trim();
          if (line.startsWith('id name ')) {
            this.engineName = line.replace('id name ', '').trim();
          }
          if (line === 'uciok') {
            worker.postMessage('setoption name UCI_ShowWDL value true');
            if (caps.crossOriginIsolated && caps.hardwareConcurrency > 1) {
              worker.postMessage(`setoption name Threads value ${Math.min(4, caps.hardwareConcurrency)}`);
            }
            worker.postMessage('isready');
          } else if (line === 'readyok') {
            clearTimeout(bootTimer);
            worker.removeEventListener('message', onInitMessage);
            this.isReady = true;
            this.lastError = null;
            this.crashCount = 0;
            if (!settled) {
              settled = true;
              resolve();
            }
          }
        };

        worker.addEventListener('message', onInitMessage);
        worker.addEventListener('error', (e) => {
          clearTimeout(bootTimer);
          const msg = e.message || 'Stockfish Web Worker encountered an execution error.';
          this.lastError = msg;
          this.isReady = false;
          this.initPromise = null;
          this.worker = null;
          if (!settled) {
            settled = true;
            reject(new Error(msg));
          }
        });

        worker.postMessage('uci');
      } catch (err) {
        clearTimeout(bootTimer);
        const msg = err instanceof Error ? err.message : 'Failed to spawn Stockfish worker';
        this.lastError = msg;
        this.initPromise = null;
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
      }
    });

    return this.initPromise;
  }

  public terminate(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    this.isReady = false;
    this.initPromise = null;
  }

  public stopActiveSearch(): void {
    if (this.worker && this.isReady) {
      this.worker.postMessage('stop');
    }
  }

  public async analyzePosition(options: AnalyzePositionOptions): Promise<EngineEvaluation> {
    const { fen, depth, multiPV, signal, useCache = true, onProgress } = options;
    const cacheKey = `${fen}|d${depth}|pv${multiPV}`;

    if (useCache) {
      const memHit = this.memoryCache.get(cacheKey);
      if (memHit) return memHit;
      const dbHit = await getCachedEval(cacheKey);
      if (dbHit) {
        this.memoryCache.set(cacheKey, dbHit);
        return dbHit;
      }
    }

    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    // Serialize searches on the worker cleanly
    const task = this.activeQueue.then(async () => {
      if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
      }
      return this.runSingleSearch({ fen, depth, multiPV, signal, onProgress, cacheKey, useCache });
    });

    this.activeQueue = task.then(
      () => undefined,
      () => undefined
    );

    return task;
  }

  private async runSingleSearch(params: {
    fen: string;
    depth: number;
    multiPV: number;
    signal?: AbortSignal;
    onProgress?: AnalyzePositionOptions['onProgress'];
    cacheKey: string;
    useCache: boolean;
  }): Promise<EngineEvaluation> {
    const { fen, depth, multiPV, signal, onProgress, cacheKey, useCache } = params;

    try {
      await this.createWorker();
    } catch (err) {
      // Fallback retry once if worker crashed previously
      if (this.crashCount < 1) {
        this.crashCount++;
        this.terminate();
        await this.createWorker();
      } else {
        throw err;
      }
    }

    const worker = this.worker;
    if (!worker) {
      throw new Error('Stockfish engine worker is unavailable.');
    }

    const chess = new Chess(fen);
    const fenTurn = chess.turn();
    const legalMoves = chess.moves({ verbose: true });

    // Terminal position check (checkmate or stalemate)
    if (legalMoves.length === 0) {
      const inCheck = chess.inCheck();
      const mateIn = inCheck ? (fenTurn === 'w' ? -1 : 1) : null;
      const scoreCp = inCheck ? (fenTurn === 'w' ? -10000 : 10000) : 0;
      return {
        fen,
        depth,
        nodes: 0,
        nps: 0,
        bestMoveUci: '',
        bestMoveSan: '',
        scoreCp,
        mateIn,
        lines: [],
        engineName: this.engineName,
        timestamp: Date.now(),
      };
    }

    return new Promise((resolve, reject) => {
      const linesByPv = new Map<number, EngineLine>();
      let highestDepth = 0;
      let latestNodes = 0;
      let latestNps = 0;
      let finished = false;
      let searchStarted = false;

      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (finished) return;
        finished = true;
        if (searchStarted) {
          worker.postMessage('stop');
        }
        cleanup();
        reject(new DOMException('Analysis cancelled', 'AbortError'));
      };

      const onErr = (e: ErrorEvent) => {
        if (finished) return;
        finished = true;
        cleanup();
        this.terminate();
        this.lastError = e.message || 'Stockfish worker crashed during analysis';
        reject(new Error(this.lastError));
      };

      const onMsg = (ev: MessageEvent) => {
        if (finished) return;
        const raw = String(ev.data || '').trim();
        if (!raw) return;

        // Wait for readyok fence before starting position/go so any leftover
        // info/bestmove lines from an aborted search are cleanly drained.
        if (!searchStarted) {
          if (raw === 'readyok') {
            searchStarted = true;
            if (this.currentMultiPV !== multiPV) {
              this.currentMultiPV = multiPV;
              worker.postMessage(`setoption name MultiPV value ${Math.max(1, Math.min(5, multiPV))}`);
            }
            worker.postMessage(`position fen ${fen}`);
            worker.postMessage(`go depth ${depth}`);
          }
          return;
        }

        if (raw.startsWith('info ')) {
          const parsed = parseUciInfoLine(raw, fenTurn);
          if (!parsed || parsed.isUpperOrLowerBound) return;

          const line = buildEngineLine(parsed, fen);
          linesByPv.set(line.multipv, line);
          if (line.depth > highestDepth) highestDepth = line.depth;
          if (line.nodes > latestNodes) latestNodes = line.nodes;
          if (line.nps > latestNps) latestNps = line.nps;

          if (onProgress) {
            const sorted = Array.from(linesByPv.values()).sort((a, b) => a.multipv - b.multipv);
            onProgress({
              depth: highestDepth,
              nodes: latestNodes,
              nps: latestNps,
              lines: sorted,
            });
          }
          return;
        }

        if (raw.startsWith('bestmove ')) {
          finished = true;
          cleanup();

          const match = raw.match(/^bestmove\s+(\S+)/);
          const bestMoveUci = match && match[1] !== '(none)' ? match[1] : '';
          const sortedLines = Array.from(linesByPv.values()).sort((a, b) => a.multipv - b.multipv);
          const topLine = sortedLines[0];

          const bestMoveSan =
            topLine?.pvSan[0] ||
            (bestMoveUci ? pvUciToSan(fen, [bestMoveUci], 1)[0] || bestMoveUci : '');

          const result: EngineEvaluation = {
            fen,
            depth: topLine?.depth || highestDepth || depth,
            nodes: topLine?.nodes || latestNodes,
            nps: topLine?.nps || latestNps,
            bestMoveUci: bestMoveUci || topLine?.pvUci[0] || '',
            bestMoveSan,
            scoreCp: topLine?.scoreCp ?? 0,
            mateIn: topLine?.mateIn ?? null,
            wdl: topLine?.wdl,
            lines: sortedLines,
            engineName: this.engineName,
            timestamp: Date.now(),
          };

          if (useCache) {
            this.memoryCache.set(cacheKey, result);
            void setCachedEval(cacheKey, result);
          }

          resolve(result);
        }
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage('isready');
    });
  }
}

export const stockfishService = new StockfishEngineService();
