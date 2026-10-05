import {
  parseBinanceBookTicker,
  parseKucoinTicker,
  parseMexcAggreBookTicker,
  parseOkxBbo,
} from './parsers';
import { readFields } from './protobuf-lite';

// Real frames captured from the public feeds on 2026-10-05 (BTC/USDT).
const BINANCE = '{"u":101061111366,"s":"BTCUSDT","b":"85918.00000000","B":"2.13522000","a":"85918.01000000","A":"3.56728000"}';
const OKX =
  '{"arg":{"channel":"bbo-tbt","instId":"BTC-USDT"},"data":[{"asks":[["85912.1","0.10662546","0","5"]],"bids":[["85912","0.42024451","0","7"]],"ts":"1791207126909","seqId":82004573333}]}';
const OKX_ACK = '{"event":"subscribe","arg":{"channel":"bbo-tbt","instId":"BTC-USDT"},"connId":"d72fd4a7"}';
const KUCOIN =
  '{"topic":"/market/ticker:BTC-USDT","type":"message","subject":"trade.ticker","data":{"bestAsk":"85912.2","bestAskSize":"0.14603889","bestBid":"85912.1","bestBidSize":"0.00379519","price":"85912.1","sequence":"38204895190","size":"0.0004725","time":1791207125050}}';
const MEXC_HEX =
  '0a3473706f74407075626c69632e61676772652e626f6f6b5469636b65722e76332e6170692e7062403130306d7340425443555344541a074254435553445430f3ec8ee29034da133d0a0838353931332e3939120a302e31313535383130331a053835393134220a302e30303030313734332a0b383239363733303030303330ebec8ee29034';
const mexcFrame = () => Uint8Array.from(Buffer.from(MEXC_HEX, 'hex'));

describe('parseBinanceBookTicker', () => {
  it('reads best bid and ask from a real bookTicker frame (it carries no exchange timestamp)', () => {
    expect(parseBinanceBookTicker(BINANCE)).toEqual({ bid: 85918, ask: 85918.01 });
  });
  it('rejects anything that is not a usable quote', () => {
    expect(parseBinanceBookTicker('not json')).toBeNull();
    expect(parseBinanceBookTicker('{"result":null,"id":1}')).toBeNull();
    expect(parseBinanceBookTicker('{"b":"0","a":"1"}')).toBeNull();
    expect(parseBinanceBookTicker('{"b":"x","a":"1"}')).toBeNull();
  });
});

describe('parseOkxBbo', () => {
  it('reads the best level and the exchange timestamp from a real bbo-tbt frame', () => {
    expect(parseOkxBbo(OKX)).toEqual({ bid: 85912, ask: 85912.1, exchangeTs: 1791207126909 });
  });
  it('ignores the subscribe acknowledgement and the keepalive reply', () => {
    expect(parseOkxBbo(OKX_ACK)).toBeNull();
    expect(parseOkxBbo('pong')).toBeNull();
  });
  it('ignores a frame with an empty side', () => {
    expect(parseOkxBbo('{"data":[{"asks":[],"bids":[["1","1","0","1"]],"ts":"1"}]}')).toBeNull();
  });
});

describe('parseKucoinTicker', () => {
  it('reads best bid/ask and the exchange timestamp from a real ticker frame', () => {
    expect(parseKucoinTicker(KUCOIN)).toEqual({ bid: 85912.1, ask: 85912.2, exchangeTs: 1791207125050 });
  });
  it('ignores welcome, ack and pong frames', () => {
    expect(parseKucoinTicker('{"id":"x","type":"welcome"}')).toBeNull();
    expect(parseKucoinTicker('{"id":"1","type":"ack"}')).toBeNull();
    expect(parseKucoinTicker('{"id":"1","type":"pong"}')).toBeNull();
  });
});

describe('parseMexcAggreBookTicker (protobuf)', () => {
  it('reads best bid/ask and the send time from a real frame', () => {
    expect(parseMexcAggreBookTicker(mexcFrame())).toEqual({ bid: 85913.99, ask: 85914, exchangeTs: 1791207126643 });
  });
  it('returns null for a truncated frame instead of throwing', () => {
    const f = mexcFrame();
    expect(parseMexcAggreBookTicker(f.slice(0, 40))).toBeNull();
    expect(parseMexcAggreBookTicker(f.slice(0, 100))).toBeNull();
  });
  it('returns null for a frame that is not a book ticker', () => {
    expect(parseMexcAggreBookTicker(new Uint8Array(0))).toBeNull();
    expect(parseMexcAggreBookTicker(Uint8Array.from([0x0a, 0x03, 0x61, 0x62, 0x63]))).toBeNull();
  });
});

describe('readFields', () => {
  it('decodes varints, length-delimited fields and multi-byte tags', () => {
    const fields = readFields(mexcFrame());
    const byField = new Map(fields.map((f) => [f.field, f]));
    expect(Buffer.from(byField.get(3)!.bytes!).toString()).toBe('BTCUSDT');
    expect(byField.get(6)!.num).toBe(1791207126643);
    expect(byField.get(315)!.bytes!.length).toBe(61);
  });
  it('throws on a length that runs past the end of the buffer', () => {
    expect(() => readFields(Uint8Array.from([0x0a, 0x7f, 0x01]))).toThrow();
  });
});
