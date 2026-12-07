import { useState, useEffect } from 'react';
import { GoabBadge, GoabTable, GoabInput } from '@abgov/react-components';
import type { SessionResponse } from '../types';
import { useLinks } from '../links';
import { isPlatformUser } from '../access';
import { BackLink } from '../components/BackLink';
import { parseRoles, roleLabel } from '../tenantRoles';

function TenantRoles({ roles }: { roles: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const { platform, tenant: tenantRoles, realm: realmRoles, total } = parseRoles(roles);

  const platformByService = platform.reduce<Record<string, string[]>>((acc, { service, role }) => {
    if (!acc[service]) acc[service] = [];
    acc[service].push(role);
    return acc;
  }, {});

  return (
    <div>
      <span style={{ fontWeight: 600, marginRight: '8px' }}>{roleLabel(roles)}</span>
      {total > 0 && (
        <button
          onClick={() => setExpanded((x) => !x)}
          style={{
            background: expanded ? '#E8F2FA' : 'none',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: '3px 8px',
            fontSize: '12px',
            color: 'var(--alberta-blue)',
            cursor: 'pointer',
            fontFamily: 'inherit',
            whiteSpace: 'nowrap',
          }}
        >
          {total} roles {expanded ? '▴' : '▾'}
        </button>
      )}

      {expanded && (
        <div
          style={{
            marginTop: '8px',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: '10px 12px',
            background: 'var(--bg-card)',
            fontSize: '12px',
            lineHeight: 1.6,
            maxWidth: '340px',
            maxHeight: '300px',
            overflowY: 'auto',
          }}
        >
          {platform.length > 0 && (
            <section>
              <div style={sectionLabel}>Platform Service Roles ({platform.length})</div>
              {Object.entries(platformByService).map(([svc, rs]) => (
                <div key={svc} style={{ display: 'flex', gap: '6px', marginBottom: '3px', alignItems: 'baseline' }}>
                  <span
                    style={{
                      color: 'var(--text-secondary)',
                      minWidth: '140px',
                      flexShrink: 0,
                      fontSize: '11px',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={svc}
                  >
                    {svc}
                  </span>
                  <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap' }}>
                    {rs.map((r) => (
                      <span key={r} style={platformBadge}>
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
          {tenantRoles.length > 0 && (
            <section style={{ marginTop: platform.length ? '10px' : 0 }}>
              <div style={sectionLabel}>Tenant Roles ({tenantRoles.length})</div>
              {tenantRoles.map(({ namespace, service, role }) => (
                <div
                  key={`${namespace}:${service}:${role}`}
                  style={{ display: 'flex', gap: '6px', marginBottom: '3px', alignItems: 'baseline' }}
                >
                  <span
                    style={{ color: 'var(--text-secondary)', fontSize: '11px', minWidth: '140px', flexShrink: 0 }}
                    title={`${namespace}/${service}`}
                  >
                    {service}
                  </span>
                  <span style={tenantBadge}>{role}</span>
                </div>
              ))}
            </section>
          )}
          {realmRoles.length > 0 && (
            <section style={{ marginTop: platform.length || tenantRoles.length ? '10px' : 0 }}>
              <div style={sectionLabel}>Realm Roles ({realmRoles.length})</div>
              <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap' }}>
                {realmRoles.map((r) => (
                  <span key={r} style={defaultBadge}>
                    {r}
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

const sectionLabel: React.CSSProperties = {
  fontWeight: 600,
  fontSize: '11px',
  textTransform: 'uppercase',
  letterSpacing: '.04em',
  color: 'var(--text-secondary)',
  marginBottom: '6px',
};
const platformBadge: React.CSSProperties = {
  background: '#EBF5FB',
  color: '#00305A',
  padding: '1px 6px',
  borderRadius: '4px',
  fontSize: '11px',
  fontWeight: 500,
};
const tenantBadge: React.CSSProperties = {
  background: '#F0FDF4',
  color: '#16A34A',
  padding: '1px 6px',
  borderRadius: '4px',
  fontSize: '11px',
  fontWeight: 500,
};
const defaultBadge: React.CSSProperties = {
  background: 'var(--bg-page)',
  color: 'var(--text-secondary)',
  padding: '1px 6px',
  borderRadius: '4px',
  fontSize: '11px',
  border: '1px solid var(--border)',
};

interface MyTenantsProps {
  session: SessionResponse;
}
type ActiveTab = 'active' | 'inactive';

interface TenantRow {
  id: string;
  name: string;
  realm: string;
  status: string;
  // null when the user isn't a member of the tenant.
  roles: string[] | null;
}

function StatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase().trim();
  const type = s === 'active' || s === '' ? 'success' : s === 'inactive' ? 'information' : 'important';
  return <GoabBadge type={type} content={s || 'active'} />;
}

function OpenLink({ realm }: { realm: string }) {
  const { tenantAdminUrl } = useLinks();
  if (!tenantAdminUrl) return null;

  return (
    <a
      href={realm ? `${tenantAdminUrl}/admin?realm=${realm}` : tenantAdminUrl}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        fontSize: '13px',
        fontWeight: 500,
        color: 'var(--alberta-blue)',
        textDecoration: 'none',
        padding: '4px 8px',
        borderRadius: 'var(--radius)',
        border: '1px solid var(--alberta-blue)',
        whiteSpace: 'nowrap',
      }}
    >
      Open ↗
    </a>
  );
}

export function MyTenants({ session }: MyTenantsProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<ActiveTab>('active');
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [membershipsAvailable, setMembershipsAvailable] = useState(true);
  const platformUser = isPlatformUser(session);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch('/api/tenants?pageSize=1000')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data) => {
        setTenants(data.tenants ?? []);
        setMembershipsAvailable(data.membershipsAvailable !== false);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const matchSearch = (t: TenantRow) =>
    !search ||
    t.name.toLowerCase().includes(search.toLowerCase()) ||
    t.realm.toLowerCase().includes(search.toLowerCase());

  const activeTenants = tenants.filter((t) => {
    const s = (t.status || '').toLowerCase().trim();
    return (s === 'active' || s === '') && matchSearch(t);
  });
  const inactiveTenants = tenants.filter((t) => {
    const s = (t.status || '').toLowerCase().trim();
    return s !== 'active' && s !== '' && matchSearch(t);
  });

  const myTenants = activeTenants.filter((t) => t.roles);
  const otherTenants = activeTenants.filter((t) => !t.roles);

  const tabStyle = (tab: ActiveTab): React.CSSProperties => ({
    padding: '8px 18px',
    fontSize: '13px',
    fontWeight: activeTab === tab ? 700 : 500,
    background: activeTab === tab ? '#00305A' : 'transparent',
    color: activeTab === tab ? '#fff' : '#374151',
    border: '1px solid #d1d5db',
    borderRadius: '6px',
    cursor: 'pointer',
    fontFamily: 'inherit',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div>
        <BackLink />
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)' }}>
          Tenants <GoabBadge type="success" content="Live" />
        </h2>
        <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
          {loading
            ? 'Loading…'
            : error
              ? 'Error loading'
              : `${tenants.length} tenants · ${activeTenants.length} active · ${inactiveTenants.length} inactive`}
        </p>
      </div>

      {/* Search + Tabs */}
      <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: '240px' }}>
          <GoabInput
            name="tenant-search"
            value={search}
            onChange={(detail) => setSearch(detail.value)}
            placeholder="Search by name or realm…"
            width="100%"
          />
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button style={tabStyle('active')} onClick={() => setActiveTab('active')}>
            Active {!loading && `(${activeTenants.length})`}
          </button>
          <button style={tabStyle('inactive')} onClick={() => setActiveTab('inactive')}>
            Inactive / Deleted {!loading && `(${inactiveTenants.length})`}
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: '16px',
            background: '#FEF2F2',
            border: '1px solid var(--error)',
            borderRadius: 'var(--radius)',
            color: 'var(--error)',
            fontSize: '14px',
          }}
        >
          Failed to load tenants: {error}
        </div>
      )}

      {!loading && !error && !membershipsAvailable && (
        <div
          style={{
            padding: '16px',
            background: '#FFFBEB',
            border: '1px solid #F59E0B',
            borderRadius: 'var(--radius)',
            fontSize: '14px',
          }}
        >
          Your tenant memberships couldn't be loaded, so tenants you belong to may be missing. Sign out and sign in
          again to retry.
        </div>
      )}

      {loading && (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Loading live tenant data…
        </div>
      )}

      {!loading && !error && membershipsAvailable && tenants.length === 0 && (
        <div
          style={{
            padding: '40px',
            textAlign: 'center',
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            color: 'var(--text-secondary)',
            fontSize: '14px',
          }}
        >
          {platformUser
            ? 'No tenants found.'
            : "You aren't a member of any tenant yet. A tenant appears here after you first sign in to it."}
        </div>
      )}

      {/* ── INACTIVE TAB ── */}
      {!loading && activeTab === 'inactive' && (
        <section>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-secondary)' }}>
              Inactive / Deleted Tenants
            </h3>
            <GoabBadge type="information" content={String(inactiveTenants.length)} />
          </div>
          {inactiveTenants.length === 0 ? (
            <div
              style={{
                padding: '20px',
                background: 'var(--bg-card)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius)',
                color: 'var(--text-secondary)',
                fontSize: '14px',
              }}
            >
              No inactive tenants found.
            </div>
          ) : (
            <GoabTable width="100%">
              <thead>
                <tr>
                  <th>Tenant Name</th>
                  <th>Realm ID</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {inactiveTenants.map((t) => (
                  <tr key={t.id}>
                    <td style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>{t.name}</td>
                    <td>
                      <code
                        style={{
                          fontSize: '12px',
                          background: 'var(--bg-page)',
                          padding: '2px 6px',
                          borderRadius: 'var(--radius)',
                        }}
                      >
                        {t.realm}
                      </code>
                    </td>
                    <td>
                      <StatusBadge status={t.status} />
                    </td>
                    <td>
                      <OpenLink realm={t.realm} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </GoabTable>
          )}
        </section>
      )}

      {/* ── ACTIVE TAB ── */}
      {!loading && activeTab === 'active' && tenants.length > 0 && (
        <>
          {/* My Tenants — tenants the user is a member of */}
          <section>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>My Tenants</h3>
              <GoabBadge type="important" content={String(myTenants.length)} />
              <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>— tenants you're a member of</span>
            </div>
            {myTenants.length === 0 ? (
              <div
                style={{
                  padding: '20px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius)',
                  color: 'var(--text-secondary)',
                  fontSize: '14px',
                }}
              >
                You aren't a member of any active tenant.
              </div>
            ) : (
              <GoabTable width="100%">
                <thead>
                  <tr>
                    <th>Tenant Name</th>
                    <th>Realm ID</th>
                    <th>Your Roles</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {myTenants.map((t) => (
                    <tr key={t.id}>
                      <td style={{ fontWeight: 600 }}>{t.name}</td>
                      <td>
                        <code
                          style={{
                            fontSize: '12px',
                            background: 'var(--bg-page)',
                            padding: '2px 6px',
                            borderRadius: 'var(--radius)',
                          }}
                        >
                          {t.realm}
                        </code>
                      </td>
                      <td style={{ verticalAlign: 'top', paddingTop: '10px' }}>
                        <TenantRoles roles={t.roles ?? []} />
                      </td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td>
                        <OpenLink realm={t.realm} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </GoabTable>
            )}
          </section>

          {/* Other Tenants — the API returns tenants the user isn't a member of to platform users only */}
          {platformUser && otherTenants.length > 0 && (
            <section>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-secondary)' }}>
                  Other Tenants
                </h3>
                <GoabBadge type="information" content={String(otherTenants.length)} />
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: '#F3F4F6',
                    color: '#6B7280',
                    padding: '2px 8px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 500,
                  }}
                >
                  🔒 only visible to Platform Admins and Operators
                </span>
              </div>
              <GoabTable width="100%">
                <thead>
                  <tr>
                    <th>Tenant Name</th>
                    <th>Realm ID</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {otherTenants.map((t) => (
                    <tr key={t.id}>
                      <td style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>{t.name}</td>
                      <td>
                        <code
                          style={{
                            fontSize: '12px',
                            background: 'var(--bg-page)',
                            padding: '2px 6px',
                            borderRadius: 'var(--radius)',
                          }}
                        >
                          {t.realm}
                        </code>
                      </td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td>
                        <OpenLink realm={t.realm} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </GoabTable>
            </section>
          )}
        </>
      )}

      {!loading && tenants.length > 0 && (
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
          Live data
        </div>
      )}
    </div>
  );
}
