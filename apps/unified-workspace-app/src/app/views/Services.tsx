import { useState, useEffect } from 'react';
import { isPlatformUser } from '../access';
import { BackLink } from '../components/BackLink';
import type { SessionResponse } from '../types';

interface RealService {
  id: string;
  name: string;
  description: string;
  url: string;
  status: string;
  version: string;
  category: string;
  urn: string;
}

type ServiceKey =
  | 'form'
  | 'file'
  | 'notification'
  | 'configuration'
  | 'event'
  | 'value'
  | 'access'
  | 'status'
  | 'feedback';

interface AdoptionRow {
  tenantId: string;
  tenantName: string;
  realm: string;
  services: Record<ServiceKey, boolean>;
  total: number;
}

interface AdoptionResponse {
  rows: AdoptionRow[];
  tenantCount: number;
  cached?: boolean;
  cachedAt?: number;
}

const SERVICE_COLS: { key: ServiceKey; label: string }[] = [
  { key: 'form', label: 'Form' },
  { key: 'file', label: 'File' },
  { key: 'notification', label: 'Notif.' },
  { key: 'configuration', label: 'Config' },
  { key: 'event', label: 'Event' },
  { key: 'value', label: 'Value' },
  { key: 'access', label: 'Access' },
  { key: 'status', label: 'Status' },
  { key: 'feedback', label: 'Feedback' },
];

function adoptionColor(count: number, total: number): string {
  if (total === 0) return 'var(--text-secondary, #6f6f6f)';
  const pct = count / total;
  if (pct === 1) return 'var(--success, #2e8540)';
  if (pct >= 0.5) return 'var(--alberta-blue, #006dcc)';
  return 'var(--warning, #f5a623)';
}

interface ServicesProps {
  session: SessionResponse;
}

