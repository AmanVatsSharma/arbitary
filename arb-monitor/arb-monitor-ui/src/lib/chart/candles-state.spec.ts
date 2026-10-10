import { candlesReducer, initialCandles, type CandlesState } from './candles-state';

const c = (t: number, cl = t) => ({ t, o: cl, h: cl + 1, l: cl - 1, c: cl, v: 1 });
const KEY = 'binance|ETHUSDT|15m';

const ready = (candles = [c(100), c(200), c(300)]): CandlesState =>
  candlesReducer(initialCandles(KEY), { type: 'loaded', key: KEY, candles, stale: false, at: 1000 });

describe('candlesReducer', () => {
  it('starts loading, with nothing', () => {
    const s = initialCandles(KEY);
    expect(s).toMatchObject({ key: KEY, candles: [], status: 'loading', error: null, exhausted: false, loadingOlder: false });
  });

  it('shows the first answer', () => {
    const s = ready();
    expect(s.status).toBe('ready');
    expect(s.candles.map((x) => x.t)).toEqual([100, 200, 300]);
    expect(s.updatedAt).toBe(1000);
  });

  it('ignores any answer for a symbol or timeframe the user has already left', () => {
    const s = ready();
    const after = candlesReducer(s, { type: 'polled', key: 'binance|SOLUSDT|15m', candles: [c(999)], stale: false, at: 2000 });
    expect(after).toBe(s);
    expect(candlesReducer(s, { type: 'older', key: 'other', candles: [c(1)] })).toBe(s);
    expect(candlesReducer(s, { type: 'failed', key: 'other', message: 'x' })).toBe(s);
  });

  it('resets everything when the key changes', () => {
    const s = candlesReducer(ready(), { type: 'reset', key: 'okx|ETHUSDT|1h' });
    expect(s).toMatchObject({ key: 'okx|ETHUSDT|1h', candles: [], status: 'loading' });
  });

  it('folds a live poll into the series: the forming candle updates, a new one is added', () => {
    const polled = candlesReducer(ready(), { type: 'polled', key: KEY, candles: [c(300, 350), c(400, 360)], stale: false, at: 2000 });
    expect(polled.candles.map((x) => x.t)).toEqual([100, 200, 300, 400]);
    expect(polled.candles[2].c).toBe(350);
    expect(polled.updatedAt).toBe(2000);
  });

  it('keeps what it has and marks the data stale when the server says the answer is old', () => {
    const s = candlesReducer(ready(), { type: 'polled', key: KEY, candles: [c(300)], stale: true, at: 2000 });
    expect(s.stale).toBe(true);
    const fresh = candlesReducer(s, { type: 'polled', key: KEY, candles: [c(300)], stale: false, at: 3000 });
    expect(fresh.stale).toBe(false);
  });

  it('adds older history in front, and stops asking when an answer brings nothing new', () => {
    const s = candlesReducer(ready(), { type: 'olderStart', key: KEY });
    expect(s.loadingOlder).toBe(true);
    const older = candlesReducer(s, { type: 'older', key: KEY, candles: [c(40), c(70)] });
    expect(older.candles.map((x) => x.t)).toEqual([40, 70, 100, 200, 300]);
    expect(older.loadingOlder).toBe(false);
    expect(older.exhausted).toBe(false);
    const empty = candlesReducer(older, { type: 'older', key: KEY, candles: [] });
    expect(empty.exhausted).toBe(true);
    expect(candlesReducer(older, { type: 'older', key: KEY, candles: [c(100)] }).exhausted).toBe(true); // only overlap
  });

  it('reports a failure on an empty chart as an error, but keeps a chart that already has data', () => {
    const empty = candlesReducer(initialCandles(KEY), { type: 'failed', key: KEY, message: 'Binance: HTTP 500' });
    expect(empty).toMatchObject({ status: 'error', error: 'Binance: HTTP 500' });
    const withData = candlesReducer(ready(), { type: 'failed', key: KEY, message: 'timeout' });
    expect(withData.status).toBe('ready');
    expect(withData.error).toBe('timeout');
    expect(withData.candles).toHaveLength(3);
  });

  it('clears an error as soon as an answer arrives', () => {
    const failed = candlesReducer(initialCandles(KEY), { type: 'failed', key: KEY, message: 'x' });
    const ok = candlesReducer(failed, { type: 'loaded', key: KEY, candles: [c(100)], stale: false, at: 5 });
    expect(ok).toMatchObject({ status: 'ready', error: null });
  });

  it('does not mutate the previous state', () => {
    const s = ready();
    const snapshot = JSON.stringify(s);
    candlesReducer(s, { type: 'polled', key: KEY, candles: [c(400)], stale: false, at: 9 });
    candlesReducer(s, { type: 'older', key: KEY, candles: [c(10)] });
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});
