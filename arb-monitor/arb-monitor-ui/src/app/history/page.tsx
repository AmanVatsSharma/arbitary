import { Suspense } from 'react';
import { HistoryClient } from '../../components/history/HistoryClient';

/** Thin wrapper: the client reads the address (?day=, ?tab=), which needs a Suspense boundary to build. */
export default function HistoryPage() {
  return (
    <Suspense fallback={null}>
      <HistoryClient />
    </Suspense>
  );
}
