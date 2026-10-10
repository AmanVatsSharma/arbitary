'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChartCandle, ExchangeType } from '@arb-monitor/shared-types';
import { useCandles } from '../../hooks/useCandles';
import { crosshairTime, formatAxisPrice, formatCountdown, formatTimeLabel, priceDecimals, timeTickIndices } from '../../lib/chart/axis-format';
import { countdownMs, toHeikinAshi } from '../../lib/chart/candles';
import {
  drawingsStorageKey,
  hitDrawing,
  MAX_DRAWINGS,
  moveHandle,
  needsSecondPoint,
  newDrawing,
  parseDrawings,
  serializeDrawings,
  type Anchor,
  type Drawing,
} from '../../lib/chart/drawings';
import { computeFrame, computeIndicatorSet, type Frame } from '../../lib/chart/frame';
import { PRICE_AXIS_WIDTH } from '../../lib/chart/layout';
import { defaultPrefs, INTERVAL_MS, parsePrefs, PREFS_STORAGE_KEY, serializePrefs, type ChartPrefs } from '../../lib/chart/prefs';
import {
  drawBand,
  drawCandles,
  drawCloseLine,
  drawCrosshair,
  drawDrawing,
  drawFillMarker,
  drawGrid,
  drawLastPriceLine,
  drawLineSeries,
  drawMacdPane,
  drawOrderLine,
  drawPriceAxis,
  drawRsiPane,
  drawTag,
  drawTimeAxis,
  drawVolume,
  type Ctx2D,
  type Theme,
} from '../../lib/chart/render';
import { niceTicks } from '../../lib/chart/scale';
import { barContaining, indexOfTime, timeAtIndex } from '../../lib/chart/time-index';
import { barAtX, clampViewport, fitLatest, indexAtX, panBy, xOfIndex, zoomAt, type Viewport } from '../../lib/chart/viewport';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtDecimal } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { InlineAlert } from '../ui';
import { Plus } from '../ui/icons';
import { ChartLegend } from './ChartLegend';
import { ChartToolbar, type Tool } from './ChartToolbar';
import { readTheme } from './theme';
import styles from './chart.module.css';

/** An open order of the market on screen, drawn as a line across the chart. */
export interface ChartOrder {
  id: string;
  side: 'buy' | 'sell';
  price: number;
  size: number;
}

/** A fill of the market on screen, drawn as a marker on its candle. */
export interface ChartFill {
  t: number;
  side: 'buy' | 'sell';
}

export interface TradeChartProps {
  exchange: ExchangeType;
  symbol: string;
  orders: ChartOrder[];
  fills: ChartFill[];
  /** The user chose "buy limit" or "sell limit" at a price on the chart. Nothing is sent: the ticket gets the values to review. */
  onPickOrder?: (pick: { side: 'buy' | 'sell'; price: number }) => void;
  onCancelOrder?: (id: string) => void;
}

type Drag =
  | { kind: 'pan'; startX: number; startVp: Viewport }
  | { kind: 'move'; id: string; startX: number; startY: number; original: Drawing }
  | { kind: 'handle'; id: string; part: 'a' | 'b'; original: Drawing };

interface Latest {
  size: { w: number; h: number };
  candles: ChartCandle[];
  display: ChartCandle[];
  prefs: ChartPrefs;
  set: ReturnType<typeof computeIndicatorSet>;
  drawings: Drawing[];
  selectedId: string | null;
  orders: ChartOrder[];
  fills: ChartFill[];
  tool: Tool;
  intervalMs: number;
  onPickOrder?: TradeChartProps['onPickOrder'];
  onCancelOrder?: TradeChartProps['onCancelOrder'];
  loadOlder: () => void;
}

