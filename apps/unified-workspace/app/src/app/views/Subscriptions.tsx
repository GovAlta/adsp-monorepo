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
  const [tenantFilter, setTenantFilter] = useState('');
  const [search, setSearch] = useState('');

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

  const tenantOptions = Array.from(new Map(subs.map((s) => [s.tenantId, s.tenant])).entries()).sort((a, b) =>
    a[1].localeCompare(b[1]),
  );

  const filtered = subs.filter((s) => {
    if (tenantFilter && s.tenantId !== tenantFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        s.tenant.toLowerCase().includes(q) ||
        (s.typeName ?? '').toLowerCase().includes(q) ||
        s.type.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const active = filtered.filter((s) => s.active).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
          Subscriptions
        </h2>
        <p style={{ margin: '4px 0 0', color: 'var(--text-secondary, #6B7280)', fontSize: '14px' }}>
          {loading
            ? 'Loading…'
            : error
              ? 'Error loading'
              : `${active} active · ${filtered.length} of ${subs.length} notification types${tenantFilter ? ' · filtered' : ''}`}
        </p>
      </div>

      {/* Filters */}
      <div
        style={{
          background: 'var(--bg-card, #fff)',
          border: '1px solid var(--border, #e5e7eb)',
          borderRadius: 'var(--radius, 4px)',
          padding: '16px 20px',
          display: 'flex',
          gap: '16px',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 220px', minWidth: '180px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary, #111827)',
              marginBottom: '6px',
            }}
          >
            Tenant
          </label>
          <select
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 10px',
              border: '1px solid var(--border, #cdcdcd)',
              borderRadius: 'var(--radius, 4px)',
              fontSize: '13px',
              background: 'var(--bg-card, #fff)',
              color: 'var(--text-primary, #333)',
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            <option value="">All Tenants ({subs.length})</option>
            {tenantOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name} ({subs.filter((s) => s.tenantId === id).length})
              </option>
            ))}
          </select>
        </div>
        <div style={{ flex: '2 1 240px', minWidth: '200px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary, #111827)',
              marginBottom: '6px',
            }}
          >
            Search
          </label>
          <input
            type="text"
            placeholder="Search tenant, type name…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 10px',
              border: '1px solid var(--border, #cdcdcd)',
              borderRadius: 'var(--radius, 4px)',
              fontSize: '13px',
              background: 'var(--bg-card, #fff)',
              color: 'var(--text-primary, #333)',
              fontFamily: 'inherit',
              boxSizing: 'border-box' as const,
            }}
          />
        </div>
        {(tenantFilter || search) && (
          <button
            onClick={() => {
              setTenantFilter('');
              setSearch('');
            }}
            style={{
              padding: '8px 14px',
              border: '1px solid var(--border, #cdcdcd)',
              borderRadius: 'var(--radius, 4px)',
              background: 'transparent',
              color: 'var(--text-secondary, #6f6f6f)',
              fontSize: '13px',
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Clear filters
          </button>
        )}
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
          { label: 'Total Types', value: filtered.length, color: 'var(--alberta-blue, #006dcc)' },
          { label: 'Active', value: active, color: 'var(--success, #2e8540)' },
          { label: 'Inactive', value: filtered.length - active, color: 'var(--warning, #f5a623)' },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: 'var(--bg-card, #fff)',
              borderRadius: 'var(--radius, 4px)',
              padding: '16px 20px',
              border: '1px solid var(--border, #e5e7eb)',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <div style={{ fontSize: '24px', fontWeight: 700, color: s.color }}>{loading ? '…' : s.value}</div>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary, #6B7280)', marginTop: '4px' }}>{s.label}</div>
          </div>
        ))}
      </div>

      <div
        style={{
          background: 'var(--bg-card, #fff)',
          borderRadius: 'var(--radius, 4px)',
          border: '1px solid var(--border, #e5e7eb)',
          overflow: 'auto',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
          <thead>
            <tr style={{ background: 'var(--bg-page, #f9fafb)', borderBottom: '1px solid var(--border, #e5e7eb)' }}>
              {['Tenant', 'Type Name', 'Type ID', 'Channel', 'Status'].map((h) => (
                <th
                  key={h}
                  style={{
                    padding: '12px 16px',
                    textAlign: 'left',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--text-secondary, #6B7280)',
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
                <td
                  colSpan={5}
                  style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary, #6B7280)' }}
                >
                  Loading live subscription data…
                </td>
              </tr>
            ) : (
              filtered.map((sub, i) => {
                const ch = CHANNEL_STYLES[sub.channel] ?? CHANNEL_STYLES['email'];
                return (
                  <tr
                    key={sub.id}
                    style={{ borderBottom: i < filtered.length - 1 ? '1px solid var(--bg-page, #f3f4f6)' : 'none' }}
                  >
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ fontWeight: 500, color: 'var(--text-primary, #111827)' }}>{sub.tenant}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary, #9CA3AF)' }}>{sub.tenantId}</div>
                    </td>
                    <td style={{ padding: '14px 16px', color: 'var(--text-primary, #374151)' }}>
                      {sub.typeName || sub.type}
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <code
                        style={{
                          fontSize: '12px',
                          background: 'var(--bg-page, #f3f4f6)',
                          padding: '2px 6px',
                          borderRadius: 'var(--radius, 4px)',
                          color: 'var(--text-primary, #374151)',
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
            {!loading && filtered.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary, #6B7280)' }}
                >
                  {subs.length > 0 ? 'No results match the current filters' : 'No notification types found'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!loading && filtered.length > 0 && (
        <div
          style={{
            fontSize: '11px',
            color: 'var(--text-secondary, #9CA3AF)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: 'var(--success, #10B981)',
              display: 'inline-block',
            }}
          />
          Live · notification-service.adsp-dev.gov.ab.ca
        </div>
      )}
    </div>
  );
}