export function Services({ session }: ServicesProps) {
  // The adoption matrix reads every tenant, so only platform users get it.
  const platformUser = isPlatformUser(session);
  const [search, setSearch] = useState('');
  const [services, setServices] = useState<RealService[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [adoptionRows, setAdoptionRows] = useState<AdoptionRow[]>([]);
  const [adoptionLoading, setAdoptionLoading] = useState(false);
  const [adoptionError, setAdoptionError] = useState<string | null>(null);
  const [adoptionCachedAt, setAdoptionCachedAt] = useState<number | null>(null);
  const [adoptionIsFromCache, setAdoptionIsFromCache] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch('/api/discovery?source=real')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e: { error?: string }) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data: { services?: RealService[] }) => setServices(data.services ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const loadAdoption = (force = false) => {
    setAdoptionLoading(true);
    setAdoptionError(null);
    fetch(`/api/services/adoption${force ? '?force=true' : ''}`)
      .then((r) => {
        if (!r.ok)
          return r.json().then((e: { error?: string }) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data: AdoptionResponse) => {
        setAdoptionRows(data.rows ?? []);
        setAdoptionCachedAt(data.cachedAt ?? null);
        setAdoptionIsFromCache(data.cached ?? false);
      })
      .catch((e: Error) => setAdoptionError(e.message))
      .finally(() => setAdoptionLoading(false));
  };

  useEffect(() => {
    if (platformUser) {
      loadAdoption();
    }
  }, [platformUser]);

  const filtered = services.filter(
    (s) =>
      !search ||
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.description.toLowerCase().includes(search.toLowerCase()) ||
      s.urn.toLowerCase().includes(search.toLowerCase()),
  );

  const adoptionCounts: Record<ServiceKey, number> = {} as Record<ServiceKey, number>;
  for (const col of SERVICE_COLS) {
    adoptionCounts[col.key] = adoptionRows.filter((r) => r.services[col.key]).length;
  }
  const tenantCount = adoptionRows.length;
  const activeCols = SERVICE_COLS.filter((c) => adoptionCounts[c.key] > 0).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
      <BackLink />
      {/* ── Service Adoption Matrix ── */}
      {platformUser && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
                Service Adoption
              </h2>
              <p style={{ margin: '4px 0 0', color: 'var(--text-secondary, #6B7280)', fontSize: '14px' }}>
                Cross-tenant service adoption matrix — which tenants use which ADSP services
              </p>
            </div>
            <button
              onClick={() => loadAdoption(true)}
              disabled={adoptionLoading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 14px',
                fontSize: '13px',
                fontWeight: 500,
                background: adoptionLoading ? '#f2f0f0' : '#fff',
                color: adoptionLoading ? '#9f9f9f' : '#006dcc',
                border: '1px solid',
                borderColor: adoptionLoading ? '#d1d5db' : '#006dcc',
                borderRadius: '4px',
                cursor: adoptionLoading ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  fontSize: '14px',
                  display: 'inline-block',
                  animation: adoptionLoading ? 'spin 0.8s linear infinite' : 'none',
                }}
              >
                ↻
              </span>
              {adoptionLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>

          {/* Cache status bar */}
          {adoptionCachedAt && !adoptionLoading && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                background: adoptionIsFromCache ? '#FFF8E1' : '#EDF7EF',
                border: `1px solid ${adoptionIsFromCache ? '#F9E0A2' : '#B7DFC0'}`,
                borderRadius: '6px',
                fontSize: '12px',
                color: adoptionIsFromCache ? '#7A5C00' : '#2D7738',
                width: 'fit-content',
              }}
            >
              <span style={{ fontSize: '11px' }}>{adoptionIsFromCache ? '📦' : '✅'}</span>
              <span>
                {adoptionIsFromCache ? 'From cache' : 'Live data'} · Last updated:{' '}
                <strong>{new Date(adoptionCachedAt).toLocaleString()}</strong>
              </span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              color: 'var(--text-secondary, #6f6f6f)',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ color: 'var(--success, #2e8540)', fontSize: '14px' }}>✅</span>
            <span>= Active</span>
            <span style={{ margin: '0 4px', color: 'var(--border, #cdcdcd)' }}>·</span>
            <span style={{ color: 'var(--border, #cdcdcd)', fontSize: '13px' }}>—</span>
            <span>= Not provisioned</span>
            {!adoptionLoading && tenantCount > 0 && (
              <>
                <span style={{ margin: '0 4px', color: 'var(--border, #cdcdcd)' }}>·</span>
                <strong style={{ color: 'var(--text-primary, #333)' }}>
                  {tenantCount} tenant{tenantCount !== 1 ? 's' : ''} across {activeCols} service
                  {activeCols !== 1 ? 's' : ''}
                </strong>
              </>
            )}
          </div>

          {adoptionError && (
            <div
              style={{
                padding: '12px 16px',
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                borderRadius: 'var(--radius, 4px)',
                color: '#991B1B',
                fontSize: '14px',
              }}
            >
              Failed to load adoption data: {adoptionError}
            </div>
          )}

          <div
            style={{
              background: 'var(--bg-card, #fff)',
              borderRadius: 'var(--radius, 4px)',
              border: '1px solid var(--border, #e5e7eb)',
              overflow: 'auto',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: 'var(--bg-page, #f9fafb)', borderBottom: '2px solid var(--border, #e5e7eb)' }}>
                  <th
                    style={{
                      padding: '10px 16px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'var(--text-secondary, #6B7280)',
                      letterSpacing: '0.05em',
                      whiteSpace: 'nowrap',
                      minWidth: '160px',
                    }}
                  >
                    TENANT
                  </th>
                  {SERVICE_COLS.map((col) => (
                    <th
                      key={col.key}
                      style={{
                        padding: '10px 10px',
                        textAlign: 'center',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'var(--text-secondary, #6B7280)',
                        letterSpacing: '0.05em',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {col.label.toUpperCase()}
                    </th>
                  ))}
                  <th
                    style={{
                      padding: '10px 12px',
                      textAlign: 'right',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: 'var(--text-secondary, #6B7280)',
                      letterSpacing: '0.05em',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    TOTAL
                  </th>
                </tr>
              </thead>
              <tbody>
                {adoptionLoading ? (
                  <tr>
                    <td
                      colSpan={SERVICE_COLS.length + 2}
                      style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary, #6B7280)' }}
                    >
                      Loading adoption data…
                    </td>
                  </tr>
                ) : adoptionRows.length === 0 && !adoptionError ? (
                  <tr>
                    <td
                      colSpan={SERVICE_COLS.length + 2}
                      style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary, #6B7280)' }}
                    >
                      No tenant data available
                    </td>
                  </tr>
                ) : (
                  adoptionRows.map((row, i) => (
                    <tr
                      key={row.realm}
                      style={{
                        borderBottom: i < adoptionRows.length - 1 ? '1px solid var(--bg-page, #f3f4f6)' : 'none',
                      }}
                    >
                      <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 500, color: 'var(--text-primary, #111827)', fontSize: '13px' }}>
                          {row.tenantName}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary, #9CA3AF)' }}>{row.realm}</div>
                      </td>
                      {SERVICE_COLS.map((col) => (
                        <td key={col.key} style={{ padding: '12px 10px', textAlign: 'center' }}>
                          {row.services[col.key] ? (
                            <span style={{ color: 'var(--success, #2e8540)', fontSize: '15px' }} title="Active">
                              ✅
                            </span>
                          ) : (
                            <span style={{ color: 'var(--border, #cdcdcd)', fontSize: '13px' }} title="Not provisioned">
                              —
                            </span>
                          )}
                        </td>
                      ))}
                      <td
                        style={{
                          padding: '12px 12px',
                          textAlign: 'right',
                          fontWeight: 700,
                          color: 'var(--text-primary, #111827)',
                          fontSize: '13px',
                        }}
                      >
                        {row.total}/{SERVICE_COLS.length}
                      </td>
                    </tr>
                  ))
                )}

                {!adoptionLoading && adoptionRows.length > 0 && (
                  <tr style={{ borderTop: '2px solid var(--border, #e5e7eb)', background: 'var(--bg-page, #f9fafb)' }}>
                    <td
                      style={{
                        padding: '10px 16px',
                        fontWeight: 700,
                        fontSize: '12px',
                        color: 'var(--text-secondary, #6B7280)',
                        letterSpacing: '0.04em',
                      }}
                    >
                      ADOPTION
                    </td>
                    {SERVICE_COLS.map((col) => {
                      const count = adoptionCounts[col.key];
                      const color = adoptionColor(count, tenantCount);
                      return (
                        <td key={col.key} style={{ padding: '10px 10px', textAlign: 'center' }}>
                          <span style={{ fontWeight: 700, fontSize: '12px', color }}>
                            {count}/{tenantCount}
                          </span>
                        </td>
                      );
                    })}
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Platform Services Directory ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
            Platform Services
          </h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary, #6B7280)', fontSize: '14px' }}>
            {loading
              ? 'Loading…'
              : error
                ? 'Error loading'
                : `${filtered.length} of ${services.length} registered services from directory`}
          </p>
        </div>

        <input
          type="text"
          placeholder="Search by name or URN..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: '8px 14px',
            border: '1px solid var(--border, #cdcdcd)',
            borderRadius: 'var(--radius, 4px)',
            fontSize: '14px',
            outline: 'none',
            width: '300px',
            fontFamily: 'inherit',
          }}
        />

        {error && (
          <div
            style={{
              padding: '16px',
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              borderRadius: 'var(--radius, 4px)',
              color: '#991B1B',
              fontSize: '14px',
            }}
          >
            Failed to load services: {error}
          </div>
        )}

        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary, #6B7280)' }}>
            Loading live service data…
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
            {filtered.map((svc) => (
              <div
                key={svc.id}
                style={{
                  background: 'var(--bg-card, #fff)',
                  borderRadius: 'var(--radius, 4px)',
                  border: '1px solid var(--border, #e5e7eb)',
                  padding: '20px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '15px', color: 'var(--text-primary, #111827)' }}>
                      {svc.name}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary, #9CA3AF)', marginTop: '2px' }}>
                      {svc.version}
                    </div>
                  </div>
                  <span
                    style={{
                      padding: '2px 8px',
                      background: 'var(--alberta-blue-light, #e0f1ff)',
                      color: 'var(--alberta-blue, #006dcc)',
                      borderRadius: 'var(--radius, 4px)',
                      fontSize: '11px',
                      fontWeight: 600,
                    }}
                  >
                    {svc.category}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary, #6B7280)', lineHeight: 1.5 }}>
                  {svc.description}
                </p>
                <code
                  style={{
                    fontSize: '11px',
                    background: 'var(--bg-page, #f3f4f6)',
                    padding: '4px 8px',
                    borderRadius: 'var(--radius, 4px)',
                    color: 'var(--text-primary, #374151)',
                    wordBreak: 'break-all',
                  }}
                >
                  {svc.urn || svc.id}
                </code>
                {svc.url && (
                  <a
                    href={svc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      padding: '6px 14px',
                      border: '1px solid var(--border, #cdcdcd)',
                      borderRadius: 'var(--radius, 4px)',
                      fontSize: '12px',
                      color: 'var(--text-primary, #374151)',
                      textDecoration: 'none',
                      fontWeight: 500,
                      alignSelf: 'flex-start',
                      marginTop: 'auto',
                    }}
                  >
                    Open URL
                  </a>
                )}
              </div>
            ))}
            {filtered.length === 0 && !loading && (
              <div
                style={{
                  gridColumn: '1/-1',
                  padding: '40px',
                  textAlign: 'center',
                  color: 'var(--text-secondary, #6B7280)',
                }}
              >
                No services match your search
              </div>
            )}
          </div>
        )}

        {!loading && services.length > 0 && (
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
            Live data
          </div>
        )}
      </div>
    </div>
  );
}
