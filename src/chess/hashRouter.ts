import type { NavSection } from '../pages/DashboardPage';

export type PuzzleTab = 'personal' | 'trainer';
export type TrainerModeRoute = 'rated' | 'streak' | 'rush';

export interface AppRoute {
  section: NavSection;
  gameId?: string;
  ply?: number;
  puzzlesTab?: PuzzleTab;
  puzzleTheme?: string;
  puzzleMode?: TrainerModeRoute;
  drillTaskId?: string;
}

const VALID_SECTIONS = new Set<NavSection>([
  'dashboard',
  'play',
  'analyze',
  'import',
  'history',
  'puzzles',
  'coach',
  'statistics',
  'settings',
]);

export function parseHashRoute(hash: string): AppRoute {
  const cleaned = (hash || '').replace(/^#/, '').trim();
  if (!cleaned || cleaned === '/') {
    return { section: 'dashboard' };
  }

  const [rawPath, rawQuery = ''] = cleaned.split('?');
  const segments = rawPath
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => decodeURIComponent(s.trim()))
    .filter(Boolean);

  const first = (segments[0] || 'dashboard').toLowerCase() as NavSection;
  const section: NavSection = VALID_SECTIONS.has(first) ? first : 'dashboard';
  const params = new URLSearchParams(rawQuery);

  const route: AppRoute = { section };

  if (section === 'analyze') {
    const gameParam = segments[1] || params.get('game') || undefined;
    if (gameParam) {
      route.gameId = gameParam;
    }
    const plyStr = params.get('ply');
    if (plyStr !== null) {
      const plyNum = Number(plyStr);
      if (Number.isInteger(plyNum) && plyNum >= 0) {
        route.ply = plyNum;
      }
    }
  }

  if (section === 'puzzles') {
    const tabParam = (segments[1] || params.get('tab') || '').toLowerCase();
    if (tabParam === 'trainer' || tabParam === 'personal') {
      route.puzzlesTab = tabParam;
    }
    const themeParam = params.get('theme');
    if (themeParam) {
      route.puzzleTheme = themeParam;
      if (!route.puzzlesTab) {
        route.puzzlesTab = 'trainer';
      }
    }
    const modeParam = (params.get('mode') || '').toLowerCase();
    if (modeParam === 'rated' || modeParam === 'streak' || modeParam === 'rush') {
      route.puzzleMode = modeParam;
      if (!route.puzzlesTab) {
        route.puzzlesTab = 'trainer';
      }
    }
    const taskParam = params.get('task');
    if (taskParam) {
      route.drillTaskId = taskParam;
      if (!route.puzzlesTab) {
        route.puzzlesTab = 'trainer';
      }
    }
  }

  return route;
}

export function formatHashRoute(route: AppRoute): string {
  const params = new URLSearchParams();
  let path = `/${route.section}`;

  if (route.section === 'analyze') {
    if (route.gameId) {
      path = `/analyze/${encodeURIComponent(route.gameId)}`;
    }
    if (typeof route.ply === 'number' && Number.isInteger(route.ply) && route.ply > 0) {
      params.set('ply', String(route.ply));
    }
  } else if (route.section === 'puzzles') {
    if (route.puzzlesTab === 'trainer') {
      params.set('tab', 'trainer');
      if (route.puzzleMode && route.puzzleMode !== 'rated') {
        params.set('mode', route.puzzleMode);
      }
      if (route.puzzleTheme && route.puzzleTheme !== 'all') {
        params.set('theme', route.puzzleTheme);
      }
      if (route.drillTaskId) {
        params.set('task', route.drillTaskId);
      }
    } else if (route.puzzlesTab === 'personal') {
      params.set('tab', 'personal');
    }
  }

  const qs = params.toString();
  return `#${path}${qs ? `?${qs}` : ''}`;
}
