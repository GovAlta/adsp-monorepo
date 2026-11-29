import { useState, useEffect } from 'react';
import type { SessionResponse } from '../types';
import { MOCK_TENANTS } from '../mockData';
import { RoleBadge } from '../components/RoleBadge';
import { ServiceChip } from '../components/ServiceChip';
import type { DataSource } from '../DataSourceContext';

function RoleList({ roles }: { roles: string[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!roles || roles.length === 0) return <span style={{ color: '#9CA3AF', fontSize: '12px' }}>—</span>;
  const visible = expanded ? roles : roles.slice(0, 2);
  return (
    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', maxWidth: '240px' }}>
      {visible.map((r) => (
        <RoleBadge key={r} role={r} />
      ))}
      {roles.length > 2 && (
        <button
          onClick={() => setExpanded((x) => !x)}
          style={{
            padding: '2px 7px',
            borderRadius: '10px',
            border: '1px solid #d1d5db',
            background: 'transparent',
            fontSize: '11px',
            color: '#6B7280',
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          {expanded ? '− less' : `+${roles.length - 2} more`}
        </button>
      )}
    </div>
  );
}

interface MyTenantsProps {
  session: SessionResponse;
  source?: DataSource;
}

type StatusFilter = 'all' | 'active' | 'inactive';

interface TenantRow {
  id: string;
  name: string;
  realm: string;
  status: string;
  roles: string[];
  serviceCount: number;
  openUrl: string;
  createdAt: string;
  lastActivityAt?: string;
  adminEmail?: string;
  services: { serviceId: string; name: string; url: string }[];
}

export function MyTenants({ session: _session, source = 'fake' }: MyTenantsProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (source === 'fake') {
      setTenants(MOCK_TENANTS as unknown as TenantRow[]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    fetch('/api/tenants?source=real')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data) => {
        setTenants(data.tenants ?? []);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [source]);

  const filtered = tenants.filter((t) => {
    const matchSearch =
      !search ||
      t.name.toLowerCase().includes(search.toLowerCase()) ||
      t.realm.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || t.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const colCount = source === 'real' ? 6 : 7;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>
            All Tenants{' '}
            {source === 'real' ? (
              <span style={{ fontSize: '13px', fontWeight: 500, color: '#10B981', marginLeft: '8px' }}>● Live</span>
            ) : (
              <span style={{ fontSize: '13px', fontWeight: 500, color: '#D97706', marginLeft: '8px' }}>● Demo</span>
            )}
          </h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            {loading ? 'Loading…' : error ? `Error loading` : `${filtered.length} of ${tenants.length} tenants`}
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Search by name or realm..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            flex: '1',
            minWidth: '240px',
            padding: '8px 14px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '14px',
            outline: 'none',
          }}
        />
        <div style={{ display: 'flex', border: '1px solid #d1d5db', borderRadius: '8px', overflow: 'hidden' }}>
          {(['all', 'active', 'inactive'] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              style={{
                padding: '7px 14px',
                background: statusFilter === s ? '#0070C4' : '#fff',
                color: statusFilter === s ? '#fff' : '#374151',
                border: 'none',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
                borderRight: s !== 'inactive' ? '1px solid #d1d5db' : 'none',
              }}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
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
          Failed to load real tenant data: {error}
        </div>
      )}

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
              {(source === 'real'
                ? ['Tenant Name', 'Realm ID', 'Admin Email', 'Roles', 'Status', 'Actions']
                : ['Tenant Name', 'Realm ID', 'Role', 'Services', 'Status', 'Last Active', 'Actions']
              ).map((h) => (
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
                <td colSpan={colCount} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  Loading live tenant data…
                </td>
              </tr>
            ) : (
              filtered.map((tenant, i) => (
                <tr key={tenant.id} style={{ borderBottom: i < filtered.length - 1 ? '1px solid #f3f4f6' : 'none' }}>
                  <td style={{ padding: '14px 16px' }}>
                    <div style={{ fontWeight: 600, color: '#111827' }}>{tenant.name}</div>
                  </td>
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
                      {tenant.realm}
                    </code>
                  </td>
                  {source === 'real' ? (
                    <>
                      <td style={{ padding: '14px 16px', fontSize: '13px', color: '#6B7280' }}>
                        {tenant.adminEmail ?? '—'}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <RoleList roles={tenant.roles ?? []} />
                      </td>
                    </>
                  ) : (
                    <>
                      <td style={{ padding: '14px 16px' }}>
                        <RoleList roles={tenant.roles ?? []} />
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', maxWidth: '220px' }}>
                          {(tenant.services ?? []).slice(0, 3).map((s) => (
                            <ServiceChip key={s.serviceId} serviceName={s.name} url={s.url} />
                          ))}
                          {(tenant.services ?? []).length > 3 && (
                            <span style={{ fontSize: '11px', color: '#6B7280' }}>+{tenant.services.length - 3}</span>
                          )}
                        </div>
                      </td>
                    </>
                  )}
                  <td style={{ padding: '14px 16px' }}>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: '12px',
                        fontSize: '12px',
                        fontWeight: 600,
                        background: tenant.status === 'active' ? '#D1FAE5' : '#F3F4F6',
                        color: tenant.status === 'active' ? '#065F46' : '#6B7280',
                      }}
                    >
                      {tenant.status}
                    </span>
                  </td>
                  {source !== 'real' && (
                    <td style={{ padding: '14px 16px', color: '#9CA3AF', fontSize: '13px' }}>
                      {tenant.lastActivityAt ? new Date(tenant.lastActivityAt).toLocaleDateString() : '—'}
                    </td>
                  )}
                  <td style={{ padding: '14px 16px' }}>
                    <a
                      href={
                        source === 'real' && tenant.realm
                          ? `https://adsp-dev.gov.ab.ca/admin?realm=${tenant.realm}`
                          : tenant.openUrl || 'https://adsp-dev.gov.ab.ca'
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '5px 12px',
                        background: '#0070C4',
                        color: '#fff',
                        borderRadius: '6px',
                        fontSize: '12px',
                        fontWeight: 500,
                        textDecoration: 'none',
                      }}
                    >
                      Open
                    </a>
                  </td>
                </tr>
              ))
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={colCount} style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                  No tenants match your search criteria
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {source === 'real' && !loading && tenants.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · tenant-service.adsp-dev.gov.ab.ca
        </div>
      )}
    </div>
  );
}
