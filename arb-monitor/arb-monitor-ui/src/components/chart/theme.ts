import type { Theme } from '../../lib/chart/render';

const FALLBACK: Theme = {
  bg: '#0b0e13', panel: '#11151c', grid: '#1b212b', border: '#2f3846', text: '#e6e9ef', textDim: '#7b8698', axisBg: '#0d1118',
  up: '#2ebd85', down: '#f0616d', accent: '#5b9dff', warn: '#e3a43a', crosshair: '#7b8698',
  series: ['#5b9dff', '#b794f6', '#2dd4bf', '#f59ec7', '#9fb3c8', '#d6a56b'],
  font: '11px "Inter Variable", Inter, system-ui, sans-serif',
  mono: '11px "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, Consolas, monospace',
};

/** The chart's colours, read from the design tokens in global.css so the chart can never drift from the rest of the app. */
export function readTheme(): Theme {
  if (typeof window === 'undefined') return FALLBACK;
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: v('--bg-app', FALLBACK.bg),
    panel: v('--bg-surface', FALLBACK.panel),
    grid: v('--border-subtle', FALLBACK.grid),
    border: v('--border-strong', FALLBACK.border),
    text: v('--text-primary', FALLBACK.text),
    textDim: v('--text-tertiary', FALLBACK.textDim),
    axisBg: v('--bg-input', FALLBACK.axisBg),
    up: v('--buy', FALLBACK.up),
    down: v('--sell', FALLBACK.down),
    accent: v('--accent', FALLBACK.accent),
    warn: v('--warn', FALLBACK.warn),
    crosshair: v('--text-tertiary', FALLBACK.crosshair),
    series: [1, 2, 3, 4, 5, 6].map((n) => v(`--chart-${n}`, FALLBACK.series[n - 1])),
    font: FALLBACK.font,
    mono: FALLBACK.mono,
  };
}
