import { DEFAULT_THRESHOLDS } from '../chess/classification';
import { DEFAULT_GLICKO2_RATING, type Glicko2Rating } from '../chess/glicko2';
import type { AnalysisSettings, ChessPuzzle, EngineEvaluation, GameRecord, TrainingPlan } from '../chess/types';

const DB_NAME = 'checkmate_ai_db';
const DB_VERSION = 1;
const MAX_EVAL_CACHE_ROWS = 3000;

export interface ImportCheckpoint {
  source: 'chesscom' | 'lichess';
  username: string;
  filtersKey: string;
  nextCursor: string | number | null; // archive index for chess.com, untilMs for lichess
  importedCount: number;
  skippedCount: number;
  updatedAt: number;
}

export const DEFAULT_SETTINGS: AnalysisSettings = {
  defaultDepth: 14,
  multiPV: 2,
  threads:
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? Math.min(4, navigator.hardwareConcurrency)
      : 1,
  hashSizeMb: 32,
  adaptiveDepth: true,
  thresholds: DEFAULT_THRESHOLDS,
  boardTheme: 'emerald',
  pieceStyle: 'neo',
  showCoordinates: true,
  showBestMoveArrow: true,
  showThreatArrows: true,
  soundEnabled: true,
  playerUsernames: {
    chesscom: '',
    lichess: '',
  },
};

let cachedDbPromise: Promise<IDBDatabase> | null = null;
let cachedIdbRef: unknown = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (cachedDbPromise && cachedIdbRef === indexedDB) {
    return cachedDbPromise;
  }
  cachedIdbRef = indexedDB;
  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) {
        db.createObjectStore('games', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('puzzles')) {
        db.createObjectStore('puzzles', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('evalCache')) {
        db.createObjectStore('evalCache', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      try {
        if ('onversionchange' in db) {
          db.onversionchange = () => {
            db.close();
            cachedDbPromise = null;
          };
        }
        if ('onclose' in db) {
          db.onclose = () => {
            cachedDbPromise = null;
          };
        }
      } catch {
        // Ignore in minimal mock IndexedDB
      }
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });
  return cachedDbPromise;
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    let result!: T;
    let settled = false;

    req.onsuccess = () => {
      result = req.result;
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      reject(req.error || new Error(`IndexedDB error in ${storeName}`));
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    tx.onerror = () => {
      if (settled) return;
      settled = true;
      reject(tx.error || req.error || new Error(`IndexedDB transaction error in ${storeName}`));
    };
    tx.onabort = () => {
      if (settled) return;
      settled = true;
      reject(tx.error || new Error(`IndexedDB transaction aborted in ${storeName}`));
    };
  });
}

export async function getAllGames(): Promise<GameRecord[]> {
  try {
    const rows = await withStore<GameRecord[]>('games', 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => b.importedAt - a.importedAt);
  } catch {
    return [];
  }
}

export async function saveGame(game: GameRecord): Promise<void> {
  await withStore('games', 'readwrite', (s) => s.put(game));
}

