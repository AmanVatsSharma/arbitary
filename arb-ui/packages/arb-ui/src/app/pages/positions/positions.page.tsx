import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Position {
  id: string;
  portfolioId: string;
  exchangeA: string;
  exchangeB: string;
  symbol: string;
  sideA: string;
  sideB: string;
  qtyA: number;
  qtyB: number;
  entryPriceA: number;
  entryPriceB: number;
  netPnl: number;
  status: 'open' | 'closed' | 'liquidated';
  openedAt: string;
  closedAt?: string;
}

export function PositionsPage() {
  const [positions, setPositions] = useState<Position[]>([]);
  const { t } = useTranslation();

  useEffect(() => {
    setPositions([
      { id: 'p-1', portfolioId: 'main', exchangeA: 'binance', exchangeB: 'okx', symbol: 'BTC/USDT', sideA: 'long', sideB: 'short', qtyA: 0.1, qtyB: 0.1, entryPriceA: 60_000, entryPriceB: 60_050, netPnl: 0, status: 'open', openedAt: new Date().toISOString() },
      { id: 'p-2', portfolioId: 'main', exchangeA: 'binance', exchangeB: 'okx', symbol: 'ETH/USDT', sideA: 'long', sideB: 'short', qtyA: 1.0, qtyB: 1.0, entryPriceA: 2_400, entryPriceB: 2_405, netPnl: 25, status: 'open', openedAt: new Date(Date.now() - 3600_000).toISOString() },
    ]);
  }, []);

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">{t('positions.title', 'Positions')}</h1>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2">Symbol</th>
              <th className="text-left py-2">Pair</th>
              <th className="text-left py-2">Side</th>
              <th className="text-right py-2">Net PnL</th>
              <th className="text-left py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((p) => (
              <tr key={p.id} className="border-b">
                <td className="py-2">{p.symbol}</td>
                <td className="py-2">{p.exchangeA} / {p.exchangeB}</td>
                <td className="py-2">{p.sideA} / {p.sideB}</td>
                <td className={`py-2 text-right ${p.netPnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  ${p.netPnl.toFixed(2)}
                </td>
                <td className="py-2 capitalize">{p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
