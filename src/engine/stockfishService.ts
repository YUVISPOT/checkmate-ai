import { Chess } from 'chess.js';
import type { EngineConfigSnapshot, EngineEvaluation, EngineLine } from '../chess/types';
import {
  getCachedEval,
  getCachedEvalsBatch,
  setCachedEval,
  setCachedEvalsBatch,
} from '../storage/db';
import {
  buildEngineLine,
  parseUciInfoLine,
  pvUciToSan,
  type ParsedUciInfo,
} from './uciParser';

export interface EngineCapabilities {
  wasmSupported: boolean;
  simdSupported: boolean;
  crossOriginIsolated: boolean;
  hardwareConcurrency: number;
  selectedFlavor: string;
}

export interface EngineStrengthOptions {
  skillLevel?: number;
  uciElo?: number;
  limitStrength?: boolean;
}

export interface AnalyzePositionOptions {
  fen: string;
  depth: number;
  multiPV: number;
  movetimeMs?: number;
  strength?: EngineStrengthOptions;
  skipTerminalCheck?: boolean;
  signal?: AbortSignal;
  useCache?: boolean;
  timeoutMs?: number;
  onProgress?: (partial: {
    depth: number;
    nodes: number;
    nps: number;
    lines: EngineLine[];
  }) => void;
}

export interface BatchPositionItem {
  fen: string;
  depth: number;
  multiPV: number;
  movetimeMs?: number;
  skipTerminalCheck?: boolean;
  useCache?: boolean;
}

export interface BatchAnalyzeOptions {
  signal?: AbortSignal;
  concurrency?: number;
  onItemComplete?: (index: number, evaluation: EngineEvaluation) => void;
  onProgress?: (info: {
    index: number;
    depth: number;
    nodes: number;
    nps: number;
    scoreCp: number;
    mateIn: number | null;
  }) => void;
}

const MAX_MEMORY_CACHE_SIZE = 800;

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
  const crossOriginIsolated =
    typeof globalThis !== 'undefined' &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 2;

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

/**
 * Computes safe effective depth when adaptive depth is active on single-threaded
 * or low-core devices so deep sweeps do not stall the browser.
 */
export function getEffectiveDepth(
  requestedDepth: number,
  adaptive = false,
  caps: EngineCapabilities = detectEngineCapabilities()
): number {
  const clamped = Math.max(4, Math.min(30, Math.round(requestedDepth)));
  if (!adaptive) return clamped;

  const multithreaded =
    caps.crossOriginIsolated &&
    typeof SharedArrayBuffer !== 'undefined' &&
    caps.hardwareConcurrency > 2;

  if (!caps.wasmSupported) {
    return Math.min(clamped, 14);
  }
  if (!multithreaded) {
    if (clamped >= 26) return 20;
    if (clamped >= 22) return 19;
  }
  return clamped;
}

interface WorkerSlot {
  id: number;
  worker: Worker | null;
  isReady: boolean;
  needsReadyFence: boolean;
  initPromise: Promise<void> | null;
  engineName: string;
  currentMultiPV: number;
  appliedThreads: number;
  appliedHashMb: number;
  appliedSkillLevel: number;
  appliedLimitStrength: boolean;
  appliedUciElo: number;
  uciEloMin: number;
  uciEloMax: number;
  supportsThreads: boolean;
  supportsHash: boolean;
  supportsWdl: boolean;
  supportsSkillLevel: boolean;
  supportsLimitStrength: boolean;
  supportsUciElo: boolean;
  staleReadyOkCount: number;
  activeSearchRunning: boolean;
  crashCount: number;
}

function createEmptySlot(id: number): WorkerSlot {
  return {
    id,
    worker: null,
    isReady: false,
    needsReadyFence: true,
    initPromise: null,
    engineName: 'Stockfish 19 WASM',
    currentMultiPV: 1,
    appliedThreads: 1,
    appliedHashMb: 32,
    appliedSkillLevel: 20,
    appliedLimitStrength: false,
    appliedUciElo: 3190,
    uciEloMin: 1320,
    uciEloMax: 3190,
    supportsThreads: false,
    supportsHash: false,
    supportsWdl: true,
    supportsSkillLevel: false,
    supportsLimitStrength: false,
    supportsUciElo: false,
    staleReadyOkCount: 0,
    activeSearchRunning: false,
    crashCount: 0,
  };
}

