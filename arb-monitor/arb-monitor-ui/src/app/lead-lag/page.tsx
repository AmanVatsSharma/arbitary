import { Suspense } from 'react';
import { LeadLagClient } from '../../components/leadlag/LeadLagClient';

// useSearchParams (the ?view= switch) needs a Suspense boundary above it.
export default function LeadLagPage() {
  return (
    <Suspense fallback={null}>
      <LeadLagClient />
    </Suspense>
  );
}
