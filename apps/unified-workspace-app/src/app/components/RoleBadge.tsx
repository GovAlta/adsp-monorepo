import type { CSSProperties } from 'react';

interface RoleBadgeProps {
  role: string;
  size?: 'sm' | 'md';
}

function getRoleStyle(role: string): CSSProperties {
  if (role.includes('platform:admin') || role.includes('platform:operator')) {
    return { background: '#FEE2E2', color: '#991B1B', border: '1px solid #FECACA' };
  }
  if (role.includes('tenant:admin')) {
    return { background: '#E8F2FA', color: '#00305A', border: '1px solid #BFDBFE' };
  }
  if (role.includes('tenant:member')) {
    return { background: '#F3F4F6', color: '#374151', border: '1px solid #D1D5DB' };
  }
  if (role.includes('metrics-reader') || role.includes('audit-reader') || role.includes('feedback-reader')) {
    return { background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' };
  }
  return { background: '#F3F4F6', color: '#6B7280', border: '1px solid #D1D5DB' };
}

function getRoleLabel(role: string): string {
  const labels: Record<string, string> = {
    'platform:admin': 'Platform Admin',
    'platform:operator': 'Operator',
    'platform:metrics-reader': 'Metrics Reader',
    'platform:audit-reader': 'Audit Reader',
    'platform:feedback-reader': 'Feedback Reader',
    'tenant:admin': 'Admin',
    'tenant:member': 'Member',
  };
  return labels[role] ?? role.replace(/[:\-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function RoleBadge({ role, size = 'sm' }: RoleBadgeProps) {
  const colorStyle = getRoleStyle(role);
  const fontSize = size === 'sm' ? '11px' : '12px';
  const padding = size === 'sm' ? '2px 7px' : '3px 10px';

  return (
    <span
      style={{
        ...colorStyle,
        fontSize,
        fontWeight: 600,
        padding,
        borderRadius: '20px',
        display: 'inline-block',
        whiteSpace: 'nowrap',
        lineHeight: '18px',
      }}
      title={role}
    >
      {getRoleLabel(role)}
    </span>
  );
}
