import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

interface DailyPnL {
  date: string;
  pnl: number;
  trades: number;
}

const DEMO_PNL: DailyPnL[] = Array.from({ length: 30 }).map((_, i) => {
  const d = new Date();
  d.setDate(d.getDate() - (29 - i));
  const pnl = Number((Math.random() * 40 - 10).toFixed(2));
  return {
    date: d.toISOString().slice(0, 10),
    pnl,
    trades: Math.floor(Math.random() * 12),
  };
});

export function AnalyticsPage() {
  const { t } = useTranslation();
  const totalPnL = useMemo(
    () => DEMO_PNL.reduce((acc, d) => acc + d.pnl, 0),
    [],
  );
  const totalTrades = useMemo(
    () => DEMO_PNL.reduce((acc, d) => acc + d.trades, 0),
    [],
  );
  const winRate = useMemo(
    () => (DEMO_PNL.filter((d) => d.pnl > 0).length / DEMO_PNL.length) * 100,
    [],
  );

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">{t('analytics.title', 'Analytics')}</h1>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="border rounded p-4">
          <p className="text-xs text-gray-500">30d Net PnL</p>
          <p className={`text-2xl font-bold ${totalPnL >= 0 ? 'text-green-600' : 'text-red-600'}`}>
            ${totalPnL.toFixed(2)}
          </p>
        </div>
        <div className="border rounded p-4">
          <p className="text-xs text-gray-500">Total Trades (30d)</p>
          <p className="text-2xl font-bold">{totalTrades}</p>
        </div>
        <div className="border rounded p-4">
          <p className="text-xs text-gray-500">Win Rate (30d)</p>
          <p className="text-2xl font-bold">{winRate.toFixed(1)}%</p>
        </div>
      </div>

      <h2 className="font-semibold mb-2">Daily PnL</h2>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-1">Date</th>
              <th className="text-left py-1">Trades</th>
              <th className="text-right py-1">PnL</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_PNL.map((d) => (
              <tr key={d.date} className="border-b">
                <td className="py-1">{d.date}</td>
                <td className="py-1">{d.trades}</td>
                <td className={`py-1 text-right ${d.pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  ${d.pnl.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
