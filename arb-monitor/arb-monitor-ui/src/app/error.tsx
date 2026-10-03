'use client';

import { Button, InlineAlert, PageHeader } from '../components/ui';
import { RefreshCw } from '../components/ui/icons';

/** Rendered inside the shell when a page throws, so navigation and the connection chips stay usable. */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <>
      <PageHeader title="Something went wrong" />
      <div style={{ maxWidth: 560, display: 'grid', gap: 16 }}>
        <InlineAlert
          severity="error"
          title="This page could not be displayed"
          detail="An unexpected error occurred. Your orders and settings were not changed. Try again, or open another page."
        />
        <div>
          <Button icon={RefreshCw} onClick={reset}>
            Try again
          </Button>
        </div>
      </div>
    </>
  );
}
