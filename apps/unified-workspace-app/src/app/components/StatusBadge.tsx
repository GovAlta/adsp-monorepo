import { GoabBadge } from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';

const STATUS_TYPES: Record<string, GoabBadgeType> = {
  active: 'success',
  inactive: 'archived',
  deleted: 'archived',
  pending: 'important',
};

interface StatusBadgeProps {
  status?: string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const label = (status || 'active').toLowerCase().trim();

  return <GoabBadge type={STATUS_TYPES[label] ?? 'information'} emphasis="subtle" content={label} />;
}
