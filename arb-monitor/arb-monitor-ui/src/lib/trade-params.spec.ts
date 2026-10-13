import { buildTradeHref, parseTradeParams } from './trade-params';

describe('parseTradeParams', () => {
  it('reads a valid exchange and symbol, normalising case', () => {
    expect(parseTradeParams('exchange=okx&symbol=ethusdt')).toEqual({ exchange: 'okx', symbol: 'ETHUSDT' });
    expect(parseTradeParams('exchange=bitget&symbol=ethusdt')).toEqual({ exchange: 'bitget', symbol: 'ETHUSDT' });
    expect(parseTradeParams('?exchange=MEXC&symbol=SOLUSDT')).toEqual({ exchange: 'mexc', symbol: 'SOLUSDT' });
  });

  it('gives null for anything missing or not valid, so the page falls back to its defaults', () => {
    expect(parseTradeParams('')).toEqual({ exchange: null, symbol: null });
    expect(parseTradeParams('exchange=bybit&symbol=ETH%2FUSDT')).toEqual({ exchange: null, symbol: null });
    expect(parseTradeParams('exchange=binance&symbol=ETHBTC')).toEqual({ exchange: 'binance', symbol: null });
    expect(parseTradeParams('symbol=<script>')).toEqual({ exchange: null, symbol: null });
  });

  it('takes the first value when a parameter is repeated', () => {
    expect(parseTradeParams('exchange=okx&exchange=mexc&symbol=ETHUSDT&symbol=SOLUSDT')).toEqual({ exchange: 'okx', symbol: 'ETHUSDT' });
  });
});

describe('buildTradeHref', () => {
  it('builds the deep link the instrument browser uses', () => {
    expect(buildTradeHref('kucoin', 'SOLUSDT')).toBe('/trade?exchange=kucoin&symbol=SOLUSDT');
  });
});
