import { Activity, ArrowLeftRight, CandlestickChart, History, LayoutDashboard, Radar, Settings, Wallet, Zap } from '../ui/icons';

/** The single source for navigation: the sidebar renders it, tests and screenshots enumerate it. */
export const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/market', label: 'Market', icon: CandlestickChart },
  { href: '/lead-lag', label: 'Lead-Lag', icon: Radar },
  { href: '/scanner', label: 'Arbitrage', icon: Zap },
  { href: '/trade', label: 'Trade', icon: ArrowLeftRight },
  { href: '/history', label: 'History', icon: History },
  { href: '/account', label: 'Account', icon: Wallet },
  { href: '/system', label: 'System', icon: Activity },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export const isActive = (pathname: string, href: string) =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
