import { MOCK_PLATFORM_SERVICES, MOCK_TENANTS } from '../mockData';

function MiniSparkline({ data, color = '#0070C4' }: { data: number[]; color?: string }) {
  const max = Math.max(...data, 1);
  const w = 100;
  const h = 36;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <defs>
        <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.2" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="url(#sg)" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const API_VOLUME = [12400, 13200, 12800, 14100, 13900, 14800, 15200, 14600, 15800, 16200, 15900, 17100, 16800, 17500];
const TOP_TENANTS = [
  { name: 'Health Link Alberta', events: 4820, services: 6 },
  { name: 'Land Titles', events: 4150, services: 7 },
  { name: 'Municipal Connect', events: 3200, services: 4 },
  { name: 'Revenue Services', events: 2100, services: 3 },
  { name: 'Seniors and Care Facilities', events: 980, services: 2 },
];

export function PlatformAdmin() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Platform Administration</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          Operator view — cross-tenant platform metrics and health
        </p>
      </div>

      {/* Key metrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
        {[
          { label: 'Total Tenants', value: 31, sub: '28 active (30d)', color: '#0070C4', icon: '🏢' },
          { label: 'Platform Services', value: 9, sub: 'All operational', color: '#21A450', icon: '⚙️' },
          { label: 'Avg Services / Tenant', value: '6.7', sub: 'Up from 6.1 (90d)', color: '#7C3AED', icon: '📊' },
          { label: 'Platform Uptime', value: '99.9%', sub: 'Last 30 days', color: '#D97706', icon: '✅' },
        ].map((m) => (
          <div
            key={m.label}
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '20px',
              border: '1px solid #e5e7eb',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <div
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}
            >
              <span style={{ fontSize: '13px', color: '#6B7280', fontWeight: 500 }}>{m.label}</span>
              <span
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  background: `${m.color}18`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                }}
              >
                {m.icon}
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#111827', lineHeight: 1 }}>{m.value}</div>
            <div style={{ fontSize: '12px', color: '#9CA3AF', marginTop: '4px' }}>{m.sub}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        {/* Service adoption bars */}
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Service Adoption</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {MOCK_PLATFORM_SERVICES.map((svc) => {
              const errorRate = Math.random() * 2;
              const barColor =
                svc.adoptionPercent >= 80 ? '#21A450' : svc.adoptionPercent >= 50 ? '#0070C4' : '#F4A82E';
              return (
                <div key={svc.id}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '12px',
                      color: '#374151',
                      marginBottom: '3px',
                    }}
                  >
                    <span style={{ fontWeight: 500 }}>{svc.name}</span>
                    <span style={{ display: 'flex', gap: '8px' }}>
                      <span style={{ color: barColor, fontWeight: 600 }}>{svc.adoptionPercent}%</span>
                      {errorRate > 1 && (
                        <span style={{ color: '#E0291D', fontSize: '11px' }}>{errorRate.toFixed(1)}% err</span>
                      )}
                    </span>
                  </div>
                  <div style={{ height: '6px', background: '#f3f4f6', borderRadius: '3px', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${svc.adoptionPercent}%`,
                        background: barColor,
                        borderRadius: '3px',
                        transition: 'width 0.5s ease',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top tenants by activity */}
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
            Top Tenants by Activity (30d)
          </h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                <th
                  style={{ padding: '6px 0', textAlign: 'left', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  TENANT
                </th>
                <th
                  style={{ padding: '6px 0', textAlign: 'right', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  EVENTS
                </th>
                <th
                  style={{ padding: '6px 0', textAlign: 'right', fontSize: '11px', fontWeight: 600, color: '#9CA3AF' }}
                >
                  SERVICES
                </th>
              </tr>
            </thead>
            <tbody>
              {TOP_TENANTS.map((t, i) => (
                <tr key={t.name} style={{ borderBottom: i < TOP_TENANTS.length - 1 ? '1px solid #f9fafb' : 'none' }}>
                  <td style={{ padding: '10px 0', color: '#374151', fontWeight: 500 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          width: '20px',
                          height: '20px',
                          borderRadius: '50%',
                          background: '#E8F2FA',
                          color: '#0070C4',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '10px',
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {i + 1}
                      </span>
                      {t.name}
                    </div>
                  </td>
                  <td style={{ padding: '10px 0', textAlign: 'right', color: '#111827', fontWeight: 600 }}>
                    {t.events.toLocaleString()}
                  </td>
                  <td style={{ padding: '10px 0', textAlign: 'right', color: '#6B7280' }}>{t.services}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* API request volume sparkline */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>API Request Volume (14d)</h3>
          <span style={{ fontSize: '13px', color: '#21A450', fontWeight: 600 }}>↑ 12% vs prior period</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: '1px', height: '80px' }}>
          {API_VOLUME.map((v, i) => {
            const max = Math.max(...API_VOLUME);
            const h = Math.round((v / max) * 80);
            return (
              <div
                key={i}
                style={{
                  flex: 1,
                  background: '#0070C4',
                  height: `${h}px`,
                  borderRadius: '2px 2px 0 0',
                  opacity: 0.7 + (i / API_VOLUME.length) * 0.3,
                }}
                title={`${v.toLocaleString()} requests`}
              />
            );
          })}
        </div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '11px',
            color: '#9CA3AF',
            marginTop: '4px',
          }}
        >
          <span>14 days ago</span>
          <span>Today</span>
        </div>
      </div>

      {/* Quick actions */}
      <div
        style={{
          background: '#fff',
          borderRadius: '8px',
          border: '1px solid #e5e7eb',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <h3 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
          Operator Quick Actions
        </h3>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {[
            'View all tenants',
            'Create tenant',
            'Configure service',
            'View platform logs',
            'Export metrics report',
            'Manage platform roles',
          ].map((action) => (
            <button
              key={action}
              style={{
                padding: '8px 16px',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                background: '#fff',
                color: '#374151',
                fontSize: '13px',
                cursor: 'pointer',
                fontWeight: 500,
              }}
            >
              {action}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
