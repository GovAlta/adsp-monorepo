import type { ReactNode } from 'react';
import { GoabText } from '@abgov/react-components';
import { BackLink } from './BackLink';

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  backHref?: string;
  backLabel?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  backHref = '#overview',
  backLabel = 'Back to Overview',
}: PageHeaderProps) {
  return (
    <header className="page-header">
      <BackLink href={backHref} label={backLabel} />
      <div className="page-header__row">
        <div>
          <GoabText tag="h1" size="heading-l" mt="none" mb="2xs">
            {title}
          </GoabText>
          {description && (
            <GoabText tag="div" size="body-m" color="secondary" mt="none" mb="none" maxWidth="none">
              {description}
            </GoabText>
          )}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
    </header>
  );
}
