import type { Metadata } from 'next';
import './global.css';

export const metadata: Metadata = {
  title: 'ARB·MONITOR — Cross-Exchange Arbitrage Terminal',
  description:
    'Live cross-exchange arbitrage opportunities: route ranking, heatmap matrix, quotes comparison and venue latency, streamed over SSE.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
