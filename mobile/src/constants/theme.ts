/**
 * Colour palettes. `colors` is the live palette: the theme provider (src/theme) copies the light or dark
 * palette into it, then re-renders the app, so components always read the current values at render time.
 * Never copy a colour into a module-level constant; read `colors.x` inside the component instead.
 */
export const light = {
  bg: '#F6F7F5',
  card: '#FFFFFF',
  text: '#1B2420',
  muted: '#66706B',
  border: '#E3E6E2',
  primary: '#0F766E',
  onPrimary: '#FFFFFF',
  primarySoft: '#E8F3EF',
  accent: '#D97706',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
  warning: '#B54708',
  warningSoft: '#FEF4E6',
  success: '#067647',
  successSoft: '#E7F6EE',
  /** Empty part of bars and segmented controls. */
  track: '#ECEEEB',
  trackSoft: '#F1F3F0',
  /** Bars for items that are not the focus (e.g. models not selected). */
  barMuted: '#9AA39E',
  /** Validation period on the testing timeline. */
  validation: '#9CC9C2',
  tooltipBg: '#1B2420',
  tooltipText: '#FFFFFF',
  tooltipMuted: '#D5DAD7',
};

export type Palette = typeof light;

export const dark: Palette = {
  bg: '#0D1311',
  card: '#161E1B',
  text: '#E6ECE9',
  muted: '#9AA6A0',
  border: '#28322E',
  primary: '#2BB5A5',
  onPrimary: '#04201C',
  primarySoft: '#14302B',
  accent: '#F5A524',
  danger: '#F28B82',
  dangerSoft: '#3A1D1B',
  warning: '#F3B358',
  warningSoft: '#33260F',
  success: '#5BD195',
  successSoft: '#12301F',
  track: '#25302C',
  trackSoft: '#1D2623',
  barMuted: '#5E6B65',
  validation: '#2C6E65',
  tooltipBg: '#E6ECE9',
  tooltipText: '#0D1311',
  tooltipMuted: '#46524C',
};

export type Scheme = 'light' | 'dark';

/** The live palette. */
export const colors: Palette = { ...light };

const listeners = new Set<() => void>();

/** Stylesheets built from `colors` register here so they are rebuilt when the palette changes. */
export function onPaletteChange(fn: () => void): void {
  listeners.add(fn);
}

let applied: Scheme = 'light';

export function applyPalette(scheme: Scheme): void {
  if (scheme === applied) return;
  applied = scheme;
  Object.assign(colors, scheme === 'dark' ? dark : light);
  listeners.forEach((fn) => fn());
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 8, md: 12, lg: 16 };
