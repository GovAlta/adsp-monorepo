import { useState } from 'react';
import type { SessionResponse } from '../types';
import { MOCK_PLATFORM_SERVICES, MOCK_TENANTS } from '../mockData';

interface ReportsProps {
  session: SessionResponse;
}

type TimeRange = '7d' | '30d' | '90d' | '12m';

function Sparkline({ data, color = '#0070C4' }: { data: number[]; color?: string }) {
  const max = Math.max(...data, 1);
  const w = 80;
  const h = 32;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const SPARKLINE_DATA: Record<string, number[]> = {
  'Form Service': [420, 480, 460, 510, 530, 490, 560],
  'File Service': [180, 200, 220, 210, 230, 250, 240],
  'Notification Service': [310, 290, 320, 340, 300, 350, 370],
  'PDF Service': [150, 160, 155, 175, 180, 165, 190],
  'Event Service': [800, 850, 820, 880, 900, 870, 920],
  'Status Service': [80, 90, 85, 95, 88, 92, 100],
  'Calendar Service': [40, 45, 42, 48, 50, 46, 52],
  'Configuration Service': [600, 620, 610, 640, 650, 630, 660],
  'Directory Service': [700, 720, 710, 730, 740, 720, 750],
};

export function Reports({ session }: ReportsProps) {
  const [activeTab, setActiveTab] = useState<'tenant' | 'platform'>('tenant');
  const [selectedTenant, setSelectedTenant] = useState(MOCK_TENANTS[0]?.id ?? '');
  const [timeRange, setTimeRange] = useState<TimeRange>('30d');
  const isOperator =
    session.platformRoles.includes('platform:operator') || session.platformRoles.includes('platform:metrics-reader');

  const tenant = MOCK_TENANTS.find((t) => t.id === selectedTenant);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Reports</h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            Service usage analytics and platform metrics
          </p>
        </div>
        <div
          style={{ display: 'flex', gap: '0', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}
        >
          {(['7d', '30d', '90d', '12m'] as TimeRange[]).map((r, i, arr) => (
            <button
              key={r}
              onClick={() => setTimeRange(r)}
              style={{
                padding: '6px 12px',
                background: timeRange === r ? '#0070C4' : '#fff',
                color: timeRange === r ? '#fff' : '#374151',
                border: 'none',
                borderRight: i < arr.length - 1 ? '1px solid #d1d5db' : 'none',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0', borderBottom: '2px solid #e5e7eb' }}>
        <button
          onClick={() => setActiveTab('tenant')}
          style={{
            padding: '10px 20px',
            background: 'none',
            border: 'none',
            borderBottom: activeTab === 'tenant' ? '2px solid #0070C4' : '2px solid transparent',
            marginBottom: '-2px',
            color: activeTab === 'tenant' ? '#0070C4' : '#6B7280',
            fontWeight: 600,
            fontSize: '14px',
            cursor: 'pointer',
          }}
        >
          Tenant Analytics
        </button>
        {isOperator && (
          <button
            onClick={() => setActiveTab('platform')}
            style={{
              padding: '10px 20px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === 'platform' ? '2px solid #0070C4' : '2px solid transparent',
              marginBottom: '-2px',
              color: activeTab === 'platform' ? '#0070C4' : '#6B7280',
              fontWeight: 600,
              fontSize: '14px',
              cursor: 'pointer',
            }}
          >
            Platform Analytics
          </button>
        )}
      </div>

      {activeTab === 'tenant' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label
              style={{ fontSize: '13px', fontWeight: 500, color: '#374151', marginBottom: '6px', display: 'block' }}
            >
              Select Tenant
            </label>
            <select
              value={selectedTenant}
              onChange={(e) => setSelectedTenant(e.target.value)}
              style={{
                padding: '8px 12px',
                border: '1px solid #d1d5db',
                borderRadius: '8px',
                fontSize: '14px',
                outline: 'none',
                background: '#fff',
              }}
            >
              {MOCK_TENANTS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {tenant && (
            <div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                {[
                  { label: 'Services Used', value: tenant.serviceCount },
                  { label: 'Active Users (30d)', value: Math.floor(Math.random() * 100 + 20) },
                  { label: 'Form Submissions', value: Math.floor(Math.random() * 500 + 100) },
                  { label: 'Files Uploaded', value: Math.floor(Math.random() * 200 + 50) },
                ].map((m) => (
                  <div
                    key={m.label}
                    style={{ background: '#fff', padding: '16px', borderRadius: '8px', border: '1px solid #e5e7eb' }}
                  >
                    <div style={{ fontSize: '24px', fontWeight: 700, color: '#0070C4' }}>{m.value}</div>
                    <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{m.label}</div>
                  </div>
                ))}
              </div>
              <div style={{ background: '#fff', borderRadius: '8px', border: '1px solid #e5e7eb', padding: '20px' }}>
                <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600, color: '#374151' }}>
                  Services Used by {tenant.name}
                </h3>
                {tenant.services.map((s) => (
                  <div
                    key={s.serviceId}
                    style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}
                  >
                    <span style={{ width: '140px', fontSize: '13px', color: '#374151', flexShrink: 0 }}>{s.name}</span>
                    <div
                      style={{ flex: 1, height: '8px', background: '#f3f4f6', borderRadius: '4px', overflow: 'hidden' }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.floor(Math.random() * 60 + 30)}%`,
                          background: '#0070C4',
                          borderRadius: '4px',
                        }}
                      />
                    </div>
                    <span style={{ fontSize: '12px', color: '#6B7280', width: '50px', textAlign: 'right' }}>
                      {Math.floor(Math.random() * 500 + 100)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'platform' && isOperator && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
            {[
              { label: 'Active Tenants', value: 28, sub: `of ${MOCK_TENANTS.length} total` },
              { label: 'Total Requests (30d)', value: '1.28M', sub: '+12% vs prior' },
              { label: 'Success Rate', value: '99.1%', sub: '0.9% error rate' },
              { label: 'Avg Latency', value: '142ms', sub: 'p50 across services' },
            ].map((m) => (
              <div
                key={m.label}
                style={{
                  background: '#fff',
                  padding: '16px 20px',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                }}
              >
                <div style={{ fontSize: '22px', fontWeight: 700, color: '#111827' }}>{m.value}</div>
                <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>{m.label}</div>
                <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '2px' }}>{m.sub}</div>
              </div>
            ))}
          </div>

          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              overflow: 'auto',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                  {[
                    'Service',
                    'Active Tenants',
                    'Adoption %',
                    'Requests (30d)',
                    'Success Rate',
                    `${timeRange} Trend`,
                  ].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: '12px 16px',
                        textAlign: 'left',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: '#6B7280',
                        letterSpacing: '0.04em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MOCK_PLATFORM_SERVICES.map((svc, i) => {
                  const sparkData = SPARKLINE_DATA[svc.name] ?? [50, 60, 55, 65, 70, 65, 72];
                  const successRate = 95 + Math.random() * 5;
                  const requests = Math.floor(
                    sparkData.reduce((a, b) => a + b, 0) *
                      (timeRange === '7d' ? 1 : timeRange === '30d' ? 4 : timeRange === '90d' ? 12 : 52),
                  );
                  return (
                    <tr
                      key={svc.id}
                      style={{ borderBottom: i < MOCK_PLATFORM_SERVICES.length - 1 ? '1px solid #f3f4f6' : 'none' }}
                    >
                      <td style={{ padding: '12px 16px', fontWeight: 500, color: '#111827' }}>{svc.name}</td>
                      <td style={{ padding: '12px 16px', color: '#374151' }}>{svc.adoptedByTenants}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div
                            style={{
                              width: '60px',
                              height: '6px',
                              background: '#f3f4f6',
                              borderRadius: '3px',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                height: '100%',
                                width: `${svc.adoptionPercent}%`,
                                background: '#0070C4',
                                borderRadius: '3px',
                              }}
                            />
                          </div>
                          <span style={{ color: '#374151' }}>{svc.adoptionPercent}%</span>
                        </div>
                      </td>
                      <td style={{ padding: '12px 16px', color: '#374151' }}>{requests.toLocaleString()}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <span
                          style={{
                            color: successRate > 99 ? '#21A450' : successRate > 97 ? '#D97706' : '#E0291D',
                            fontWeight: 600,
                          }}
                        >
                          {successRate.toFixed(1)}%
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <Sparkline data={sparkData} color="#0070C4" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
