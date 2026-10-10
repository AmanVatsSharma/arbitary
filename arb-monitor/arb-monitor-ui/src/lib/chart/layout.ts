/*
 * Where each part of the chart goes on the canvas: the main plot, volume bars (inside the bottom of the main plot),
 * indicator panes below it, the price axis on the right and the time axis along the bottom. All sizes are in CSS pixels.
 */

export const PRICE_AXIS_WIDTH = 68;
export const TIME_AXIS_HEIGHT = 24;

export type PaneId = 'rsi' | 'macd';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ChartLayout {
  plotW: number;
  main: Rect;
  /** Volume bars are drawn inside the bottom of `main`; null when volume is off. */
  volume: Rect | null;
  panes: Array<Rect & { id: PaneId }>;
  priceAxis: Rect;
  timeAxis: Rect;
}

/** Share of the height an indicator pane asks for, its floor in pixels, and the share the main chart must keep. */
const PANE_SHARE = 0.18;
const PANE_MIN = 70;
const MAIN_MIN_SHARE = 0.4;
const VOLUME_SHARE = 0.2;

export function computeLayout(o: { width: number; height: number; panes: readonly PaneId[]; showVolume: boolean }): ChartLayout {
  const plotW = Math.max(0, o.width - PRICE_AXIS_WIDTH);
  const body = Math.max(0, o.height - TIME_AXIS_HEIGHT);
  const count = o.panes.length;
  const paneH = count === 0 ? 0 : Math.max(0, Math.min(Math.max(PANE_MIN, Math.round(body * PANE_SHARE)), Math.floor((body * (1 - MAIN_MIN_SHARE)) / count)));
  const mainH = body - paneH * count;
  const volumeH = Math.round(mainH * VOLUME_SHARE);

  return {
    plotW,
    main: { x: 0, y: 0, w: plotW, h: mainH },
    volume: o.showVolume ? { x: 0, y: mainH - volumeH, w: plotW, h: volumeH } : null,
    panes: o.panes.map((id, i) => ({ id, x: 0, y: mainH + i * paneH, w: plotW, h: paneH })),
    priceAxis: { x: plotW, y: 0, w: PRICE_AXIS_WIDTH, h: body },
    timeAxis: { x: 0, y: body, w: plotW, h: TIME_AXIS_HEIGHT },
  };
}