class StockfishEngineService {
  private slots: WorkerSlot[] = [createEmptySlot(0)];
  private activeQueue: Promise<void> = Promise.resolve();
  private memoryCache = new Map<string, EngineEvaluation>();
  private lastError: string | null = null;
  private warmupPromise: Promise<void> | null = null;

  // Engine runtime config
  private desiredThreads = 1;
  private desiredHashMb = 32;

  constructor() {
    const caps = detectEngineCapabilities();
    this.desiredThreads =
      caps.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
        ? Math.max(1, Math.min(4, caps.hardwareConcurrency))
        : 1;
    this.slots[0].appliedThreads = this.desiredThreads;
  }

  private get primarySlot(): WorkerSlot {
    if (!this.slots[0]) {
      this.slots[0] = createEmptySlot(0);
    }
    return this.slots[0];
  }

  public getRecommendedConcurrency(): number {
    const caps = detectEngineCapabilities();
    if (!caps.wasmSupported) return 1;
    if (caps.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined' && this.desiredThreads > 1) {
      return Math.max(1, Math.min(2, Math.floor(caps.hardwareConcurrency / this.desiredThreads)));
    }
    return Math.max(1, Math.min(4, caps.hardwareConcurrency || 2));
  }

  public configure(options: { threads?: number; hashMb?: number }): void {
    const caps = detectEngineCapabilities();
    const maxAllowedThreads =
      caps.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
        ? Math.max(1, Math.min(8, caps.hardwareConcurrency))
        : 1;

    if (typeof options.threads === 'number' && Number.isFinite(options.threads)) {
      this.desiredThreads = Math.max(1, Math.min(maxAllowedThreads, Math.round(options.threads)));
    }
    if (typeof options.hashMb === 'number' && Number.isFinite(options.hashMb)) {
      this.desiredHashMb = Math.max(16, Math.min(256, Math.round(options.hashMb)));
    }
  }

  public clearMemoryCache(): void {
    this.memoryCache.clear();
  }

  public getStatus(): {
    ready: boolean;
    engineName: string;
    lastError: string | null;
    capabilities: EngineCapabilities;
    config: EngineConfigSnapshot;
    cacheSize: number;
  } {
    const caps = detectEngineCapabilities();
    const p = this.primarySlot;
    return {
      ready: p.isReady,
      engineName: p.engineName,
      lastError: this.lastError,
      capabilities: caps,
      config: {
        flavor: caps.selectedFlavor,
        threads: p.appliedThreads,
        hashMb: p.appliedHashMb,
        simd: caps.simdSupported,
        wdlEnabled: p.supportsWdl,
      },
      cacheSize: this.memoryCache.size,
    };
  }

  public async warmup(poolSize = this.getRecommendedConcurrency()): Promise<void> {
    if (typeof Worker === 'undefined') return;
    if (this.warmupPromise) return this.warmupPromise;
    const count = Math.max(1, Math.min(4, poolSize));
    this.warmupPromise = Promise.all(
      Array.from({ length: count }, (_, idx) => {
        const slot = this.getOrCreateSlot(idx);
        const hashForSlot = idx === 0 ? this.desiredHashMb : Math.min(24, this.desiredHashMb);
        return this.initSlot(slot, hashForSlot).catch(() => undefined);
      })
    ).then(() => undefined);
    return this.warmupPromise;
  }

  private getOrCreateSlot(index: number): WorkerSlot {
    while (this.slots.length <= index) {
      this.slots.push(createEmptySlot(this.slots.length));
    }
    return this.slots[index];
  }

