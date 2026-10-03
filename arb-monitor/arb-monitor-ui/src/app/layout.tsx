import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './global.css';
import { AppShell } from '../components/shell/AppShell';
import { Toaster } from '../components/ui';

export const metadata: Metadata = {
  title: 'Arbitary — Binance trading terminal',
  description: 'Cross-exchange arbitrage monitoring with real Binance order execution.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
        <Toaster />
      </body>
    </html>
  );
}
