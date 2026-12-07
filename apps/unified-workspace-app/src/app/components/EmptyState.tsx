import type { ReactNode } from 'react';
import { GoabIcon, GoabText } from '@abgov/react-components';
import type { GoabIconType } from '@abgov/ui-components-common';

interface EmptyStateProps {
  icon: GoabIconType;
  heading: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, heading, description, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <div aria-hidden="true">
        <GoabIcon type={icon} size="xlarge" />
      </div>
      <GoabText tag="div" size="heading-s" mt="none" mb="none">
        {heading}
      </GoabText>
      {description && (
        <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
          {description}
        </GoabText>
      )}
      {action && <div className="empty-state__action">{action}</div>}
    </div>
  );
}