export async function saveGamesBatch(games: GameRecord[]): Promise<void> {
  if (games.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('games', 'readwrite');
    const store = tx.objectStore('games');
    for (const g of games) {
      store.put(g);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteGame(id: string): Promise<void> {
  await withStore('games', 'readwrite', (s) => s.delete(id));
}

export async function getAllPuzzles(): Promise<ChessPuzzle[]> {
  try {
    const rows = await withStore<ChessPuzzle[]>('puzzles', 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function savePuzzles(puzzles: ChessPuzzle[]): Promise<void> {
  if (puzzles.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('puzzles', 'readwrite');
    const store = tx.objectStore('puzzles');
    for (const p of puzzles) {
      store.put(p);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updatePuzzle(puzzle: ChessPuzzle): Promise<void> {
  await withStore('puzzles', 'readwrite', (s) => s.put(puzzle));
}

let evalCacheWritesSincePrune = 0;

async function pruneEvalCacheIfNeeded(): Promise<void> {
  evalCacheWritesSincePrune++;
  if (evalCacheWritesSincePrune < 60) return;
  evalCacheWritesSincePrune = 0;
  try {
    const count = await withStore<number>('evalCache', 'readonly', (s) => s.count());
    if (count > MAX_EVAL_CACHE_ROWS) {
      const db = await openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction('evalCache', 'readwrite');
        const store = tx.objectStore('evalCache');
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = (req.result as Array<{ key: string; value: EngineEvaluation }>) || [];
          rows.sort((a, b) => (a.value?.timestamp || 0) - (b.value?.timestamp || 0));
          const toDelete = rows.slice(0, rows.length - MAX_EVAL_CACHE_ROWS + 400);
          for (const row of toDelete) {
            store.delete(row.key);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Non-fatal
  }
}

export async function getCachedEval(key: string): Promise<EngineEvaluation | null> {
  try {
    const row = await withStore<{ key: string; value: EngineEvaluation } | undefined>(
      'evalCache',
      'readonly',
      (s) => s.get(key)
    );
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function getCachedEvalsBatch(keys: string[]): Promise<Map<string, EngineEvaluation>> {
  const result = new Map<string, EngineEvaluation>();
  if (keys.length === 0) return result;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('evalCache', 'readonly');
      const store = tx.objectStore('evalCache');
      for (const k of keys) {
        const req = store.get(k);
        req.onsuccess = () => {
          const row = req.result as { key: string; value: EngineEvaluation } | undefined;
          if (row?.value) {
            result.set(k, row.value);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal cache miss
  }
  return result;
}

export async function setCachedEval(key: string, value: EngineEvaluation): Promise<void> {
  try {
    await withStore('evalCache', 'readwrite', (s) => s.put({ key, value }));
    void pruneEvalCacheIfNeeded();
  } catch {
    // Non-fatal cache failure
  }
}

export async function setCachedEvalsBatch(
  entries: Array<{ key: string; value: EngineEvaluation }>
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('evalCache', 'readwrite');
      const store = tx.objectStore('evalCache');
      for (const entry of entries) {
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    evalCacheWritesSincePrune += entries.length;
    void pruneEvalCacheIfNeeded();
  } catch {
    // Non-fatal cache failure
  }
}

export async function getSettings(): Promise<AnalysisSettings> {
  try {
    const row = await withStore<{ key: string; value: AnalysisSettings } | undefined>(
      'meta',
      'readonly',
      (s) => s.get('settings')
    );
    if (!row?.value) return DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...row.value,
      thresholds: { ...DEFAULT_SETTINGS.thresholds, ...row.value.thresholds },
      playerUsernames: { ...DEFAULT_SETTINGS.playerUsernames, ...row.value.playerUsernames },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AnalysisSettings): Promise<void> {
  await withStore('meta', 'readwrite', (s) => s.put({ key: 'settings', value: settings }));
}

export async function getTrainingPlan(): Promise<TrainingPlan | null> {
  try {
    const row = await withStore<{ key: string; value: TrainingPlan } | undefined>(
      'meta',
      'readonly',
      (s) => s.get('trainingPlan')
    );
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function saveTrainingPlan(plan: TrainingPlan): Promise<void> {
  await withStore('meta', 'readwrite', (s) => s.put({ key: 'trainingPlan', value: plan }));
}

export async function getImportCheckpoint(source: 'chesscom' | 'lichess'): Promise<ImportCheckpoint | null> {
  try {
    const row = await withStore<{ key: string; value: ImportCheckpoint } | undefined>(
      'meta',
      'readonly',
      (s) => s.get(`importCheckpoint_${source}`)
    );
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function saveImportCheckpoint(checkpoint: ImportCheckpoint): Promise<void> {
  await withStore('meta', 'readwrite', (s) =>
    s.put({ key: `importCheckpoint_${checkpoint.source}`, value: checkpoint })
  );
}

export async function clearImportCheckpoint(source: 'chesscom' | 'lichess'): Promise<void> {
  await withStore('meta', 'readwrite', (s) => s.delete(`importCheckpoint_${source}`));
}

export interface TrainerRatingPoint {
  index: number;
  timestamp: number;
  rating: number;
  rd: number;
  delta: number;
  puzzleId: string;
  puzzleRating: number;
  solved: boolean;
  mode: 'rated' | 'streak' | 'rush';
}

export interface TrainerThemeStat {
  attempts: number;
  solved: number;
  totalTimeMs: number;
}

export interface PuzzleTrainerProfile {
  glicko: Glicko2Rating;
  ratingHistory: TrainerRatingPoint[];
  themeStats: Record<string, TrainerThemeStat>;
  totalAttempts: number;
  totalSolved: number;
  bestStreak: number;
  bestRushScore: number;
  solvedPuzzleIds: string[];
}

export const DEFAULT_TRAINER_PROFILE: PuzzleTrainerProfile = {
  glicko: { ...DEFAULT_GLICKO2_RATING },
  ratingHistory: [],
  themeStats: {},
  totalAttempts: 0,
  totalSolved: 0,
  bestStreak: 0,
  bestRushScore: 0,
  solvedPuzzleIds: [],
};

export async function getPuzzleTrainerProfile(): Promise<PuzzleTrainerProfile> {
  try {
    const row = await withStore<{ key: string; value: PuzzleTrainerProfile } | undefined>(
      'meta',
      'readonly',
      (s) => s.get('puzzleTrainerProfile')
    );
    if (!row?.value) {
      return {
        ...DEFAULT_TRAINER_PROFILE,
        glicko: { ...DEFAULT_GLICKO2_RATING },
        ratingHistory: [],
        themeStats: {},
        solvedPuzzleIds: [],
      };
    }
    return {
      ...DEFAULT_TRAINER_PROFILE,
      ...row.value,
      glicko: { ...DEFAULT_GLICKO2_RATING, ...row.value.glicko },
      ratingHistory: Array.isArray(row.value.ratingHistory) ? row.value.ratingHistory : [],
      themeStats: row.value.themeStats || {},
      solvedPuzzleIds: Array.isArray(row.value.solvedPuzzleIds) ? row.value.solvedPuzzleIds : [],
    };
  } catch {
    return {
      ...DEFAULT_TRAINER_PROFILE,
      glicko: { ...DEFAULT_GLICKO2_RATING },
      ratingHistory: [],
      themeStats: {},
      solvedPuzzleIds: [],
    };
  }
}

export async function savePuzzleTrainerProfile(profile: PuzzleTrainerProfile): Promise<void> {
  await withStore('meta', 'readwrite', (s) =>
    s.put({ key: 'puzzleTrainerProfile', value: profile })
  );
}

export async function exportAllLocalData(): Promise<string> {
  const [games, puzzles, settings, trainingPlan, trainerProfile] = await Promise.all([
    getAllGames(),
    getAllPuzzles(),
    getSettings(),
    getTrainingPlan(),
    getPuzzleTrainerProfile(),
  ]);
  return JSON.stringify(
    { version: 1, exportedAt: Date.now(), games, puzzles, settings, trainingPlan, trainerProfile },
    null,
    2
  );
}

export async function clearAllLocalData(): Promise<void> {
  const db = await openDb();
  await Promise.all(
    ['games', 'puzzles', 'evalCache', 'meta'].map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(name, 'readwrite');
          tx.objectStore(name).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    )
  );
}