const newId = () => `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A price rounded to a sensible number of decimals for its size (the exchange adapter then fits it to the symbol's tick). */
const roundForOrder = (p: number): number => Number(p.toFixed(p >= 1000 ? 2 : p >= 1 ? 4 : p >= 0.01 ? 6 : 8));

const readStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeStorage = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the chart still works for this page view */
  }
};

/**
 * The chart: candles and indicators for the market on screen, drawing tools, and trading from the chart (the order
 * ticket is pre-filled, never sent from here). It is drawn on a canvas from the tested modules in lib/chart; this
 * component owns the viewport, the pointer handling, persistence and the paint loop.
 */
export function TradeChart({ exchange, symbol, orders, fills, onPickOrder, onCancelOrder }: TradeChartProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [prefs, setPrefs] = useState<ChartPrefs>(defaultPrefs);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setToolState] = useState<Tool>('cursor');
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ y: number; price: number } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const intervalMs = INTERVAL_MS[prefs.interval];
  const data = useCandles(exchange, symbol, prefs.interval, prefsLoaded);
  const { candles } = data;
  const display = useMemo(() => (prefs.type === 'heikin' ? toHeikinAshi(candles) : candles), [candles, prefs.type]);
  const set = useMemo(() => computeIndicatorSet(candles, prefs.indicators), [candles, prefs.indicators]);

  const vpRef = useRef<Viewport>({ barSpacing: 9, rightIndex: 0 });
  const frameRef = useRef<Frame | null>(null);
  const themeRef = useRef<Theme | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const draftRef = useRef<Drawing | null>(null);
  const cancelBoxes = useRef<Array<{ id: string; x: number; y: number; w: number; h: number }>>([]);
  const prevData = useRef<{ key: string; n: number; firstT: number }>({ key: '', n: 0, firstT: 0 });
  const raf = useRef(0);

  const latest = useRef<Latest>({} as Latest);
  latest.current = {
    size, candles, display, prefs, set, drawings, selectedId, orders, fills, tool, intervalMs, onPickOrder, onCancelOrder,
    loadOlder: () => void data.loadOlder(),
  };

  // ------------------------------------------------------------ painting

  const paint = useCallback(() => {
    const L = latest.current;
    const canvas = canvasRef.current;
    if (!canvas || L.size.w < 80 || L.size.h < 80) return;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(L.size.w * dpr);
    const ph = Math.round(L.size.h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    const ctx = context as unknown as Ctx2D;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const theme = (themeRef.current ??= readTheme());
    context.fillStyle = theme.bg;
    context.fillRect(0, 0, L.size.w, L.size.h);

    const frame = computeFrame({ width: L.size.w, height: L.size.h, candles: L.display, vp: vpRef.current, log: L.prefs.log, enabled: L.prefs.indicators, set: L.set });
    frameRef.current = frame;
    cancelBoxes.current = [];
    const main = frame.main;
    if (!main || !frame.range) return;
    const { layout } = frame;
    const vp = vpRef.current;
    const { from, to } = frame.range;
    const raw = L.candles;
    const times = L.display.map((c) => c.t);
    const interval = L.prefs.interval;

    // Axis text precision follows the tick spacing; tags (last price, crosshair) use the same readable formatter as the app.
    const step = frame.yTicks.length > 1 ? frame.yTicks[1] - frame.yTicks[0] : 1;
    const decimals = priceDecimals(Number(step.toPrecision(8)));
    const fmtAxis = (p: number) => formatAxisPrice(p, decimals);

    const tickIdx = timeTickIndices(times, from, to, L.intervalMs, vp.barSpacing, 96);
    const xPx = tickIdx.map((i) => xOfIndex(vp, layout.plotW, i));
    drawGrid(context as unknown as Ctx2D, theme, layout.main, frame.yTicks.map((p) => main.scale.toY(p)), xPx);
    for (const pane of layout.panes) drawGrid(ctx, theme, pane, [], xPx);

    // main pane content, clipped so nothing spills onto the axes
    context.save();
    context.beginPath();
    context.rect(0, 0, layout.plotW, layout.main.h);
    context.clip();
    if (layout.volume && L.prefs.indicators.includes('volume')) drawVolume(ctx, theme, L.candles, { ...main, rect: layout.volume });
    if (L.set.bb) {
      drawBand(ctx, theme.series[4], L.set.bb.upper, L.set.bb.lower, main);
      drawLineSeries(ctx, theme.series[4], L.set.bb.upper, main, 1);
      drawLineSeries(ctx, theme.series[4], L.set.bb.lower, main, 1);
      drawLineSeries(ctx, theme.series[4], L.set.bb.mid, main, 1);
    }
    if (L.prefs.type === 'line' || L.prefs.type === 'area') drawCloseLine(ctx, theme, L.display, main, L.prefs.type === 'area');
    else drawCandles(ctx, theme, L.display, main, L.prefs.type === 'bars' ? 'bars' : 'candles');
    if (L.set.sma20) drawLineSeries(ctx, theme.series[0], L.set.sma20, main, 1.4);
    if (L.set.sma50) drawLineSeries(ctx, theme.series[1], L.set.sma50, main, 1.4);
    if (L.set.ema21) drawLineSeries(ctx, theme.series[2], L.set.ema21, main, 1.4);
    if (L.set.ema200) drawLineSeries(ctx, theme.series[3], L.set.ema200, main, 1.4);
    if (L.set.vwap) drawLineSeries(ctx, theme.series[5], L.set.vwap, main, 1.4);
    context.restore();

    // indicator panes
    for (const pane of frame.panes) {
      const r = pane.g.rect;
      context.strokeStyle = theme.border;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(0, r.y + 0.5);
      context.lineTo(layout.plotW + PRICE_AXIS_WIDTH, r.y + 0.5);
      context.stroke();
      if (pane.id === 'rsi' && L.set.rsi) drawRsiPane(ctx, theme, L.set.rsi, pane.g);
      if (pane.id === 'macd' && L.set.macd) drawMacdPane(ctx, theme, L.set.macd, pane.g);
      context.fillStyle = theme.textDim;
      context.font = theme.font;
      context.textAlign = 'left';
      context.textBaseline = 'top';
      context.fillText(pane.id === 'rsi' ? 'RSI 14' : 'MACD 12 26 9', 8, r.y + 6);
      const ticks = pane.id === 'rsi' ? [30, 50, 70] : niceTicks(pane.g.scale.min, pane.g.scale.max, 3);
      drawPriceAxis(ctx, theme, { x: layout.plotW, y: r.y, w: PRICE_AXIS_WIDTH, h: r.h }, pane.g.scale, ticks, (p) => (pane.id === 'rsi' ? p.toFixed(0) : fmtInstrumentPrice(Math.abs(p)) === '-' ? '0' : (p < 0 ? '-' : '') + fmtInstrumentPrice(Math.abs(p))));
    }

    // axes
    drawPriceAxis(ctx, theme, { x: layout.plotW, y: 0, w: PRICE_AXIS_WIDTH, h: layout.main.h }, main.scale, frame.yTicks, fmtAxis);
    const labels = tickIdx.map((i, k) => ({ x: xOfIndex(vp, layout.plotW, i), text: formatTimeLabel(times[i], interval, k > 0 ? times[tickIdx[k - 1]] : undefined) }));
    drawTimeAxis(ctx, theme, layout.timeAxis, labels);

    // the latest price, with the time left in the running candle
    const last = raw[raw.length - 1];
    if (last) {
      drawLastPriceLine(ctx, theme, {
        rect: layout.main,
        axis: { x: layout.plotW, y: 0, w: PRICE_AXIS_WIDTH, h: layout.main.h },
        scale: main.scale,
        price: last.c,
        color: last.c >= last.o ? theme.up : theme.down,
        label: fmtInstrumentPrice(last.c),
        sub: formatCountdown(countdownMs(last.t, L.intervalMs, Date.now())),
      });
    }

    // everything anchored to the market: open orders, fills, drawings (clipped to the main pane)
    context.save();
    context.beginPath();
    context.rect(0, 0, layout.plotW, layout.main.h);
    context.clip();
    for (const o of L.orders) {
      const y = main.scale.toY(o.price);
      if (y < 8 || y > layout.main.h - 8) continue;
      const r = drawOrderLine(ctx, theme, { rect: layout.main, y, side: o.side, text: `${o.side === 'buy' ? 'BUY' : 'SELL'} ${fmtDecimal(o.size)} @ ${fmtInstrumentPrice(o.price)}`, cancelHit: null });
      cancelBoxes.current.push({ id: o.id, ...r.cancel });
    }
    for (const f of L.fills) {
      const i = barContaining(raw, f.t, L.intervalMs);
      if (i < from || i > to) continue;
      const c = L.display[i];
      drawFillMarker(ctx, theme, { x: xOfIndex(vp, layout.plotW, i), y: main.scale.toY(f.side === 'buy' ? c.l : c.h), side: f.side });
    }
    context.restore();

    const project = (a: Anchor) => ({ x: xOfIndex(vp, layout.plotW, indexOfTime(raw, a.t, L.intervalMs)), y: main.scale.toY(a.p) });
    const toDraw = draftRef.current ? [...L.drawings, draftRef.current] : L.drawings;
    for (const d of toDraw) {
      drawDrawing(ctx, theme, d, { project, rect: layout.main, selected: d.id === L.selectedId, intervalMs: L.intervalMs, fmtPrice: fmtInstrumentPrice });
      if (d.kind === 'hline') {
        drawTag(ctx, theme, { x: layout.plotW, y: main.scale.toY(d.a.p), w: PRICE_AXIS_WIDTH, h: 18, text: fmtInstrumentPrice(d.a.p), bg: theme.accent, fg: theme.bg });
      }
    }

    // crosshair
    const h = hoverRef.current;
    if (h && h.x >= 0 && h.x <= layout.plotW && h.y >= 0 && h.y <= layout.timeAxis.y && !dragRef.current) {
      const idx = barAtX(vp, layout.plotW, h.x, L.display.length);
      const inMain = h.y <= layout.main.h;
      drawCrosshair(ctx, theme, {
        rect: layout.main,
        axis: { x: layout.plotW, y: 0, w: PRICE_AXIS_WIDTH, h: layout.main.h },
        timeAxis: layout.timeAxis,
        x: xOfIndex(vp, layout.plotW, idx),
        y: h.y,
        priceText: inMain ? fmtInstrumentPrice(main.scale.toPrice(h.y)) : null,
        timeText: crosshairTime(L.display[idx].t, interval),
      });
    }
  }, []);

  const hoverRef = useRef<{ x: number; y: number } | null>(null);
  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      paint();
    });
  }, [paint]);

  // ------------------------------------------------------- setup and data

  // The chart's saved settings and the colours.
  useEffect(() => {
    setPrefs(parsePrefs(readStorage(PREFS_STORAGE_KEY)));
    setPrefsLoaded(true);
    themeRef.current = readTheme();
  }, []);
  useEffect(() => {
    if (prefsLoaded) writeStorage(PREFS_STORAGE_KEY, serializePrefs(prefs));
  }, [prefs, prefsLoaded]);

  // The size of the canvas area.
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) }));
    ro.observe(el);
    setSize({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) });
    return () => ro.disconnect();
  }, []);

  // Drawings belong to a market: load them when it changes, and keep a market's own list.
  const drawingsKey = drawingsStorageKey(exchange, symbol);
  const loadedKey = useRef('');
  useEffect(() => {
    setDrawings(parseDrawings(readStorage(drawingsKey)));
    setSelectedId(null);
    draftRef.current = null;
    setToolState('cursor');
    loadedKey.current = drawingsKey;
  }, [drawingsKey]);
  useEffect(() => {
    if (loadedKey.current === drawingsKey) writeStorage(drawingsKey, serializeDrawings(drawings));
  }, [drawings, drawingsKey]);

  // Keep the view sensible as data changes: fit when a market opens, follow the newest candle if it is in view, and
  // stay on the same bars when older history is added in front.
  const dataKey = `${exchange}|${symbol}|${prefs.interval}`;
  useEffect(() => {
    const n = candles.length;
    const prev = prevData.current;
    prevData.current = { key: dataKey, n, firstT: n > 0 ? candles[0].t : 0 };
    if (n === 0 || size.w < 80) return;
    const plotW = Math.max(1, size.w - PRICE_AXIS_WIDTH);
    if (prev.key !== dataKey || prev.n === 0) {
      vpRef.current = clampViewport(fitLatest(n), plotW, n);
    } else {
      const vp = vpRef.current;
      const addedFront = prev.firstT > 0 && candles[0].t < prev.firstT ? candles.findIndex((c) => c.t >= prev.firstT) : 0;
      const addedBack = n - prev.n - addedFront;
      let right = vp.rightIndex + addedFront;
      if (addedBack > 0 && vp.rightIndex >= prev.n - 2) right += addedBack; // it was showing the newest candle: keep following
      vpRef.current = clampViewport({ ...vp, rightIndex: right }, plotW, n);
    }
    schedule();
  }, [candles, dataKey, size.w, schedule]);

  // Repaint whenever something drawn has changed.
  useEffect(() => {
    schedule();
  }, [size, display, set, prefs, drawings, selectedId, orders, fills, tool, schedule]);

  // The candle countdown ticks once a second.
  useEffect(() => {
    const id = setInterval(schedule, 1000);
    return () => clearInterval(id);
  }, [schedule]);

  // Cancelling a pending frame must also clear the marker: React's dev-mode remount (and any other unmount and mount
  // of an effect) would otherwise leave `schedule` believing a frame is still coming, and the chart would never paint.
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    },
    [],
  );

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // ----------------------------------------------------------- interaction

  const posOf = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const plotWidth = () => Math.max(1, latest.current.size.w - PRICE_AXIS_WIDTH);

  /** A time (snapped to a bar) and a price for a point on the chart, or null when there is no chart there. */
  const anchorAt = (x: number, y: number): Anchor | null => {
    const f = frameRef.current;
    if (!f?.main) return null;
    const L = latest.current;
    const t = timeAtIndex(L.candles, Math.round(indexAtX(vpRef.current, plotWidth(), x)), L.intervalMs);
    const p = f.main.scale.toPrice(y);
    return Number.isFinite(p) && p > 0 && t > 0 ? { t, p } : null;
  };

  const projectFn = () => {
    const f = frameRef.current;
    const L = latest.current;
    if (!f?.main) return null;
    const scale = f.main.scale;
    return (a: Anchor) => ({ x: xOfIndex(vpRef.current, plotWidth(), indexOfTime(L.candles, a.t, L.intervalMs)), y: scale.toY(a.p) });
  };

  const maybeLoadOlder = () => {
    const f = frameRef.current;
    if (f?.range && f.range.from <= 20) latest.current.loadOlder();
  };

  const setView = (vp: Viewport) => {
    vpRef.current = clampViewport(vp, plotWidth(), latest.current.candles.length);
    maybeLoadOlder();
    schedule();
  };

  const commitDrawings = (next: Drawing[]) => {
    latest.current.drawings = next;
    setDrawings(next);
    schedule();
  };
  const select = (id: string | null) => {
    latest.current.selectedId = id;
    setSelectedId(id);
  };
  const setTool = (t: Tool) => {
    latest.current.tool = t;
    draftRef.current = null;
    setToolState(t);
    schedule();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const f = frameRef.current;
    if (!f?.main) return;
    const { x, y } = posOf(e);
    const L = latest.current;
    for (const c of cancelBoxes.current) {
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        L.onCancelOrder?.(c.id);
        return;
      }
    }
    setMenu(null);
    const inMain = x <= f.layout.plotW && y <= f.layout.main.h;

    if (L.tool !== 'cursor') {
      if (!inMain) return;
      const a = anchorAt(x, y);
      if (!a) return;
      const draft = draftRef.current;
      if (!draft) {
        const d = newDrawing(L.tool, newId(), a);
        if (needsSecondPoint(L.tool)) draftRef.current = d;
        else {
          commitDrawings([...L.drawings, d].slice(-MAX_DRAWINGS));
          select(d.id);
          setTool('cursor');
        }
      } else {
        const done = { ...draft, b: a };
        draftRef.current = null;
        commitDrawings([...L.drawings, done].slice(-MAX_DRAWINGS));
        select(done.id);
        setTool('cursor');
      }
      schedule();
      return;
    }

    const project = projectFn();
    if (project) {
      for (const d of [...L.drawings].reverse()) {
        const hit = hitDrawing(d, x, y, project, { w: f.layout.plotW, h: f.layout.main.h });
        if (!hit) continue;
        select(d.id);
        dragRef.current = hit.part === 'body' ? { kind: 'move', id: d.id, startX: x, startY: y, original: d } : { kind: 'handle', id: d.id, part: hit.part, original: d };
        e.currentTarget.setPointerCapture(e.pointerId);
        schedule();
        return;
      }
    }
    select(null);
    dragRef.current = { kind: 'pan', startX: x, startVp: vpRef.current };
    e.currentTarget.setPointerCapture(e.pointerId);
    setGrabbing(true);
    schedule();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = posOf(e);
    hoverRef.current = { x, y };
    setHover({ x, y });
    const L = latest.current;
    const drag = dragRef.current;
    if (drag?.kind === 'pan') setView(panBy(drag.startVp, x - drag.startX));
    else if (drag?.kind === 'move') {
      const project = projectFn();
      if (project) {
        const pa = project(drag.original.a);
        const pb = project(drag.original.b);
        const na = anchorAt(pa.x + (x - drag.startX), pa.y + (y - drag.startY));
        const nb = anchorAt(pb.x + (x - drag.startX), pb.y + (y - drag.startY));
        if (na && nb) commitDrawings(L.drawings.map((d) => (d.id === drag.id ? { ...drag.original, a: na, b: nb } : d)));
      }
    } else if (drag?.kind === 'handle') {
      const a = anchorAt(x, y);
      if (a) commitDrawings(L.drawings.map((d) => (d.id === drag.id ? moveHandle(drag.original, drag.part, a) : d)));
    } else if (draftRef.current) {
      const a = anchorAt(x, y);
      if (a) draftRef.current = { ...draftRef.current, b: a };
    }
    schedule();
  };

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    dragRef.current = null;
    setGrabbing(false);
    schedule();
  };

  const leave = () => {
    hoverRef.current = null;
    setHover(null);
    schedule();
  };

  const fit = () => {
    const n = latest.current.candles.length;
    if (n > 0) setView(fitLatest(n));
  };

  const openMenuAt = (y: number) => {
    const f = frameRef.current;
    if (!f?.main || !latest.current.onPickOrder || y < 0 || y > f.layout.main.h) return;
    const price = f.main.scale.toPrice(y);
    if (Number.isFinite(price) && price > 0) setMenu({ y, price });
  };

  // The wheel needs a non-passive listener to stop the page scrolling while the chart zooms.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const w = Math.max(1, latest.current.size.w - PRICE_AXIS_WIDTH);
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        vpRef.current = clampViewport(panBy(vpRef.current, -(e.deltaX || e.deltaY)), w, latest.current.candles.length);
      } else {
        vpRef.current = clampViewport(zoomAt(vpRef.current, Math.exp(-e.deltaY * 0.0015), Math.min(x, w), w), w, latest.current.candles.length);
      }
      const f = frameRef.current;
      if (f?.range && f.range.from <= 20) latest.current.loadOlder();
      schedule();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [schedule]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const w = plotWidth();
    const vp = vpRef.current;
    if (e.key === 'ArrowLeft') setView(panBy(vp, w * 0.1));
    else if (e.key === 'ArrowRight') setView(panBy(vp, -w * 0.1));
    else if (e.key === '+' || e.key === '=') setView(zoomAt(vp, 1.2, w - 1, w));
    else if (e.key === '-') setView(zoomAt(vp, 1 / 1.2, w - 1, w));
    else if (e.key === 'Escape') {
      draftRef.current = null;
      setTool('cursor');
      select(null);
      setMenu(null);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && latest.current.selectedId) {
      commitDrawings(latest.current.drawings.filter((d) => d.id !== latest.current.selectedId));
      select(null);
    } else return;
    e.preventDefault();
  };

  const screenshot = () => {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${symbol}-${prefs.interval}-${exchange}.png`;
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  // ------------------------------------------------------------------ view

  const plotW = Math.max(0, size.w - PRICE_AXIS_WIDTH);
  const mainH = frameRef.current?.layout.main.h ?? size.h;
  const legendIndex = hover && hover.x <= plotW && candles.length > 0 ? barAtX(vpRef.current, plotW, hover.x, candles.length) : candles.length - 1;
  const legendCandle = legendIndex >= 0 ? (candles[legendIndex] ?? null) : null;
  const showPlus = !!hover && !!onPickOrder && !menu && !grabbing && hover.x <= plotW && hover.y >= 0 && hover.y <= mainH && candles.length > 0;
  const message =
    data.status === 'loading' && candles.length === 0 ? 'Loading candles...' : data.status === 'error' && candles.length === 0 ? null : candles.length === 0 && data.status === 'ready' ? 'No candles for this market yet.' : null;

  return (
    <div ref={rootRef} className={styles.root}>
      <ChartToolbar
        prefs={prefs}
        onPrefs={setPrefs}
        tool={tool}
        onTool={setTool}
        hasSelection={selectedId !== null}
        hasDrawings={drawings.length > 0}
        onDeleteSelected={() => {
          commitDrawings(drawings.filter((d) => d.id !== selectedId));
          select(null);
        }}
        onClearDrawings={() => {
          commitDrawings([]);
          select(null);
        }}
        onFit={fit}
        onScreenshot={screenshot}
        fullscreen={fullscreen}
        onFullscreen={toggleFullscreen}
      />
      <div ref={areaRef} className={styles.area} tabIndex={0} onKeyDown={onKeyDown} onPointerLeave={leave} aria-label={`${symbol} chart. Arrow keys scroll, plus and minus zoom.`}>
        <canvas
          ref={canvasRef}
          className={`${styles.canvas} ${tool === 'cursor' ? (grabbing ? styles.canvasGrabbing : styles.canvasGrab) : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={fit}
          onContextMenu={(e) => {
            e.preventDefault();
            openMenuAt(posOf(e).y);
          }}
        />
        <ChartLegend
          symbol={symbol}
          venue={exchangeLabel(exchange)}
          interval={prefs.interval}
          candle={legendCandle}
          previousClose={legendIndex > 0 ? (candles[legendIndex - 1]?.c ?? null) : null}
          index={legendIndex}
          set={set}
          enabled={prefs.indicators}
          stale={data.stale}
          error={candles.length > 0 ? data.error : null}
        />
        {message && <div className={styles.overlay}>{message}</div>}
        {data.status === 'error' && candles.length === 0 && (
          <div className={styles.overlay}>
            <InlineAlert severity="error" title="The chart could not load" detail={data.error ?? 'No answer from the server.'} />
          </div>
        )}
        {showPlus && hover && (
          <button
            type="button"
            className={styles.plus}
            style={{ left: Math.max(4, plotW - 30), top: Math.max(0, hover.y - 11) }}
            aria-label="Place an order at this price"
            title="Place an order at this price"
            onClick={() => openMenuAt(hover.y)}
          >
            <Plus size={14} aria-hidden />
          </button>
        )}
        {menu && onPickOrder && (
          <div className={styles.orderMenu} style={{ left: Math.max(4, plotW - 244), top: Math.min(Math.max(4, menu.y - 36), Math.max(4, mainH - 130)) }} role="dialog" aria-label="Place an order at this price">
            <div className={styles.orderMenuTitle}>{`${symbol} at ${fmtInstrumentPrice(roundForOrder(menu.price))}. This fills the ticket for you to review; nothing is sent from here.`}</div>
            <button type="button" className={`${styles.orderBtn} ${styles.orderBuy}`} onClick={() => { onPickOrder({ side: 'buy', price: roundForOrder(menu.price) }); setMenu(null); }}>
              <span>Buy limit</span>
              <span className="num">{fmtInstrumentPrice(roundForOrder(menu.price))}</span>
            </button>
            <button type="button" className={`${styles.orderBtn} ${styles.orderSell}`} onClick={() => { onPickOrder({ side: 'sell', price: roundForOrder(menu.price) }); setMenu(null); }}>
              <span>Sell limit</span>
              <span className="num">{fmtInstrumentPrice(roundForOrder(menu.price))}</span>
            </button>
            <button type="button" className={styles.orderBtn} onClick={() => setMenu(null)}>
              Close
            </button>
          </div>
        )}
      </div>
      <div className={styles.hint}>
        Scroll to zoom, drag to pan, double-click to return to the latest. Click the plus at the right edge or right-click to place an order at a price.
      </div>
    </div>
  );
}
