import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';

export function NotFound() {
  return (
    <div className="page">
      <PageHeader title="Page not found" />
      <EmptyState
        icon="search"
        heading="This page doesn't exist or you don't have access to it"
        description="Use the menu to open a page you can view."
      />
    </div>
  );
}
