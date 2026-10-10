import { Suspense } from 'react';
import { TradeClient } from '../../components/trade/TradeClient';

/** Thin wrapper: the client reads the address (?exchange=&symbol=), which needs a Suspense boundary to build. */
export default function TradePage() {
  return (
    <Suspense fallback={null}>
      <TradeClient />
    </Suspense>
  );
}
