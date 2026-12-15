export type BoardThemeId =
  | 'emerald'
  | 'walnut'
  | 'maple'
  | 'slate'
  | 'ocean'
  | 'midnight'
  | 'sand'
  | 'plum';

export interface BoardThemeConfig {
  id: BoardThemeId;
  label: string;
  description: string;
  light: string;
  dark: string;
  lastLight: string;
  lastDark: string;
  coordOnLight: string;
  coordOnDark: string;
  woodGrain?: boolean;
}

export const BOARD_THEMES: Record<BoardThemeId, BoardThemeConfig> = {
  emerald: {
    id: 'emerald',
    label: 'Emerald Tournament',
    description: 'Crisp sage ivory and forest green tournament squares',
    light: '#e8ece6',
    dark: '#4a7c59',
    lastLight: '#d8e39a',
    lastDark: '#7ba65b',
    coordOnLight: '#31573c',
    coordOnDark: '#eef4ec',
  },
  maple: {
    id: 'maple',
    label: 'Maple & Oak',
    description: 'Classic birch cream and warm golden oak wood finish',
    light: '#f0d9b5',
    dark: '#b58863',
    lastLight: '#cdd26a',
    lastDark: '#aaa23a',
    coordOnLight: '#7a5436',
    coordOnDark: '#faf1e2',
    woodGrain: true,
  },
  walnut: {
    id: 'walnut',
    label: 'Walnut Wood',
    description: 'Rich artisan walnut grain with warm parchment squares',
    light: '#edd9bd',
    dark: '#9b6b43',
    lastLight: '#e6d27a',
    lastDark: '#b89441',
    coordOnLight: '#6b4527',
    coordOnDark: '#faefe0',
    woodGrain: true,
  },
  ocean: {
    id: 'ocean',
    label: 'Ocean Blue',
    description: 'Cool ice white and deep coastal navy squares',
    light: '#e6edf4',
    dark: '#4d7399',
    lastLight: '#c7df9e',
    lastDark: '#699985',
    coordOnLight: '#2e4d6b',
    coordOnDark: '#eef4fa',
  },
  slate: {
    id: 'slate',
    label: 'Classic Slate',
    description: 'Neutral cool stone and muted charcoal slate contrast',
    light: '#dce2e8',
    dark: '#5b6c7d',
    lastLight: '#cdd892',
    lastDark: '#7b9370',
    coordOnLight: '#384654',
    coordOnDark: '#eef2f6',
  },
  sand: {
    id: 'sand',
    label: 'Sandstone & Espresso',
    description: 'Muted desert sandstone paired with dark espresso timber',
    light: '#eee4d6',
    dark: '#795945',
    lastLight: '#ded583',
    lastDark: '#9e8b4c',
    coordOnLight: '#543b2c',
    coordOnDark: '#f7f1e8',
    woodGrain: true,
  },
  midnight: {
    id: 'midnight',
    label: 'Midnight Matte',
    description: 'Low-glare dark mode stone and graphite squares',
    light: '#9da6b0',
    dark: '#3e4650',
    lastLight: '#9cb06b',
    lastDark: '#5b7248',
    coordOnLight: '#222830',
    coordOnDark: '#dce2e8',
  },
  plum: {
    id: 'plum',
    label: 'Royal Plum',
    description: 'Soft lavender tint with muted aubergine squares',
    light: '#ebe6f0',
    dark: '#6f5785',
    lastLight: '#d3dc94',
    lastDark: '#87936e',
    coordOnLight: '#49355c',
    coordOnDark: '#f5f2f8',
  },
};

export const BOARD_THEME_LIST: BoardThemeConfig[] = [
  BOARD_THEMES.emerald,
  BOARD_THEMES.maple,
  BOARD_THEMES.walnut,
  BOARD_THEMES.ocean,
  BOARD_THEMES.slate,
  BOARD_THEMES.sand,
  BOARD_THEMES.midnight,
  BOARD_THEMES.plum,
];

export const WOOD_GRAIN_OVERLAY =
  'linear-gradient(0deg, rgba(255,255,255,0.025) 0%, rgba(0,0,0,0.02) 32%, rgba(255,255,255,0.018) 64%, rgba(0,0,0,0.025) 100%)';

export function getBoardTheme(themeId?: string | null): BoardThemeConfig {
  if (themeId && themeId in BOARD_THEMES) {
    return BOARD_THEMES[themeId as BoardThemeId];
  }
  return BOARD_THEMES.emerald;
}
