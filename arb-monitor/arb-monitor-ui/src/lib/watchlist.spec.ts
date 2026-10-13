import { favouriteKey, favouritesFor, isFavourite, MAX_FAVOURITES, parseStored, sortFavouritesFirst, toggleFavourite } from './watchlist';

describe('favouriteKey', () => {
  it('joins exchange and symbol', () => {
    expect(favouriteKey('okx', 'ETHUSDT')).toBe('okx:ETHUSDT');
  });
});

describe('toggleFavourite', () => {
  it('adds a new favourite at the front and removes an existing one', () => {
    const added = toggleFavourite(['binance:BTCUSDT'], 'okx:ETHUSDT');
    expect(added).toEqual(['okx:ETHUSDT', 'binance:BTCUSDT']);
    expect(toggleFavourite(added, 'okx:ETHUSDT')).toEqual(['binance:BTCUSDT']);
  });

  it('does not change the list it was given', () => {
    const list = ['binance:BTCUSDT'];
    toggleFavourite(list, 'okx:ETHUSDT');
    expect(list).toEqual(['binance:BTCUSDT']);
  });

  it('keeps at most the limit, dropping the oldest', () => {
    const full = Array.from({ length: MAX_FAVOURITES }, (_, i) => `binance:A${String(i).padStart(2, '0')}USDT`);
    const next = toggleFavourite(full, 'mexc:ZZZUSDT');
    expect(next).toHaveLength(MAX_FAVOURITES);
    expect(next[0]).toBe('mexc:ZZZUSDT');
    expect(next).not.toContain(full[full.length - 1]);
  });
});

describe('isFavourite', () => {
  it('tests membership by key', () => {
    expect(isFavourite(['okx:ETHUSDT'], 'okx:ETHUSDT')).toBe(true);
    expect(isFavourite(['okx:ETHUSDT'], 'mexc:ETHUSDT')).toBe(false);
  });
});

describe('parseStored', () => {
  it('reads a saved list', () => {
    expect(parseStored('["okx:ETHUSDT","binance:BTCUSDT"]')).toEqual(['okx:ETHUSDT', 'binance:BTCUSDT']);
    expect(parseStored('["bitget:DOGEUSDT"]')).toEqual(['bitget:DOGEUSDT']);
  });

  it('tolerates anything the browser might hold: nothing, broken JSON, the wrong shape', () => {
    expect(parseStored(null)).toEqual([]);
    expect(parseStored('')).toEqual([]);
    expect(parseStored('{not json')).toEqual([]);
    expect(parseStored('{"a":1}')).toEqual([]);
    expect(parseStored('"okx:ETHUSDT"')).toEqual([]);
  });

  it('keeps only well-formed keys, once each, up to the limit', () => {
    const raw = JSON.stringify(['okx:ETHUSDT', 'okx:ETHUSDT', 'bybit:ETHUSDT', 'okx:eth', 42, null, 'mexc:SOLUSDT']);
    expect(parseStored(raw)).toEqual(['okx:ETHUSDT', 'mexc:SOLUSDT']);
    const many = JSON.stringify(Array.from({ length: 80 }, (_, i) => `binance:A${String(i).padStart(2, '0')}USDT`));
    expect(parseStored(many)).toHaveLength(MAX_FAVOURITES);
  });
});

describe('sortFavouritesFirst', () => {
  const rows = [{ k: 'binance:AAAUSDT' }, { k: 'binance:BBBUSDT' }, { k: 'binance:CCCUSDT' }, { k: 'binance:DDDUSDT' }];

  it('puts favourites first and keeps the original order inside each group', () => {
    const out = sortFavouritesFirst(rows, ['binance:DDDUSDT', 'binance:BBBUSDT'], (r) => r.k);
    expect(out.map((r) => r.k)).toEqual(['binance:BBBUSDT', 'binance:DDDUSDT', 'binance:AAAUSDT', 'binance:CCCUSDT']);
  });

  it('returns the rows unchanged when there are no favourites', () => {
    expect(sortFavouritesFirst(rows, [], (r) => r.k)).toEqual(rows);
  });
});

describe('favouritesFor', () => {
  it('lists the symbols starred on one exchange, in the order they were starred', () => {
    const favs = ['okx:SOLUSDT', 'binance:BTCUSDT', 'okx:ETHUSDT'];
    expect(favouritesFor(favs, 'okx')).toEqual(['SOLUSDT', 'ETHUSDT']);
    expect(favouritesFor(favs, 'mexc')).toEqual([]);
  });
});
