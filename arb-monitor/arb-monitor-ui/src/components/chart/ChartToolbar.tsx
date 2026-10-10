'use client';

import { useState } from 'react';
import type { DrawingKind } from '../../lib/chart/drawings';
import { ALL_INDICATORS, CHART_TYPES, INTERVALS, toggleIndicator, type ChartPrefs, type ChartType, type IndicatorKey } from '../../lib/chart/prefs';
import {
  AlignJustify,
  Camera,
  ChevronDown,
  Eraser,
  GripVertical,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  RefreshCw,
  Ruler,
  Square,
  Trash2,
  TrendingUp,
} from '../ui/icons';
import styles from './chart.module.css';

export type Tool = 'cursor' | DrawingKind;

const TOOLS: Array<{ id: Tool; label: string; icon: typeof Minus }> = [
  { id: 'cursor', label: 'Cursor: pan, select and move drawings', icon: MousePointer2 },
  { id: 'trend', label: 'Trend line (two clicks)', icon: TrendingUp },
  { id: 'hline', label: 'Horizontal line (one click)', icon: Minus },
  { id: 'vline', label: 'Vertical line (one click)', icon: GripVertical },
  { id: 'rect', label: 'Rectangle (two clicks)', icon: Square },
  { id: 'fib', label: 'Fibonacci retracement (two clicks)', icon: AlignJustify },
  { id: 'measure', label: 'Measure price, percent and bars (two clicks)', icon: Ruler },
];

const TYPE_LABEL: Record<ChartType, string> = { candles: 'Candles', heikin: 'Heikin-Ashi', bars: 'Bars', line: 'Line', area: 'Area' };

/** Name and (for lines on the price axis) the colour slot of each indicator in the menu. */
const INDICATOR_MENU: Array<{ key: IndicatorKey; label: string; slot?: number }> = [
  { key: 'sma20', label: 'SMA 20', slot: 0 },
  { key: 'sma50', label: 'SMA 50', slot: 1 },
  { key: 'ema21', label: 'EMA 21', slot: 2 },
  { key: 'ema200', label: 'EMA 200', slot: 3 },
  { key: 'bb', label: 'Bollinger 20, 2', slot: 4 },
  { key: 'vwap', label: 'VWAP (daily)', slot: 5 },
  { key: 'volume', label: 'Volume' },
  { key: 'rsi', label: 'RSI 14' },
  { key: 'macd', label: 'MACD 12, 26, 9' },
];

export interface ChartToolbarProps {
  prefs: ChartPrefs;
  onPrefs: (next: ChartPrefs) => void;
  tool: Tool;
  onTool: (tool: Tool) => void;
  hasSelection: boolean;
  hasDrawings: boolean;
  onDeleteSelected: () => void;
  onClearDrawings: () => void;
  onFit: () => void;
  onScreenshot: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
}

export function ChartToolbar(p: ChartToolbarProps) {
  const [open, setOpen] = useState(false);
  const active = p.prefs.indicators.length;

  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Chart controls">
      <div className={styles.group} role="group" aria-label="Timeframe">
        {INTERVALS.map((iv) => (
          <button
            key={iv}
            type="button"
            className={`${styles.tbtn} ${p.prefs.interval === iv ? styles.tbtnOn : ''}`}
            aria-pressed={p.prefs.interval === iv}
            onClick={() => p.onPrefs({ ...p.prefs, interval: iv })}
          >
            {iv}
          </button>
        ))}
      </div>

      <span className={styles.sep} aria-hidden />

      <select
        className={styles.select}
        aria-label="Chart type"
        value={p.prefs.type}
        onChange={(e) => p.onPrefs({ ...p.prefs, type: e.target.value as ChartType })}
      >
        {CHART_TYPES.map((t) => (
          <option key={t} value={t}>
            {TYPE_LABEL[t]}
          </option>
        ))}
      </select>

      <div className={styles.menuWrap} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
        <button type="button" className={`${styles.tbtn} ${active > 0 ? styles.tbtnOn : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Layers size={14} aria-hidden />
          Indicators{active > 0 ? ` (${active})` : ''}
          <ChevronDown size={12} aria-hidden />
        </button>
        {open && (
          <>
            <div style={{ position: 'fixed', inset: 0, zIndex: 39 }} onClick={() => setOpen(false)} aria-hidden />
            <div className={styles.menu} role="menu" aria-label="Indicators">
              <div className={styles.menuTitle}>On the price chart</div>
              {INDICATOR_MENU.filter((i) => i.slot !== undefined).map((i) => (
                <label key={i.key} className={styles.menuItem}>
                  <input type="checkbox" checked={p.prefs.indicators.includes(i.key)} onChange={() => p.onPrefs(toggleIndicator(p.prefs, i.key))} />
                  {i.label}
                  <span className={styles.swatch} style={{ background: `var(--chart-${(i.slot ?? 0) + 1})` }} aria-hidden />
                </label>
              ))}
              <div className={styles.menuTitle}>Panes</div>
              {INDICATOR_MENU.filter((i) => i.slot === undefined).map((i) => (
                <label key={i.key} className={styles.menuItem}>
                  <input type="checkbox" checked={p.prefs.indicators.includes(i.key)} onChange={() => p.onPrefs(toggleIndicator(p.prefs, i.key))} />
                  {i.label}
                </label>
              ))}
              <div className={styles.menuTitle}>Scale</div>
              <label className={styles.menuItem}>
                <input type="checkbox" checked={p.prefs.log} onChange={(e) => p.onPrefs({ ...p.prefs, log: e.target.checked })} />
                Logarithmic price scale
              </label>
            </div>
          </>
        )}
      </div>

      <span className={styles.sep} aria-hidden />

      <div className={styles.group} role="group" aria-label="Drawing tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.tbtn} ${p.tool === t.id ? styles.tbtnOn : ''}`}
            aria-pressed={p.tool === t.id}
            aria-label={t.label}
            title={t.label}
            onClick={() => p.onTool(t.id)}
          >
            <t.icon size={15} aria-hidden />
          </button>
        ))}
        <button type="button" className={styles.tbtn} aria-label="Delete the selected drawing" title="Delete the selected drawing (Delete key)" disabled={!p.hasSelection} onClick={p.onDeleteSelected}>
          <Trash2 size={15} aria-hidden />
        </button>
        <button type="button" className={styles.tbtn} aria-label="Remove all drawings from this market" title="Remove all drawings from this market" disabled={!p.hasDrawings} onClick={p.onClearDrawings}>
          <Eraser size={15} aria-hidden />
        </button>
      </div>

      <span className={styles.spacer} />

      <div className={styles.group}>
        <button type="button" className={styles.tbtn} title="Show the latest candles (double-click the chart too)" aria-label="Show the latest candles" onClick={p.onFit}>
          <RefreshCw size={14} aria-hidden />
        </button>
        <button type="button" className={styles.tbtn} title="Save the chart as an image" aria-label="Save the chart as an image" onClick={p.onScreenshot}>
          <Camera size={15} aria-hidden />
        </button>
        <button type="button" className={styles.tbtn} title={p.fullscreen ? 'Leave full screen' : 'Full screen'} aria-label={p.fullscreen ? 'Leave full screen' : 'Full screen'} onClick={p.onFullscreen}>
          {p.fullscreen ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </button>
      </div>
    </div>
  );
}

export { ALL_INDICATORS };
