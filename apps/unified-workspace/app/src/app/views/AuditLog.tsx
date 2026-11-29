import { useState, useEffect, useCallback } from 'react';
import type { SessionResponse } from '../types';
import { MOCK_AUDIT_EVENTS } from '../mockData';
import type { DataSource } from '../DataSourceContext';

interface AuditLogProps {
  session: SessionResponse;
  source?: DataSource;
}

type LevelFilter = 'all' | 'info' | 'warn' | 'error';

interface AuditEventRow {
  id: string;
  tenant: string;
  tenantName: string;
  actor: string;
  service: string;
  action: string;
  level: string;
  timestamp: string;
}

interface TenantOption {
  id: string;
  realm: string;
  name: string;
}

interface AuditApiResponse {
  events: AuditEventRow[];
  total: number;
  tenants: TenantOption[];
  source?: string;
}

const LEVEL_STYLES: Record<string, { bg: string; color: string }> = {
  info: { bg: '#DBEAFE', color: '#1D4ED8' },
  warn: { bg: '#FEF3C7', color: '#92400E' },
  error: { bg: '#FEE2E2', color: '#991B1B' },
};

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AuditLog({ session: _session, source = 'fake' }: AuditLogProps) {
  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [tenantFilter, setTenantFilter] = useState('all');
  const [namespaceFilter, setNamespaceFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [tenantOptions, setTenantOptions] = useState<TenantOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState(0);

  const fetchAuditData = useCallback(() => {
    if (source !== 'real') return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ source: 'real', top: '100' });
    if (search) params.set('search', search);
    if (levelFilter !== 'all') params.set('level', levelFilter);
    if (tenantFilter !== 'all') params.set('tenant', tenantFilter);
    if (namespaceFilter) params.set('namespace', namespaceFilter);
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
        setTotalCount(data.total ?? 0);
        if (data.tenants?.length > 0) setTenantOptions(data.tenants);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [source, search, levelFilter, tenantFilter, namespaceFilter]);

  useEffect(() => {
    if (source === 'real') {
      fetchAuditData();
    } else {
      setEvents([]);
      setTenantOptions([]);
      setError(null);
    }
  }, [source, fetchAuditData]);

  const displayEvents: AuditEventRow[] = source === 'real' ? events : (MOCK_AUDIT_EVENTS as AuditEventRow[]);

  const filtered = displayEvents.filter((e) => {
    if (source === 'real') {
      if (dateFrom && new Date(e.timestamp) < new Date(dateFrom)) return false;
      if (dateTo && new Date(e.timestamp) > new Date(dateTo + 'T23:59:59')) return false;
      return true;
    }
    const matchSearch =
      !search ||
      e.action.toLowerCase().includes(search.toLowerCase()) ||
      e.actor.toLowerCase().includes(search.toLowerCase()) ||
      e.tenantName.toLowerCase().includes(search.toLowerCase()) ||
      e.service.toLowerCase().includes(search.toLowerCase());
    const matchLevel = levelFilter === 'all' || e.level === levelFilter;
    const matchTenant = tenantFilter === 'all' || e.tenant === tenantFilter;
    const matchDate =
      (!dateFrom || new Date(e.timestamp) >= new Date(dateFrom)) &&
      (!dateTo || new Date(e.timestamp) <= new Date(dateTo + 'T23:59:59'));
    return matchSearch && matchLevel && matchTenant && matchDate;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>
            Audit Log{' '}
            {source === 'real' ? (
              <span style={{ fontSize: '13px', fontWeight: 500, color: '#10B981', marginLeft: '8px' }}>● Live</span>
            ) : (
              <span style={{ fontSize: '13px', fontWeight: 500, color: '#D97706', marginLeft: '8px' }}>● Demo</span>
            )}
          </h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            {loading
              ? 'Loading…'
              : error
                ? 'Error loading'
                : `${filtered.length}${source === 'real' ? ` of ${totalCount}` : ''} events`}
          </p>
        </div>
        {source === 'real' && (
          <button
            onClick={fetchAuditData}
            disabled={loading}
            style={{
              padding: '6px 14px',
              background: '#0070C4',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              fontSize: '12px',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.6 : 1,
            }}
          >
            {loading ? 'Loading…' : '↺ Refresh'}
          </button>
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
          Failed to load audit data: {error}
        </div>
      )}

      {/* Filters */}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Search events, actors, tenants..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && source === 'real' && fetchAuditData()}
          style={{
            flex: '1',
            minWidth: '220px',
            padding: '7px 12px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '13px',
            outline: 'none',
          }}
        />

        <div style={{ display: 'flex', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}>
          {(['all', 'info', 'warn', 'error'] as LevelFilter[]).map((l, i, arr) => (
            <button
              key={l}
              onClick={() => setLevelFilter(l)}
              style={{
                padding: '7px 12px',
                background: levelFilter === l ? '#0070C4' : '#fff',
                color: levelFilter === l ? '#fff' : '#374151',
                border: 'none',
                borderRight: i < arr.length - 1 ? '1px solid #d1d5db' : 'none',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {l.charAt(0).toUpperCase() + l.slice(1)}
            </button>
          ))}
        </div>

        <select
          value={tenantFilter}
          onChange={(e) => setTenantFilter(e.target.value)}
          style={{
            padding: '7px 10px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '13px',
            background: '#fff',
            color: '#374151',
            cursor: 'pointer',
          }}
        >
          <option value="all">All Tenants</option>
          {tenantOptions.map((t) => (
            <option key={t.realm} value={t.realm}>
              {t.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          placeholder="Namespace/service…"
          value={namespaceFilter}
          onChange={(e) => setNamespaceFilter(e.target.value)}
          style={{
            width: '160px',
            padding: '7px 12px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '13px',
            outline: 'none',
          }}
        />

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            style={{ padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '12px' }}
          />
          <span style={{ fontSize: '12px', color: '#9CA3AF' }}>–</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            style={{ padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '12px' }}
          />
        </div>

        {source === 'real' && (
          <button
            onClick={fetchAuditData}
            style={{
              padding: '7px 14px',
              background: '#374151',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            Apply
          </button>
        )}
      </div>

      {/* Table */}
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
              {['Timestamp', 'Tenant', 'Actor', 'Service', 'Action', 'Level'].map((h) => (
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
                <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  Loading live audit events…
                </td>
              </tr>
            ) : (
              filtered.map((event, i) => {
                const lvl = LEVEL_STYLES[event.level] ?? LEVEL_STYLES['info'];
                return (
                  <tr key={event.id} style={{ borderBottom: i < filtered.length - 1 ? '1px solid #f3f4f6' : 'none' }}>
                    <td style={{ padding: '12px 16px', color: '#6B7280', whiteSpace: 'nowrap' }}>
                      {formatTimestamp(event.timestamp)}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          background: '#E8F2FA',
                          color: '#00305A',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: 500,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {event.tenantName}
                      </span>
                    </td>
                    <td
                      style={{
                        padding: '12px 16px',
                        color: '#374151',
                        whiteSpace: 'nowrap',
                        maxWidth: '180px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {event.actor}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <code
                        style={{
                          fontSize: '12px',
                          background: '#f3f4f6',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          color: '#374151',
                        }}
                      >
                        {event.service}
                      </code>
                    </td>
                    <td style={{ padding: '12px 16px', color: '#111827', fontWeight: 500 }}>{event.action}</td>
                    <td style={{ padding: '12px 16px' }}>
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
                        {event.level.toUpperCase()}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  No events match your filters
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {source === 'real' && !loading && events.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · audit-service-adsp-dev.apps.aro-01.int.gov.ab.ca
        </div>
      )}
    </div>
  );
}
