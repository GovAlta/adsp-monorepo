import { useState, useEffect, useCallback } from 'react';

interface TenantOption {
  id: string;
  name: string;
  realm: string;
}

interface EventRow {
  id: string;
  tenant: string;
  tenantName: string;
  actor: string;
  service: string;
  action: string;
  level: string;
  timestamp: string;
}

interface AuditApiResponse {
  events: EventRow[];
  total: number;
  tenants: TenantOption[];
}

const LEVEL_STYLES: Record<string, { bg: string; color: string }> = {
  info: { bg: '#DBEAFE', color: '#1D4ED8' },
  warn: { bg: '#FEF3C7', color: '#92400E' },
  error: { bg: '#FEE2E2', color: '#991B1B' },
};

function formatTs(iso: string) {
  return new Date(iso).toLocaleString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function EventLogs() {
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [selectedTenant, setSelectedTenant] = useState('');
  const [events, setEvents] = useState<EventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [top, setTop] = useState(50);

  useEffect(() => {
    fetch('/api/tenants?source=real')
      .then((r) => r.json())
      .then((d) => {
        const list: TenantOption[] = (d.tenants ?? []).map((t: { id: string; name: string; realm: string }) => ({
          id: t.id,
          name: t.name,
          realm: t.realm,
        }));
        setTenants(list);
        if (list.length > 0) setSelectedTenant(list[0].realm);
      })
      .catch(() => {});
  }, []);

  const fetchEvents = useCallback(() => {
    if (!selectedTenant) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ source: 'real', top: String(top), tenant: selectedTenant });
    fetch(`/api/audit?${params}`)
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data: AuditApiResponse) => {
        setEvents(data.events ?? []);
        setTotal(data.total ?? 0);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [selectedTenant, top]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const selectedTenantName = tenants.find((t) => t.realm === selectedTenant)?.name ?? selectedTenant;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Event Logs</h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            {loading
              ? 'Loading…'
              : error
                ? 'Error loading'
                : selectedTenant
                  ? `${events.length} of ${total} events · ${selectedTenantName}`
                  : 'Select a tenant to view its events'}
          </p>
        </div>
        <button
          onClick={fetchEvents}
          disabled={loading || !selectedTenant}
          style={{
            padding: '6px 14px',
            background: '#0070C4',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            fontSize: '12px',
            cursor: loading || !selectedTenant ? 'not-allowed' : 'pointer',
            opacity: loading || !selectedTenant ? 0.5 : 1,
          }}
        >
          {loading ? 'Loading…' : '↺ Refresh'}
        </button>
      </div>

      {/* Tenant selector */}
      <div
        style={{
          background: '#fff',
          border: '1px solid #e5e7eb',
          borderRadius: '12px',
          padding: '20px',
          display: 'flex',
          gap: '20px',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ flex: 1, minWidth: '220px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '8px' }}>
            Tenant
          </label>
          <select
            value={selectedTenant}
            onChange={(e) => setSelectedTenant(e.target.value)}
            style={{
              width: '100%',
              padding: '9px 12px',
              border: '1px solid #d1d5db',
              borderRadius: '8px',
              fontSize: '14px',
              background: '#fff',
              color: '#111827',
              cursor: 'pointer',
              fontWeight: 500,
            }}
          >
            <option value="">— Select a tenant —</option>
            {tenants.map((t) => (
              <option key={t.realm} value={t.realm}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '8px' }}>
            Limit
          </label>
          <div style={{ display: 'flex', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}>
            {[25, 50, 100].map((n, i, arr) => (
              <button
                key={n}
                onClick={() => setTop(n)}
                style={{
                  padding: '8px 14px',
                  background: top === n ? '#0070C4' : '#fff',
                  color: top === n ? '#fff' : '#374151',
                  border: 'none',
                  borderRight: i < arr.length - 1 ? '1px solid #d1d5db' : 'none',
                  fontSize: '13px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {selectedTenant && (
          <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
            <div style={{ fontSize: '11px', color: '#9CA3AF', marginBottom: '4px' }}>Realm ID</div>
            <code
              style={{
                fontSize: '12px',
                background: '#f3f4f6',
                padding: '4px 8px',
                borderRadius: '4px',
                color: '#374151',
              }}
            >
              {selectedTenant}
            </code>
          </div>
        )}
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#991B1B',
            fontSize: '13px',
          }}
        >
          {error}
        </div>
      )}

      {!selectedTenant ? (
        <div
          style={{
            padding: '48px',
            textAlign: 'center',
            color: '#6B7280',
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
          }}
        >
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>📋</div>
          <div style={{ fontWeight: 600, color: '#374151' }}>Select a tenant above to view its event log</div>
          <div style={{ fontSize: '13px', marginTop: '4px' }}>{tenants.length} tenants available</div>
        </div>
      ) : (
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
                {['Timestamp', 'Level', 'Actor', 'Service', 'Action'].map((h) => (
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
              {loading ? (
                <tr>
                  <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                    Loading events for {selectedTenantName}…
                  </td>
                </tr>
              ) : events.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                    No events found for {selectedTenantName}
                  </td>
                </tr>
              ) : (
                events.map((ev, i) => {
                  const lvl = LEVEL_STYLES[ev.level] ?? LEVEL_STYLES['info'];
                  return (
                    <tr key={ev.id} style={{ borderBottom: i < events.length - 1 ? '1px solid #f3f4f6' : 'none' }}>
                      <td
                        style={{
                          padding: '11px 16px',
                          color: '#6B7280',
                          whiteSpace: 'nowrap',
                          fontFamily: 'monospace',
                          fontSize: '12px',
                        }}
                      >
                        {formatTs(ev.timestamp)}
                      </td>
                      <td style={{ padding: '11px 16px' }}>
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: '4px',
                            fontSize: '11px',
                            fontWeight: 700,
                            background: lvl.bg,
                            color: lvl.color,
                          }}
                        >
                          {ev.level.toUpperCase()}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: '11px 16px',
                          color: '#374151',
                          maxWidth: '200px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ev.actor}
                      </td>
                      <td style={{ padding: '11px 16px' }}>
                        <code
                          style={{
                            fontSize: '12px',
                            background: '#f3f4f6',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            color: '#374151',
                          }}
                        >
                          {ev.service}
                        </code>
                      </td>
                      <td style={{ padding: '11px 16px', color: '#111827', fontWeight: 500 }}>{ev.action}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {!loading && events.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · audit-service-adsp-dev · {selectedTenantName}
        </div>
      )}
    </div>
  );
}