  private terminateSlot(slot: WorkerSlot): void {
    if (slot.worker) {
      try {
        slot.worker.terminate();
      } catch {
        // ignore
      }
      slot.worker = null;
    }
    slot.isReady = false;
    slot.needsReadyFence = true;
    slot.initPromise = null;
    slot.staleReadyOkCount = 0;
    slot.activeSearchRunning = false;
    slot.currentMultiPV = 1;
  }

  private initSlot(slot: WorkerSlot, hashOverrideMb?: number): Promise<void> {
    if (slot.initPromise) return slot.initPromise;

    slot.initPromise = new Promise((resolve, reject) => {
      if (typeof Worker === 'undefined') {
        const err = new Error('Web Workers are not supported in this environment.');
        this.lastError = err.message;
        slot.initPromise = null;
        reject(err);
        return;
      }

      const caps = detectEngineCapabilities();
      const workerUrl = `/stockfish/${caps.selectedFlavor}`;
      const targetHashMb = hashOverrideMb ?? (slot.id === 0 ? this.desiredHashMb : Math.min(24, this.desiredHashMb));
      let settled = false;
      slot.supportsThreads = false;
      slot.supportsHash = false;
      slot.supportsWdl = false;
      slot.supportsSkillLevel = false;
      slot.supportsLimitStrength = false;
      slot.supportsUciElo = false;

      const bootTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.terminateSlot(slot);
          this.lastError = 'Stockfish WASM worker timed out during initialization.';
          reject(new Error(this.lastError));
        }
      }, 15000);

      try {
        const worker = new Worker(workerUrl);
        slot.worker = worker;

        const onInitMessage = (ev: MessageEvent) => {
          const line = String(ev.data || '').trim();
          if (!line) return;

          if (line.startsWith('id name ')) {
            slot.engineName = line.replace('id name ', '').trim();
          } else if (line.startsWith('option name Threads ')) {
            slot.supportsThreads = true;
          } else if (line.startsWith('option name Hash ')) {
            slot.supportsHash = true;
          } else if (line.startsWith('option name UCI_ShowWDL ')) {
            slot.supportsWdl = true;
          } else if (line.startsWith('option name Skill Level ')) {
            slot.supportsSkillLevel = true;
          } else if (line.startsWith('option name UCI_LimitStrength ')) {
            slot.supportsLimitStrength = true;
          } else if (line.startsWith('option name UCI_Elo ')) {
            slot.supportsUciElo = true;
            const minMatch = line.match(/\bmin\s+(\d+)/);
            const maxMatch = line.match(/\bmax\s+(\d+)/);
            if (minMatch) slot.uciEloMin = Number(minMatch[1]);
            if (maxMatch) slot.uciEloMax = Number(maxMatch[1]);
          }

          if (line === 'uciok') {
            worker.postMessage('setoption name UCI_ShowWDL value true');
            slot.supportsWdl = true;

            const maxAllowedThreads =
              caps.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
                ? Math.max(1, Math.min(8, caps.hardwareConcurrency))
                : 1;
            const threadsToUse = Math.max(1, Math.min(maxAllowedThreads, this.desiredThreads));
            if (slot.supportsThreads && threadsToUse >= 1) {
              worker.postMessage(`setoption name Threads value ${threadsToUse}`);
              slot.appliedThreads = threadsToUse;
            } else {
              slot.appliedThreads = 1;
            }
            if (slot.supportsHash) {
              worker.postMessage(`setoption name Hash value ${targetHashMb}`);
              slot.appliedHashMb = targetHashMb;
            }
            worker.postMessage('isready');
          } else if (line === 'readyok') {
            clearTimeout(bootTimer);
            worker.removeEventListener('message', onInitMessage);
            slot.isReady = true;
            slot.needsReadyFence = false;
            this.lastError = null;
            slot.crashCount = 0;
            slot.staleReadyOkCount = 0;
            slot.currentMultiPV = 1;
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
          this.terminateSlot(slot);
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
        slot.initPromise = null;
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
      }
    });

