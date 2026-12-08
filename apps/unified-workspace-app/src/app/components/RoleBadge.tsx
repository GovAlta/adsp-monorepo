import { GoabBadge } from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';

interface RoleBadgeProps {
  role: string;
}

const ROLE_LABELS: Record<string, string> = {
  'platform:admin': 'Platform Admin',
  'platform:operator': 'Operator',
  'platform:metrics-reader': 'Metrics Reader',
  'platform:audit-reader': 'Audit Reader',
  'platform:feedback-reader': 'Feedback Reader',
  'tenant:admin': 'Admin',
  'tenant:member': 'Member',
};

const READER_ROLES = ['metrics-reader', 'audit-reader', 'feedback-reader'];

function getRoleType(role: string): GoabBadgeType {
  if (role.includes('platform:admin') || role.includes('platform:operator')) return 'emergency';
  if (role.includes('tenant:admin')) return 'information';
  if (READER_ROLES.some((reader) => role.includes(reader))) return 'important';
  return 'default';
}

function getRoleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/[:-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function RoleBadge({ role }: RoleBadgeProps) {
  return <GoabBadge type={getRoleType(role)} emphasis="subtle" content={getRoleLabel(role)} ariaLabel={role} />;
}
