import { EmptyState, PageHeader } from '../components/ui';
import { Info } from '../components/ui/icons';

export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        icon={Info}
        title="There is nothing at this address"
        detail="Use the navigation to open Overview, Market, Trade, Account, System or Settings."
        action={{ label: 'Go to Overview', href: '/' }}
      />
    </>
  );
}
