import { DEFAULT_THRESHOLDS } from '../chess/classification';
import type { AnalysisSettings, ChessPuzzle, EngineEvaluation, GameRecord, TrainingPlan } from '../chess/types';

const DB_NAME = 'checkmate_ai_db';
const DB_VERSION = 1;

export const DEFAULT_SETTINGS: AnalysisSettings = {
  defaultDepth: 18,
  multiPV: 3,
  threads: typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? Math.min(4, navigator.hardwareConcurrency) : 1,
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error(`IndexedDB error in ${storeName}`));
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

export async function setCachedEval(key: string, value: EngineEvaluation): Promise<void> {
  try {
    await withStore('evalCache', 'readwrite', (s) => s.put({ key, value }));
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

export async function exportAllLocalData(): Promise<string> {
  const [games, puzzles, settings, trainingPlan] = await Promise.all([
    getAllGames(),
    getAllPuzzles(),
    getSettings(),
    getTrainingPlan(),
  ]);
  return JSON.stringify({ version: 1, exportedAt: Date.now(), games, puzzles, settings, trainingPlan }, null, 2);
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
