import type { ReactNode } from 'react';
import { GoabButton, GoabCallout, GoabSkeleton } from '@abgov/react-components';

interface LoadStateProps {
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  children: ReactNode;
}

export function LoadState({ loading, error, onRetry, children }: LoadStateProps) {
  if (loading) return <GoabSkeleton type="card" />;

  if (error) {
    return (
      <GoabCallout type="emergency" heading="Unable to load this data">
        {error}
        {onRetry && (
          <div className="load-state__retry">
            <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={onRetry}>
              Try again
            </GoabButton>
          </div>
        )}
      </GoabCallout>
    );
  }

  return <>{children}</>;
}
