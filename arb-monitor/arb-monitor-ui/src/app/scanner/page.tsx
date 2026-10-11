import { Suspense } from 'react';
import { ScannerClient } from '../../components/scanner/ScannerClient';

/** Thin wrapper: the client reads the address (?tab=), which needs a Suspense boundary to build. */
export default function ScannerPage() {
  return (
    <Suspense fallback={null}>
      <ScannerClient />
    </Suspense>
  );
}
