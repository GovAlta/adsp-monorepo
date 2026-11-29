import type { SessionResponse } from '../types';
import { MOCK_TENANTS, MOCK_AUDIT_EVENTS } from '../mockData';
import { StatTile } from '../components/StatTile';
import { TenantCard } from '../components/TenantCard';

interface OverviewProps {
  session: SessionResponse;
}

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const LEVEL_STYLES: Record<string, { bg: string; color: string }> = {
  info: { bg: '#DBEAFE', color: '#1D4ED8' },
  warn: { bg: '#FEF3C7', color: '#92400E' },
  error: { bg: '#FEE2E2', color: '#991B1B' },
};

export function Overview({ session }: OverviewProps) {
  const displayTenants = MOCK_TENANTS.slice(0, 6);
  const activeTenants = MOCK_TENANTS.filter((t) => t.status === 'active').length;
  const totalServices = MOCK_TENANTS.reduce((sum, t) => sum + t.serviceCount, 0);
  const today = new Date().toLocaleDateString('en-CA', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Greeting */}
      <div
        style={{
          background: 'linear-gradient(135deg, #00305A 0%, #0070C4 100%)',
          borderRadius: '12px',
          padding: '24px 28px',
          color: '#fff',
        }}
      >
        <div style={{ fontSize: '22px', fontWeight: 700 }}>
          Welcome back, {session.user?.name?.split(' ')[0] ?? 'User'} 👋
        </div>
        <div style={{ fontSize: '14px', opacity: 0.8, marginTop: '4px' }}>{today}</div>
        <div style={{ marginTop: '12px', fontSize: '13px', opacity: 0.9 }}>
          You have <strong>{session.platformRoles.length > 0 ? 'platform' : 'tenant'}</strong> access across{' '}
          <strong>{MOCK_TENANTS.length} tenants</strong>.
          {session.platformRoles.includes('platform:operator') && (
            <span
              style={{
                marginLeft: '8px',
                background: 'rgba(220,38,38,0.6)',
                padding: '2px 8px',
                borderRadius: '4px',
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.05em',
              }}
            >
              OPERATOR
            </span>
          )}
        </div>
      </div>

      {/* Stat tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
        <StatTile label="Total Tenants" value={MOCK_TENANTS.length} icon="🏢" color="#0070C4" />
        <StatTile label="Active Tenants" value={activeTenants} icon="✅" color="#21A450" trend={5} />
        <StatTile label="Service Instances" value={totalServices} icon="⚙️" color="#7C3AED" />
        <StatTile label="Open Subscriptions" value={5} icon="🔔" color="#D97706" />
      </div>

      {/* Tenant cards */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: '#111827' }}>My Tenants</h2>
          <a
            href="#tenants"
            onClick={(e) => {
              e.preventDefault();
              window.location.hash = 'tenants';
            }}
            style={{ fontSize: '13px', color: '#0070C4' }}
          >
            View all →
          </a>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '16px' }}>
          {displayTenants.map((tenant) => (
            <TenantCard key={tenant.id} tenant={tenant} />
          ))}
        </div>
      </div>

      {/* Recent activity + Platform status */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: '16px' }}>
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Recent Activity</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
            {MOCK_AUDIT_EVENTS.map((event, i) => {
              const lvl = LEVEL_STYLES[event.level] ?? LEVEL_STYLES['info'];
              return (
                <div
                  key={event.id}
                  style={{
                    display: 'flex',
                    gap: '12px',
                    alignItems: 'center',
                    padding: '10px 0',
                    borderBottom: i < MOCK_AUDIT_EVENTS.length - 1 ? '1px solid #f3f4f6' : 'none',
                  }}
                >
                  <span
                    style={{
                      padding: '2px 6px',
                      borderRadius: '4px',
                      fontSize: '10px',
                      fontWeight: 700,
                      background: lvl.bg,
                      color: lvl.color,
                      flexShrink: 0,
                    }}
                  >
                    {event.level.toUpperCase()}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '13px',
                        color: '#374151',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <strong>{event.tenantName}</strong> · {event.action}
                    </div>
                    <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '2px' }}>
                      {event.actor} · {event.service}
                    </div>
                  </div>
                  <span style={{ fontSize: '11px', color: '#9CA3AF', flexShrink: 0 }}>
                    {formatRelativeTime(event.timestamp)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              padding: '20px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Platform Status</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <div style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#21A450' }} />
              <span style={{ fontSize: '14px', fontWeight: 600, color: '#065F46' }}>All Systems Operational</span>
            </div>
            <div style={{ fontSize: '12px', color: '#6B7280' }}>Uptime: 99.9% (30d)</div>
            {['Event Service', 'Form Service', 'File Service', 'Notification Service'].map((s) => (
              <div
                key={s}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '8px',
                  fontSize: '12px',
                }}
              >
                <span style={{ color: '#374151' }}>{s}</span>
                <span style={{ color: '#21A450', fontWeight: 600 }}>✓</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
