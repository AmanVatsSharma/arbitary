import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

const Dashboard = lazy(() => import('./pages/dashboard/dashboard.page'));
const Positions = lazy(() => import('./pages/positions/positions.page'));
const OrderBooks = lazy(() => import('./pages/orderbooks/orderbooks.page'));
const Trades = lazy(() => import('./pages/trades/trades.page'));
const Analytics = lazy(() => import('./pages/analytics/analytics.page'));
const Settings = lazy(() => import('./pages/settings/settings.page'));

function Loading() {
  return <div className="p-6 text-gray-500">Loading…</div>;
}

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/positions" element={<Positions />} />
          <Route path="/orderbooks" element={<OrderBooks />} />
          <Route path="/trades" element={<Trades />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
