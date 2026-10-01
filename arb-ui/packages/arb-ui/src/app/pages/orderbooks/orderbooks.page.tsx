import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface OrderBookRow {
  price: number;
  size: number;
  total: number;
}

interface OrderBookData {
  exchange: string;
  symbol: string;
  bids: OrderBookRow[];
  asks: OrderBookRow[];
  spread: number;
}

export function OrderBooksPage() {
  const [books, setBooks] = useState<OrderBookData[]>([]);
  const { t } = useTranslation();

  useEffect(() => {
    setBooks([
      {
        exchange: 'binance',
        symbol: 'BTC/USDT',
        bids: [
          { price: 59980, size: 0.15, total: 0.15 },
          { price: 59975, size: 0.3, total: 0.45 },
          { price: 59970, size: 0.2, total: 0.65 },
        ],
        asks: [
          { price: 60020, size: 0.1, total: 0.1 },
          { price: 60025, size: 0.25, total: 0.35 },
          { price: 60030, size: 0.4, total: 0.75 },
        ],
        spread: 40,
      },
      {
        exchange: 'okx',
        symbol: 'BTC/USDT',
        bids: [
          { price: 59985, size: 0.2, total: 0.2 },
          { price: 59978, size: 0.15, total: 0.35 },
          { price: 59972, size: 0.35, total: 0.7 },
        ],
        asks: [
          { price: 60015, size: 0.18, total: 0.18 },
          { price: 60022, size: 0.22, total: 0.4 },
          { price: 60028, size: 0.3, total: 0.7 },
        ],
        spread: 30,
      },
    ]);
  }, []);

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">{t('orderbooks.title', 'Order Books')}</h1>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {books.map((book) => (
          <div key={book.exchange} className="border rounded p-4">
            <h2 className="font-semibold mb-2">{book.exchange} — {book.symbol}</h2>
            <p className="text-xs text-gray-500 mb-2">Spread: ${book.spread.toFixed(2)}</p>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <h3 className="text-green-700 text-sm mb-1">Bids</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left">Price</th>
                      <th className="text-right">Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.bids.map((row) => (
                      <tr key={row.price}>
                        <td className="text-green-700">{row.price.toFixed(2)}</td>
                        <td className="text-right">{row.size.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="text-red-700 text-sm mb-1">Asks</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left">Price</th>
                      <th className="text-right">Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.asks.map((row) => (
                      <tr key={row.price}>
                        <td className="text-red-700">{row.price.toFixed(2)}</td>
                        <td className="text-right">{row.size.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
