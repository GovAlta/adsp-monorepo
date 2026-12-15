import { useState, useEffect, useCallback } from 'react';
import { GoabButton, GoabTable } from '@abgov/react-components';
import { isForbidden, responseFailure } from '../apiError';
import { MissingRoleState } from '../components/MissingRoleState';

interface TenantOption {
  id: string;
  name: string;
  realm: string;
}

interface EventRow {
  id: string;
  timestamp: string;
  namespace: string;
  name: string;
  correlationId: string | null;
  trace: string | null;
  definitionId: string | null;
  payload: Record<string, unknown> | null;
}

interface EventsApiResponse {
  events: EventRow[];
  page: { after?: string | null; next?: string | null; size?: number };
  total: number;
}

function formatTs(iso: string) {
  return new Date(iso).toLocaleString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function truncate(s: string | null | undefined, len = 32): string {
  if (!s) return '';
  return s.length > len ? s.slice(0, len) + '…' : s;
}

export function EventLogs() {
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [selectedTenant, setSelectedTenant] = useState('');
  const [events, setEvents] = useState<EventRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [top, setTop] = useState(50);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/tenants?source=real')
      .then(async (r) => {
        if (!r.ok) throw await responseFailure(r);
        return r.json();
      })
      .then((d) => {
        const list: TenantOption[] = (d.tenants ?? []).map((t: { id: string; name: string; realm: string }) => ({
          id: t.id,
          name: t.name,
          realm: t.realm,
        }));
        setTenants(list);
        if (list.length > 0) setSelectedTenant(list[0].realm);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const fetchEvents = useCallback(
    (cursor?: string) => {
      if (!selectedTenant) return;
      const isMore = !!cursor;
      if (isMore) setLoadingMore(true);
      else {
        setLoading(true);
        setEvents([]);
        setNextCursor(null);
      }
      setError(null);
      setForbidden(false);

      const params = new URLSearchParams({ tenant: selectedTenant, top: String(top) });
      if (fromDate) params.set('from', new Date(fromDate).toISOString());
      if (toDate) params.set('to', new Date(toDate).toISOString());
      if (cursor) params.set('after', cursor);

      fetch(`/api/events?${params}`)
        .then(async (r) => {
          if (!r.ok) throw await responseFailure(r);
          return r.json();
        })
        .then((data: EventsApiResponse) => {
          const rows = data.events ?? [];
          setEvents((prev) => (isMore ? [...prev, ...rows] : rows));
          setNextCursor(data.page?.next ?? null);
        })
        .catch((e: Error) => {
          setForbidden(isForbidden(e));
          setError(e.message);
        })
        .finally(() => {
          setLoading(false);
          setLoadingMore(false);
        });
    },
    [selectedTenant, top, fromDate, toDate],
  );

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const selectedTenantName = tenants.find((t) => t.realm === selectedTenant)?.name ?? selectedTenant;

  if (forbidden) {
    return <MissingRoleState page="Event Logs" roleName="value-reader" />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)' }}>Event Logs</h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
            {loading
              ? 'Loading…'
              : error
                ? 'Error loading'
                : selectedTenant
                  ? `${events.length} events · ${selectedTenantName}`
                  : 'Select a tenant to view its events'}
          </p>
        </div>
        <button
          onClick={() => fetchEvents()}
          disabled={loading || !selectedTenant}
          style={{
            padding: '6px 14px',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            fontSize: '13px',
            cursor: loading || !selectedTenant ? 'default' : 'pointer',
            fontFamily: 'inherit',
          }}
        >
          {loading ? 'Loading…' : '↺ Refresh'}
        </button>
      </div>

      {/* Filters */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius)',
          padding: '20px',
          display: 'flex',
          gap: '20px',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: 1, minWidth: '220px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              marginBottom: '8px',
            }}
          >
            Tenant
          </label>
          <select
            value={selectedTenant}
            onChange={(e) => setSelectedTenant(e.target.value)}
            style={{
              width: '100%',
              padding: '9px 12px',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius)',
              fontSize: '14px',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontFamily: 'inherit',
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
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              marginBottom: '8px',
            }}
          >
            From
          </label>
          <input
            type="datetime-local"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            style={{
              padding: '8px 10px',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius)',
              fontSize: '13px',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              fontFamily: 'inherit',
            }}
          />
        </div>

        <div>
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              marginBottom: '8px',
            }}
          >
            To
          </label>
          <input
            type="datetime-local"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            style={{
              padding: '8px 10px',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius)',
              fontSize: '13px',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              fontFamily: 'inherit',
            }}
          />
        </div>

        <div>
          <label
            style={{
              display: 'block',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              marginBottom: '8px',
            }}
          >
            Limit
          </label>
          <div style={{ display: 'flex', gap: '4px' }}>
            {[50, 100, 200, 500, 1000].map((n) => (
              <GoabButton key={n} type={top === n ? 'primary' : 'secondary'} size="compact" onClick={() => setTop(n)}>
                {n}
              </GoabButton>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            background: '#FEF2F2',
            border: `1px solid var(--error)`,
            borderRadius: 'var(--radius)',
            color: 'var(--error)',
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
            color: 'var(--text-secondary)',
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '32px', marginBottom: '12px' }}>📋</div>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            Select a tenant above to view its event log
          </div>
          <div style={{ fontSize: '13px', marginTop: '4px' }}>{tenants.length} tenants available</div>
        </div>
      ) : (
        <GoabTable width="100%">
          <thead>
            <tr>
              <th style={{ whiteSpace: 'nowrap' }}>Timestamp</th>
              <th>Namespace</th>
              <th>Event Name</th>
              <th>Correlation ID</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  Loading events for {selectedTenantName}…
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No events found for {selectedTenantName}
                </td>
              </tr>
            ) : (
              events.map((ev) => (
                <>
                  <tr
                    key={ev.id}
                    style={{ cursor: ev.payload ? 'pointer' : undefined }}
                    onClick={() => ev.payload && setExpandedId(expandedId === ev.id ? null : ev.id)}
                  >
                    <td style={{ fontFamily: 'monospace', fontSize: '12px', whiteSpace: 'nowrap' }}>
                      {formatTs(ev.timestamp)}
                    </td>
                    <td>
                      <code
                        style={{
                          fontSize: '12px',
                          background: 'var(--bg-page)',
                          padding: '2px 6px',
                          borderRadius: 'var(--radius)',
                        }}
                      >
                        {ev.namespace}
                      </code>
                    </td>
                    <td style={{ fontWeight: 500 }}>{ev.name}</td>
                    <td style={{ fontFamily: 'monospace', fontSize: '11px', color: 'var(--text-secondary)' }}>
                      {truncate(ev.correlationId)}
                    </td>
                    <td style={{ textAlign: 'right', paddingRight: '8px' }}>
                      {ev.payload && (
                        <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                          {expandedId === ev.id ? '▲' : '▼'}
                        </span>
                      )}
                    </td>
                  </tr>
                  {expandedId === ev.id && ev.payload && (
                    <tr key={`${ev.id}-payload`}>
                      <td colSpan={5} style={{ padding: '0 16px 12px', background: 'var(--bg-page)' }}>
                        <pre
                          style={{
                            margin: 0,
                            fontSize: '11px',
                            fontFamily: 'monospace',
                            overflowX: 'auto',
                            color: 'var(--text-primary)',
                            padding: '10px',
                            borderRadius: 'var(--radius)',
                            border: '1px solid var(--border)',
                            background: 'var(--bg-card)',
                          }}
                        >
                          {JSON.stringify(ev.payload, null, 2)}
                        </pre>
                      </td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </GoabTable>
      )}

      {!loading && events.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div
            style={{
              fontSize: '11px',
              color: 'var(--text-secondary)',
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
                background: 'var(--success)',
                display: 'inline-block',
              }}
            />
            Live · value-service · {selectedTenantName}
          </div>
          {nextCursor && (
            <GoabButton type="secondary" size="compact" onClick={() => fetchEvents(nextCursor)} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load More'}
            </GoabButton>
          )}
        </div>
      )}
    </div>
  );
}