    return slot.initPromise;
  }

  private async ensureSlotReady(slot: WorkerSlot, hashOverrideMb?: number): Promise<void> {
    try {
      await this.initSlot(slot, hashOverrideMb);
    } catch (err) {
      if (slot.crashCount < 1) {
        slot.crashCount++;
        this.terminateSlot(slot);
        await this.initSlot(slot, hashOverrideMb);
      } else {
        slot.crashCount = 0;
        throw err;
      }
    }
  }

  public terminate(): void {
    for (const slot of this.slots) {
      this.terminateSlot(slot);
    }
    this.slots = [createEmptySlot(0)];
    this.warmupPromise = null;
  }

  public async restartWorker(): Promise<void> {
    this.terminate();
    this.lastError = null;
    await this.ensureSlotReady(this.primarySlot);
  }

  public stopActiveSearch(): void {
    for (const slot of this.slots) {
      if (slot.worker && slot.isReady && slot.activeSearchRunning) {
        slot.needsReadyFence = true;
        slot.worker.postMessage('stop');
      }
    }
  }

  private setMemoryCache(key: string, value: EngineEvaluation): void {
    if (this.memoryCache.has(key)) {
      this.memoryCache.delete(key);
    } else if (this.memoryCache.size >= MAX_MEMORY_CACHE_SIZE) {
      const oldestKey = this.memoryCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.memoryCache.delete(oldestKey);
      }
    }
    this.memoryCache.set(key, value);
  }

  public static buildCacheKey(
    fen: string,
    depth: number,
    multiPV: number,
    movetimeMs?: number,
    strength?: EngineStrengthOptions
  ): string {
    const clampedPv = Math.max(1, Math.min(5, multiPV));
    const base = movetimeMs ? `${fen}|d${depth}|t${movetimeMs}|pv${clampedPv}` : `${fen}|d${depth}|pv${clampedPv}`;
    if (!strength) return base;
    const sl = typeof strength.skillLevel === 'number' ? strength.skillLevel : 20;
    const elo = strength.limitStrength && typeof strength.uciElo === 'number' ? `e${strength.uciElo}` : '';
    return sl < 20 || elo ? `${base}|sl${sl}${elo}` : base;
  }

  public async analyzePosition(options: AnalyzePositionOptions): Promise<EngineEvaluation> {
    const {
      fen,
      depth,
      multiPV,
      movetimeMs,
      strength,
      skipTerminalCheck = false,
      signal,
      useCache = true,
      timeoutMs,
      onProgress,
    } = options;
    const clampedPv = Math.max(1, Math.min(5, multiPV));
    const cacheKey = StockfishEngineService.buildCacheKey(fen, depth, clampedPv, movetimeMs, strength);

    if (useCache) {
      const memHit = this.memoryCache.get(cacheKey);
      if (memHit) {
        this.setMemoryCache(cacheKey, memHit);
        return memHit;
      }
      const dbHit = await getCachedEval(cacheKey);
      if (dbHit) {
        this.setMemoryCache(cacheKey, dbHit);
        return dbHit;
      }
    }

    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    // Serialize searches cleanly against any active single/batch task
    const task = this.activeQueue.then(async () => {
      if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
      }
      const res = await this.runSearchOnSlot(this.primarySlot, {
        fen,
        depth,
        multiPV: clampedPv,
        movetimeMs,
        strength,
        skipTerminalCheck,
        signal,
        timeoutMs,
        onProgress,
      });
      if (useCache && !res.timedOut && res.lines.length > 0) {
        this.setMemoryCache(cacheKey, res);
        void setCachedEval(cacheKey, res);
      }
      return res;
    });

    this.activeQueue = task.then(
      () => undefined,
      () => undefined
    );

    return task;
  }

  public async analyzePositionsBatch(
    items: BatchPositionItem[],
    options: BatchAnalyzeOptions = {}
  ): Promise<EngineEvaluation[]> {
    const { signal, concurrency, onItemComplete, onProgress } = options;
    if (items.length === 0) return [];
    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    const results: Array<EngineEvaluation | undefined> = new Array(items.length);
    const missingByKey = new Map<string, { item: BatchPositionItem; indices: number[] }>();

    // 1. Check in-memory cache synchronously first
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const clampedPv = Math.max(1, Math.min(5, item.multiPV));
      const key = StockfishEngineService.buildCacheKey(item.fen, item.depth, clampedPv, item.movetimeMs);
      if (item.useCache !== false) {
        const memHit = this.memoryCache.get(key);
        if (memHit) {
          this.setMemoryCache(key, memHit);
          results[i] = memHit;
          onItemComplete?.(i, memHit);
          continue;
        }
      }
      const existing = missingByKey.get(key);
      if (existing) {
        existing.indices.push(i);
      } else {
        missingByKey.set(key, { item: { ...item, multiPV: clampedPv }, indices: [i] });
      }
    }

    if (missingByKey.size === 0) {
      return results as EngineEvaluation[];
    }

    // 2. Single batched IndexedDB read for all remaining keys
    const cacheableKeys = Array.from(missingByKey.entries())
      .filter(([, v]) => v.item.useCache !== false)
      .map(([k]) => k);
    if (cacheableKeys.length > 0) {
      const dbHits = await getCachedEvalsBatch(cacheableKeys);
      for (const [key, hit] of dbHits.entries()) {
        const entry = missingByKey.get(key);
        if (!entry) continue;
        this.setMemoryCache(key, hit);
        for (const idx of entry.indices) {
          results[idx] = hit;
          onItemComplete?.(idx, hit);
        }
        missingByKey.delete(key);
      }
    }

    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled', 'AbortError');
    }

    if (missingByKey.size === 0) {
      return results as EngineEvaluation[];
    }

    const jobs = Array.from(missingByKey.entries())
      .map(([key, v]) => ({
        key,
        item: v.item,
        indices: v.indices,
        primaryIndex: v.indices[0],
      }))
      .sort((a, b) => a.primaryIndex - b.primaryIndex);

    const runBatch = this.activeQueue.then(async () => {
      if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
      }

      const poolSize = Math.min(
        jobs.length,
        Math.max(1, concurrency ?? this.getRecommendedConcurrency())
      );

      const slots = Array.from({ length: poolSize }, (_, sIdx) => this.getOrCreateSlot(sIdx));
      await Promise.all(
        slots.map((slot, sIdx) =>
          this.ensureSlotReady(slot, sIdx === 0 ? this.desiredHashMb : Math.min(24, this.desiredHashMb))
        )
      );

      if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
      }

      // Partition into contiguous segments for transposition-table locality,
      // with work-stealing across segments so no worker idles.
      const totalJobs = jobs.length;
      const baseSeg = Math.floor(totalJobs / poolSize);
      const rem = totalJobs % poolSize;
      const segments: Array<{ next: number; end: number }> = [];
      let cursor = 0;
      for (let w = 0; w < poolSize; w++) {
        const len = baseSeg + (w < rem ? 1 : 0);
        segments.push({ next: cursor, end: cursor + len });
        cursor += len;
      }

      const takeNextJob = (workerIdx: number) => {
        const own = segments[workerIdx];
        if (own && own.next < own.end) {
          return jobs[own.next++];
        }
        // Steal from the segment with the largest remaining backlog
        let bestSeg: { next: number; end: number } | null = null;
        let maxRem = 0;
        for (const seg of segments) {
          const left = seg.end - seg.next;
          if (left > maxRem) {
            maxRem = left;
            bestSeg = seg;
          }
        }
        if (bestSeg && bestSeg.next < bestSeg.end) {
          return jobs[bestSeg.next++];
        }
        return null;
      };

      const newDbEntries: Array<{ key: string; value: EngineEvaluation }> = [];
      let lastRawProgressAt = 0;

      await Promise.all(
        slots.map(async (slot, workerIdx) => {
          while (!signal?.aborted) {
            const job = takeNextJob(workerIdx);
            if (!job) break;

            const evaluation = await this.runSearchOnSlot(slot, {
              fen: job.item.fen,
              depth: job.item.depth,
              multiPV: job.item.multiPV,
              movetimeMs: job.item.movetimeMs,
              skipTerminalCheck: job.item.skipTerminalCheck,
              signal,
              skipIntermediateSan: true,
              onRawProgress: onProgress
                ? (info) => {
                    const now = Date.now();
                    if (now - lastRawProgressAt < 90) return;
                    lastRawProgressAt = now;
                    onProgress({
                      index: job.primaryIndex,
                      depth: info.depth,
                      nodes: info.nodes,
                      nps: info.nps,
                      scoreCp: info.scoreCpWhite,
                      mateIn: info.mateInWhite,
                    });
                  }
                : undefined,
            });

            if (job.item.useCache !== false && !evaluation.timedOut && evaluation.lines.length > 0) {
              this.setMemoryCache(job.key, evaluation);
              newDbEntries.push({ key: job.key, value: evaluation });
            }

            for (const idx of job.indices) {
              results[idx] = evaluation;
              onItemComplete?.(idx, evaluation);
            }
          }
        })
      );

      if (newDbEntries.length > 0) {
        void setCachedEvalsBatch(newDbEntries);
      }

      return results as EngineEvaluation[];
    });

    this.activeQueue = runBatch.then(
      () => undefined,
      () => undefined
    );

    return runBatch;
  }

  private async runSearchOnSlot(
    slot: WorkerSlot,
    params: {
      fen: string;
      depth: number;
      multiPV: number;
      movetimeMs?: number;
      strength?: EngineStrengthOptions;
      skipTerminalCheck?: boolean;
      signal?: AbortSignal;
      timeoutMs?: number;
      skipIntermediateSan?: boolean;
      onProgress?: AnalyzePositionOptions['onProgress'];
      onRawProgress?: (info: {
        depth: number;
        nodes: number;
        nps: number;
        scoreCpWhite: number;
        mateInWhite: number | null;
      }) => void;
    }
  ): Promise<EngineEvaluation> {
    const {
      fen,
      depth,
      multiPV,
      movetimeMs,
      strength,
      skipTerminalCheck = false,
      signal,
      timeoutMs,
      skipIntermediateSan = false,
      onProgress,
      onRawProgress,
    } = params;

    await this.ensureSlotReady(slot, slot.id === 0 ? this.desiredHashMb : Math.min(24, this.desiredHashMb));

    const worker = slot.worker;
    if (!worker) {
      throw new Error('Stockfish engine worker is unavailable.');
    }

    const fenTurn: 'w' | 'b' = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const configUsed: EngineConfigSnapshot = {
      flavor: detectEngineCapabilities().selectedFlavor,
      threads: slot.appliedThreads,
      hashMb: slot.appliedHashMb,
      simd: detectEngineCapabilities().simdSupported,
      wdlEnabled: slot.supportsWdl,
    };

    // Terminal position check (skipped when caller guarantees non-terminal midgame FEN)
    if (!skipTerminalCheck) {
      const chess = new Chess(fen);
      if (chess.moves().length === 0) {
        const inCheck = chess.inCheck();
        const mateIn = inCheck ? (fenTurn === 'w' ? -1 : 1) : null;
        const scoreCp = inCheck ? (fenTurn === 'w' ? -10000 : 10000) : 0;
        const wdl: [number, number, number] = inCheck
          ? fenTurn === 'w'
            ? [0, 0, 1000]
            : [1000, 0, 0]
          : [0, 1000, 0];
        return {
          fen,
          depth,
          nodes: 0,
          nps: 0,
          bestMoveUci: '',
          bestMoveSan: '',
          scoreCp,
          mateIn,
          wdl,
          lines: [],
          engineName: slot.engineName,
          timestamp: Date.now(),
          configUsed,
        };
      }
    }

    const searchTimeoutMs = timeoutMs ?? (movetimeMs ? Math.max(8000, movetimeMs * 5) : Math.max(25000, depth * 1800));

    return new Promise((resolve, reject) => {
      const parsedByPv = new Map<number, ParsedUciInfo>();
      let highestDepth = 0;
      let latestNodes = 0;
      let latestNps = 0;
      let finished = false;
      let searchStarted = false;
      let timedOut = false;
      let readyFencePosted = false;
      let searchTimer: ReturnType<typeof setTimeout> | null = null;
      let hangGraceTimer: ReturnType<typeof setTimeout> | null = null;
      let lastProgressEmit = 0;

      const clearTimers = () => {
        if (searchTimer) {
          clearTimeout(searchTimer);
          searchTimer = null;
        }
        if (hangGraceTimer) {
          clearTimeout(hangGraceTimer);
          hangGraceTimer = null;
        }
      };

      const cleanup = () => {
        clearTimers();
        slot.activeSearchRunning = false;
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
      };

      const startGo = () => {
        searchStarted = true;
        slot.activeSearchRunning = true;

        if (slot.supportsThreads && slot.appliedThreads !== this.desiredThreads) {
          worker.postMessage(`setoption name Threads value ${this.desiredThreads}`);
          slot.appliedThreads = this.desiredThreads;
        }
        const targetHash = slot.id === 0 ? this.desiredHashMb : Math.min(24, this.desiredHashMb);
        if (slot.supportsHash && slot.appliedHashMb !== targetHash) {
          worker.postMessage(`setoption name Hash value ${targetHash}`);
          slot.appliedHashMb = targetHash;
        }
        if (slot.currentMultiPV !== multiPV) {
          slot.currentMultiPV = multiPV;
          worker.postMessage(`setoption name MultiPV value ${multiPV}`);
        }

        const desiredSkill =
          typeof strength?.skillLevel === 'number'
            ? Math.max(0, Math.min(20, Math.round(strength.skillLevel)))
            : 20;
        const requestedElo = strength?.uciElo;
        const canUseUciElo =
          Boolean(strength?.limitStrength) &&
          typeof requestedElo === 'number' &&
          requestedElo >= slot.uciEloMin &&
          slot.supportsLimitStrength &&
          slot.supportsUciElo;

        if (slot.supportsLimitStrength && slot.appliedLimitStrength !== canUseUciElo) {
          slot.appliedLimitStrength = canUseUciElo;
          worker.postMessage(`setoption name UCI_LimitStrength value ${canUseUciElo}`);
        }
        if (canUseUciElo) {
          const clampedElo = Math.max(
            slot.uciEloMin,
            Math.min(slot.uciEloMax, Math.round(requestedElo!))
          );
          if (slot.appliedUciElo !== clampedElo) {
            slot.appliedUciElo = clampedElo;
            worker.postMessage(`setoption name UCI_Elo value ${clampedElo}`);
          }
        }
        if (slot.supportsSkillLevel && slot.appliedSkillLevel !== desiredSkill) {
          slot.appliedSkillLevel = desiredSkill;
          worker.postMessage(`setoption name Skill Level value ${desiredSkill}`);
        }

        worker.postMessage(`position fen ${fen}`);
        const goCmd =
          movetimeMs && movetimeMs > 0
            ? `go depth ${depth} movetime ${Math.round(movetimeMs)}`
            : `go depth ${depth}`;
        worker.postMessage(goCmd);

        searchTimer = setTimeout(() => {
          if (finished) return;
          timedOut = true;
          slot.needsReadyFence = true;
          worker.postMessage('stop');
          hangGraceTimer = setTimeout(() => {
            if (finished) return;
            finished = true;
            cleanup();
            this.terminateSlot(slot);
            if (parsedByPv.size > 0) {
              finalizeResult('');
            } else {
              reject(new Error('Stockfish search timed out and worker was restarted.'));
            }
          }, 2500);
        }, searchTimeoutMs);
      };

      const onAbort = () => {
        if (finished) return;
        finished = true;
        slot.needsReadyFence = true;
        if (searchStarted) {
          worker.postMessage('stop');
        } else if (readyFencePosted) {
          slot.staleReadyOkCount++;
        }
        cleanup();
        reject(new DOMException('Analysis cancelled', 'AbortError'));
      };

      const onErr = (e: ErrorEvent) => {
        if (finished) return;
        finished = true;
        cleanup();
        this.terminateSlot(slot);
        this.lastError = e.message || 'Stockfish worker crashed during analysis';
        reject(new Error(this.lastError));
      };

      const finalizeResult = (bestMoveUciRaw: string) => {
        const sortedLines = Array.from(parsedByPv.values())
          .sort((a, b) => a.multipv - b.multipv)
          .map((p) => buildEngineLine(p, fen));
        const topLine = sortedLines[0];

        const bestMoveUci = bestMoveUciRaw || topLine?.pvUci[0] || '';
        const bestMoveSan =
          topLine?.pvSan[0] ||
          (bestMoveUci ? pvUciToSan(fen, [bestMoveUci], 1)[0] || bestMoveUci : '');

        resolve({
          fen,
          depth: topLine?.depth || highestDepth || depth,
          nodes: topLine?.nodes || latestNodes,
          nps: topLine?.nps || latestNps,
          bestMoveUci,
          bestMoveSan,
          scoreCp: topLine?.scoreCp ?? 0,
          mateIn: topLine?.mateIn ?? null,
          wdl: topLine?.wdl,
          lines: sortedLines,
          engineName: slot.engineName,
          timestamp: Date.now(),
          configUsed: {
            flavor: configUsed.flavor,
            threads: slot.appliedThreads,
            hashMb: slot.appliedHashMb,
            simd: configUsed.simd,
            wdlEnabled: slot.supportsWdl,
          },
          timedOut: timedOut || undefined,
        });
      };

      const onMsg = (ev: MessageEvent) => {
        if (finished) return;
        const raw = String(ev.data || '').trim();
        if (!raw) return;

        if (!searchStarted) {
          if (raw === 'readyok') {
            if (slot.staleReadyOkCount > 0) {
              slot.staleReadyOkCount--;
              return;
            }
            startGo();
          }
          return;
        }

        if (raw.startsWith('info ')) {
          const parsed = parseUciInfoLine(raw, fenTurn);
          if (!parsed || parsed.isUpperOrLowerBound) return;

          parsedByPv.set(parsed.multipv, parsed);
          if (parsed.depth > highestDepth) highestDepth = parsed.depth;
          if (parsed.nodes > latestNodes) latestNodes = parsed.nodes;
          if (parsed.nps > latestNps) latestNps = parsed.nps;

          if (onRawProgress && parsed.multipv === 1) {
            const scoreCpWhite =
              parsed.scoreCpWhite !== null
                ? parsed.scoreCpWhite
                : parsed.mateInWhite !== null
                  ? parsed.mateInWhite > 0
                    ? 10000
                    : -10000
                  : 0;
            onRawProgress({
              depth: highestDepth,
              nodes: latestNodes,
              nps: latestNps,
              scoreCpWhite,
              mateInWhite: parsed.mateInWhite,
            });
          } else if (onProgress && !skipIntermediateSan) {
            const now = Date.now();
            if (now - lastProgressEmit >= 80 || parsed.depth >= depth) {
              lastProgressEmit = now;
              const sorted = Array.from(parsedByPv.values())
                .sort((a, b) => a.multipv - b.multipv)
                .map((p) => buildEngineLine(p, fen));
              onProgress({
                depth: highestDepth,
                nodes: latestNodes,
                nps: latestNps,
                lines: sorted,
              });
            }
          }
          return;
        }

        if (raw.startsWith('bestmove ')) {
          finished = true;
          slot.needsReadyFence = false;
          cleanup();
          const match = raw.match(/^bestmove\s+(\S+)/);
          const bestMoveUci = match && match[1] !== '(none)' ? match[1] : '';
          finalizeResult(bestMoveUci);
        }
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      readyFencePosted = true;
      worker.postMessage('isready');
    });
  }
}

export const stockfishService = new StockfishEngineService();
export { StockfishEngineService };
