import { Outlet } from 'react-router-dom';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/positions', label: 'Positions' },
  { to: '/orderbooks', label: 'Order Books' },
  { to: '/trades', label: 'Trades' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/settings', label: 'Settings' },
];

export function AppLayout() {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b">
        <nav className="mx-auto max-w-6xl px-4 h-12 flex items-center gap-4 text-sm">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.to}
              href={item.to}
              className="text-gray-700 hover:text-black"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl">
        <Outlet />
      </main>
    </div>
  );
}
