import { useState, useEffect } from 'react';

interface RealSubscription {
  id: string;
  tenant: string;
  tenantId: string;
  type: string;
  typeName: string;
  channel: string;
  address: string;
  active: boolean;
}

const CHANNEL_STYLES: Record<string, { bg: string; color: string; icon: string }> = {
  email: { bg: '#DBEAFE', color: '#1D4ED8', icon: '✉️' },
  push: { bg: '#D1FAE5', color: '#065F46', icon: '📱' },
  slack: { bg: '#FEF3C7', color: '#92400E', icon: '💬' },
};

export function Subscriptions() {
  const [subs, setSubs] = useState<RealSubscription[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch('/api/subscriptions?source=real')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data) => setSubs(data.subscriptions ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const active = subs.filter((s) => s.active).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Subscriptions</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          {loading
            ? 'Loading…'
            : error
              ? 'Error loading'
              : `${active} active · ${subs.length} notification types across tenants`}
        </p>
      </div>

      {error && (
        <div
          style={{
            padding: '16px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#991B1B',
            fontSize: '14px',
          }}
        >
          Failed to load subscriptions: {error}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
        {[
          { label: 'Total Types', value: subs.length, color: '#0070C4' },
          { label: 'Active', value: active, color: '#21A450' },
          { label: 'Inactive', value: subs.length - active, color: '#F4A82E' },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: '#fff',
              borderRadius: '8px',
              padding: '16px 20px',
              border: '1px solid #e5e7eb',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <div style={{ fontSize: '24px', fontWeight: 700, color: s.color }}>{loading ? '…' : s.value}</div>
            <div style={{ fontSize: '13px', color: '#6B7280', marginTop: '4px' }}>{s.label}</div>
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
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
          <thead>
            <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
              {['Tenant', 'Type Name', 'Type ID', 'Channel', 'Status'].map((h) => (
                <th
                  key={h}
                  style={{
                    padding: '12px 16px',
                    textAlign: 'left',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: '#6B7280',
                    letterSpacing: '0.04em',
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  Loading live subscription data…
                </td>
              </tr>
            ) : (
              subs.map((sub, i) => {
                const ch = CHANNEL_STYLES[sub.channel] ?? CHANNEL_STYLES['email'];
                return (
                  <tr key={sub.id} style={{ borderBottom: i < subs.length - 1 ? '1px solid #f3f4f6' : 'none' }}>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ fontWeight: 500, color: '#111827' }}>{sub.tenant}</div>
                      <div style={{ fontSize: '11px', color: '#9CA3AF' }}>{sub.tenantId}</div>
                    </td>
                    <td style={{ padding: '14px 16px', color: '#374151' }}>{sub.typeName || sub.type}</td>
                    <td style={{ padding: '14px 16px' }}>
                      <code
                        style={{
                          fontSize: '12px',
                          background: '#f3f4f6',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          color: '#374151',
                        }}
                      >
                        {sub.type}
                      </code>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 10px',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: 600,
                          background: ch.bg,
                          color: ch.color,
                        }}
                      >
                        {ch.icon} {sub.channel}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span
                        style={{
                          padding: '3px 8px',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: 600,
                          background: sub.active ? '#D1FAE5' : '#FEF3C7',
                          color: sub.active ? '#065F46' : '#92400E',
                        }}
                      >
                        {sub.active ? 'active' : 'inactive'}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
            {!loading && subs.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  No notification types found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!loading && subs.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · notification-service.adsp-dev.gov.ab.ca
        </div>
      )}
    </div>
  );
}
