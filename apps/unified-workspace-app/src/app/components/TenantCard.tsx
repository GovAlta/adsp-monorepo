import type { TenantDetail } from '../types';
import { RoleBadge } from './RoleBadge';
import { ServiceChip } from './ServiceChip';

interface TenantCardProps {
  tenant: TenantDetail;
  compact?: boolean;
}

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function TenantCard({ tenant, compact = false }: TenantCardProps) {
  const visibleServices = tenant.services.slice(0, 4);
  const extraCount = tenant.services.length - visibleServices.length;

  return (
    <div
      style={{
        background: '#fff',
        borderRadius: '8px',
        border: '1px solid #e5e7eb',
        padding: compact ? '16px' : '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        transition: 'box-shadow 0.15s',
      }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLDivElement).style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)')}
      onMouseLeave={(e) => ((e.currentTarget as HTMLDivElement).style.boxShadow = '0 1px 3px rgba(0,0,0,0.06)')}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: '15px', color: '#111827' }}>{tenant.name}</div>
          <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>
            Realm:{' '}
            <code style={{ fontSize: '11px', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>
              {tenant.realm}
            </code>
          </div>
        </div>
        <span
          style={{
            padding: '3px 8px',
            borderRadius: '12px',
            fontSize: '11px',
            fontWeight: 600,
            background: tenant.status === 'active' ? '#D1FAE5' : '#F3F4F6',
            color: tenant.status === 'active' ? '#065F46' : '#6B7280',
          }}
        >
          {tenant.status}
        </span>
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {tenant.roles.map((r) => (
          <RoleBadge key={r} role={r} />
        ))}
      </div>

      {!compact && (
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
          {visibleServices.map((s) => (
            <ServiceChip key={s.serviceId} serviceName={s.name} url={s.url} />
          ))}
          {extraCount > 0 && <span style={{ fontSize: '11px', color: '#6B7280' }}>+{extraCount} more</span>}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
        {tenant.lastActivityAt && (
          <span style={{ fontSize: '12px', color: '#9CA3AF' }}>Active {formatRelativeTime(tenant.lastActivityAt)}</span>
        )}
        <a
          href={tenant.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '6px 14px',
            background: '#0070C4',
            color: '#fff',
            borderRadius: '6px',
            fontSize: '13px',
            fontWeight: 500,
            textDecoration: 'none',
            marginLeft: 'auto',
          }}
        >
          Open Tenant →
        </a>
      </div>
    </div>
  );
}
