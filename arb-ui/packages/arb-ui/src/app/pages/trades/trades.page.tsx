import { useTranslation } from 'react-i18next';

interface Trade {
  id: string;
  opportunityId: string;
  exchangeA: string;
  exchangeB: string;
  symbol: string;
  side: 'long_short' | 'short_long';
  qtyA: number;
  qtyB: number;
  priceA: number;
  priceB: number;
  feesA: number;
  feesB: number;
  grossProfit: number;
  netProfit: number;
  status: 'pending' | 'filled' | 'partial' | 'failed' | 'cancelled';
  openedAt: string;
  closedAt?: string;
}

const DEMO_TRADES: Trade[] = [
  { id: 't-1', opportunityId: 'o-1', exchangeA: 'binance', exchangeB: 'okx', symbol: 'BTC/USDT', side: 'long_short', qtyA: 0.05, qtyB: 0.05, priceA: 59_980, priceB: 60_050, feesA: 5.99, feesB: 6.01, grossProfit: 3.5, netProfit: -8.5, status: 'filled', openedAt: new Date(Date.now() - 7200_000).toISOString(), closedAt: new Date(Date.now() - 7100_000).toISOString() },
  { id: 't-2', opportunityId: 'o-2', exchangeA: 'binance', exchangeB: 'okx', symbol: 'ETH/USDT', side: 'long_short', qtyA: 0.5, qtyB: 0.5, priceA: 2_400, priceB: 2_405, feesA: 1.2, feesB: 1.21, grossProfit: 2.5, netProfit: 0.09, status: 'filled', openedAt: new Date(Date.now() - 3600_000).toISOString(), closedAt: new Date(Date.now() - 3550_000).toISOString() },
  { id: 't-3', opportunityId: 'o-3', exchangeA: 'binance', exchangeB: 'okx', symbol: 'SOL/USDT', side: 'long_short', qtyA: 10, qtyB: 10, priceA: 145, priceB: 146, feesA: 1.45, feesB: 1.46, grossProfit: 10, netProfit: 7.09, status: 'pending', openedAt: new Date().toISOString() },
];

export function TradesPage() {
  const { t } = useTranslation();

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">{t('trades.title', 'Trades')}</h1>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2">ID</th>
              <th className="text-left py-2">Symbol</th>
              <th className="text-left py-2">Pair</th>
              <th className="text-right py-2">Net Profit</th>
              <th className="text-left py-2">Status</th>
              <th className="text-left py-2">Opened At</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_TRADES.map((trade) => (
              <tr key={trade.id} className="border-b">
                <td className="py-2 font-mono text-xs">{trade.id}</td>
                <td className="py-2">{trade.symbol}</td>
                <td className="py-2">{trade.exchangeA} / {trade.exchangeB}</td>
                <td className={`py-2 text-right ${trade.netProfit >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  ${trade.netProfit.toFixed(2)}
                </td>
                <td className="py-2 capitalize">{trade.status}</td>
                <td className="py-2 text-xs">{new Date(trade.openedAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
