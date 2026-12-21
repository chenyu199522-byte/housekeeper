/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
export type ThemeOption = {
  id: string;
  labelKey: string;
  preview: string;
  primary: string;
  secondary: string;
  material?: 'light' | 'dark';
  design?: 'studio';
};

export const DEFAULT_THEME_ID = 'default';

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'default',
    labelKey: 'themeDefault',
    preview: 'linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #111827 100%)',
    primary: '#5d5fdf',
    secondary: '#ec4899',
  },
  {
    id: 'graphite', labelKey: 'themeGraphite', material: 'dark',
    preview: 'linear-gradient(125deg, #191a1e 0 52%, #303136 52% 90%, #d82965 90%)',
    primary: '#c7245f', secondary: '#b8bdc7',
  },
  {
    id: 'cupertino', labelKey: 'themeCupertino', material: 'light', design: 'studio',
    preview: 'linear-gradient(125deg, #65bbc9, #d1edf1 60%, #edc6a3)',
    primary: '#246585', secondary: '#4d7890',
  },
  {
    id: 'tidal', labelKey: 'themeTidal', material: 'dark', design: 'studio',
    preview: 'linear-gradient(125deg, #123750, #234465 60%, #357283)',
    primary: '#8bcfee', secondary: '#abc1ef',
  },
  {
    id: 'aurora', labelKey: 'themeAurora', material: 'dark', design: 'studio',
    preview: 'linear-gradient(125deg, #292544, #483558 60%, #37545e)',
    primary: '#d0b9f5', secondary: '#9ac8ce',
  },
  {
    id: 'ember', labelKey: 'themeEmber', material: 'dark', design: 'studio',
    preview: 'linear-gradient(125deg, #362a29, #594039 60%, #6d4d39)',
    primary: '#e7c29a', secondary: '#d4b3c3',
  },
  {
    id: 'glacier', labelKey: 'themeGlacier', material: 'light',
    preview: 'linear-gradient(135deg, #b7d8e1, #e1e9ed 55%, #d6dfea)',
    primary: '#24697b', secondary: '#617ea1',
  },
  {
    id: 'porcelain', labelKey: 'themePorcelain', material: 'light',
    preview: 'linear-gradient(135deg, #e0cdb9, #eee7dd 55%, #e4dfe7)',
    primary: '#795a40', secondary: '#876b8f',
  },
  {
    id: 'smokeglass', labelKey: 'themeSmokeglass', material: 'dark',
    preview: 'linear-gradient(135deg, #25374f, #0b111d 55%, #191524)',
    primary: '#94b9f0', secondary: '#b8acd2',
  },
  {
    id: 'cyberpunk',
    labelKey: 'themeCyberpunk',
    preview: 'linear-gradient(135deg, #0b1020 0%, #1e1b4b 45%, #db2777 100%)',
    primary: '#db2777',
    secondary: '#22d3ee',
  },
  {
    id: 'zen',
    labelKey: 'themeZen',
    preview: 'linear-gradient(135deg, #0f172a 0%, #0f766e 50%, #22c55e 100%)',
    primary: '#22c55e',
    secondary: '#14b8a6',
  },
  {
    id: 'space',
    labelKey: 'themeSpace',
    preview: 'radial-gradient(circle at 20% 20%, #312e81 0%, #0f172a 55%, #020617 100%)',
    primary: '#3b82f6',
    secondary: '#a855f7',
  },
  {
    id: 'sunset',
    labelKey: 'themeSunset',
    preview: 'linear-gradient(135deg, #4c1d95 0%, #c026d3 50%, #f97316 100%)',
    primary: '#f97316',
    secondary: '#fb7185',
  },
  {
    id: 'ocean',
    labelKey: 'themeOcean',
    preview: 'linear-gradient(135deg, #0c4a6e 0%, #0284c7 50%, #22d3ee 100%)',
    primary: '#22d3ee',
    secondary: '#38bdf8',
  },
  {
    id: 'royal',
    labelKey: 'themeRoyal',
    preview: 'linear-gradient(135deg, #2e1065 0%, #7e22ce 35%, #fbbf24 100%)',
    primary: '#a855f7',
    secondary: '#fbbf24',
  },
  {
    id: 'crimson',
    labelKey: 'themeCrimson',
    preview: 'linear-gradient(135deg, #450a0a 0%, #991b1b 50%, #ef4444 100%)',
    primary: '#ef4444',
    secondary: '#f87171',
  },
];

export const getThemeOption = (id?: string) =>
  THEME_OPTIONS.find((option) => option.id === id) || THEME_OPTIONS[0];

export const applyTheme = (id?: string) => {
  const theme = getThemeOption(id);
  document.documentElement.dataset.theme = theme.id;
  if (theme.material) document.documentElement.dataset.material = theme.material;
  else delete document.documentElement.dataset.material;
  if (theme.design) document.documentElement.dataset.design = theme.design;
  else delete document.documentElement.dataset.design;
};
