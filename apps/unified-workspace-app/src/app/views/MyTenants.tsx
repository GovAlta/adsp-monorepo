import { useEffect, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabDetails,
  GoabTab,
  GoabTabs,
  GoabText,
} from '@abgov/react-components';
import type { GoabTabsOnChangeDetail } from '@abgov/ui-components-common';
import { isPlatformUser } from '../access';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useLinks } from '../links';
import { getServicesInUse } from '../servicesInUse';
import { useTenantConnections } from '../TenantConnectionsContext';
import { parseRoles, roleLabel } from '../tenantRoles';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface MyTenantsProps {
  session: SessionResponse;
}

interface TenantRow {
  id: string;
  name: string;
  realm: string;
  status: string;
  roles: string[] | null;
}

type Ownership = 'mine' | 'other';
type Lifecycle = 'active' | 'inactive' | 'deleted';

const LIFECYCLES: Array<{ id: Lifecycle; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'inactive', label: 'Inactive' },
  { id: 'deleted', label: 'Deleted' },
];

function lifecycleOf(tenant: TenantRow): Lifecycle {
  const status = (tenant.status || '').toLowerCase().trim();
  if (status === 'active' || status === '') return 'active';
  return status === 'deleted' ? 'deleted' : 'inactive';
}

function OpenButton({ realm }: { realm: string }) {
  const { tenantAdminUrl } = useLinks();
  if (!tenantAdminUrl) return null;

  const href = realm ? `${tenantAdminUrl}/admin?realm=${realm}` : tenantAdminUrl;
  return (
    <GoabButton size="compact" trailingIcon="open" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}>
      Manage
    </GoabButton>
  );
}

function TenantRoleDetails({ roles }: { roles: string[] }) {
  const { platform, tenant, realm, total } = parseRoles(roles);
  if (total === 0) return null;

  const platformByService = platform.reduce<Record<string, string[]>>((acc, { service, role }) => {
    if (!acc[service]) acc[service] = [];
    acc[service].push(role);
    return acc;
  }, {});

  return (
    <div className="tenant-role-details">
      <GoabDetails heading={`${total} role${total === 1 ? '' : 's'}`}>
        <div className="tenant-roles">
          {platform.length > 0 && (
            <section>
              <GoabText tag="div" size="body-xs" color="secondary" mb="2xs">
                Platform Service Roles ({platform.length})
              </GoabText>
              {Object.entries(platformByService).map(([service, roleNames]) => (
                <div key={service} className="tenant-roles__row">
                  <span className="tenant-roles__service">
                    <GoabText tag="span" size="body-xs" color="secondary">
                      {service}
                    </GoabText>
                  </span>
                  <div className="chip-row">
                    {roleNames.map((role) => (
                      <GoabBadge key={role} type="information" emphasis="subtle" content={role} />
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}
          {tenant.length > 0 && (
            <section>
              <GoabText tag="div" size="body-xs" color="secondary" mb="2xs">
                Tenant Roles ({tenant.length})
              </GoabText>
              {tenant.map(({ namespace, service, role }) => (
                <div
                  key={`${namespace}:${service}:${role}`}
                  className="tenant-roles__row"
                  title={`${namespace}/${service}`}
                >
                  <span className="tenant-roles__service">
                    <GoabText tag="span" size="body-xs" color="secondary">
                      {service}
                    </GoabText>
                  </span>
                  <GoabBadge type="success" emphasis="subtle" content={role} />
                </div>
              ))}
            </section>
          )}
          {realm.length > 0 && (
            <section>
              <GoabText tag="div" size="body-xs" color="secondary" mb="2xs">
                Realm Roles ({realm.length})
              </GoabText>
              <div className="chip-row">
                {realm.map((role) => (
                  <GoabBadge key={role} type="default" emphasis="subtle" content={role} />
                ))}
              </div>
            </section>
          )}
        </div>
      </GoabDetails>
    </div>
  );
}

function ServicesInUse({ tenantId }: { tenantId: string }) {
  const [inUse, setInUse] = useState<string[]>();

  useEffect(() => {
    let active = true;
    getServicesInUse(tenantId).then((names) => active && setInUse(names));
    return () => {
      active = false;
    };
  }, [tenantId]);

  if (!inUse || inUse.length === 0) return null;
  return (
    <div className="tenant-services">
      <div className="chip-row">
        {inUse.map((name) => (
          <GoabBadge key={name} type="information" emphasis="subtle" content={name} />
        ))}
      </div>
    </div>
  );
}

function TenantConnection({ tenantId }: { tenantId: string }) {
  const { states, connect } = useTenantConnections();
  const state = states[tenantId];
  if (!state) return null;

  return (
    <div className="tenant-connection">
      {state === 'connecting' && <GoabBadge type="default" content="Connecting…" />}
      {state === 'connected' && <ServicesInUse tenantId={tenantId} />}
      {state === 'failed' && (
        <>
          <GoabText tag="span" size="body-s" color="secondary" mt="none" mb="none">
            We couldn't connect to this tenant automatically
          </GoabText>
          <GoabButton size="compact" type="secondary" onClick={() => connect(tenantId)}>
            Connect
          </GoabButton>
        </>
      )}
      {state === 'refused' && (
        <span title="Your account in this tenant doesn't match your sign-in">
          <GoabBadge type="important" content="Can't connect" />
        </span>
      )}
    </div>
  );
}

function TenantsTable({ tenants, showMembership }: { tenants: TenantRow[]; showMembership: boolean }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <th>Tenant</th>
          <th>Realm ID</th>
          <th>Status</th>
          {showMembership && (
            <>
              <th>Your Role</th>
              <th>Services</th>
            </>
          )}
          <th></th>
        </tr>
      </thead>
      <tbody>
        {tenants.map((tenant) => (
          <tr key={tenant.id}>
            <td>
              <strong>{tenant.name}</strong>
            </td>
            <td>{tenant.realm}</td>
            <td>
              <StatusBadge status={tenant.status} />
            </td>
            {showMembership && (
              <>
                <td>
                  <strong>{roleLabel(tenant.roles ?? [])}</strong>
                  <TenantRoleDetails roles={tenant.roles ?? []} />
                </td>
                <td>
                  <TenantConnection tenantId={tenant.id} />
                </td>
              </>
            )}
            <td>
              <OpenButton realm={tenant.realm} />
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function emptyHeading(ownership: Ownership, lifecycle: Lifecycle, search: string): string {
  if (search) return `No tenants match "${search}"`;
  if (ownership === 'other') return `No ${lifecycle} tenants found`;
  return lifecycle === 'active' ? "You aren't a member of any active tenant" : `No ${lifecycle} tenants found`;
}

export function MyTenants({ session }: MyTenantsProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState(1);
  const [ownershipChoice, setOwnershipChoice] = useState<Ownership>('mine');
  const selectOwnership = (next: Ownership) => {
    setOwnershipChoice(next);
    setActiveTab(1);
  };
  const platformUser = isPlatformUser(session);
  const api = useApi<{ tenants?: TenantRow[]; membershipsAvailable?: boolean }>('/api/tenants?pageSize=1000');
  const tenants = api.data?.tenants ?? [];
  const membershipsAvailable = api.data?.membershipsAvailable !== false;

  const ownership: Ownership = platformUser ? ownershipChoice : 'mine';
  const myTenants = tenants.filter((t) => t.roles);
  const otherTenants = tenants.filter((t) => !t.roles);
  const group = ownership === 'mine' ? myTenants : otherTenants;
  const countOf = (lifecycle: Lifecycle, rows: TenantRow[] = tenants) =>
    rows.filter((t) => lifecycleOf(t) === lifecycle).length;

  const matchSearch = (t: TenantRow) =>
    !search ||
    t.name.toLowerCase().includes(search.toLowerCase()) ||
    t.realm.toLowerCase().includes(search.toLowerCase());

  return (
    <div className="page">
      <PageHeader
        title={platformUser ? 'Tenants' : 'My Tenants'}
        description={
          api.loading
            ? 'Loading…'
            : `${tenants.length} tenants · ${countOf('active')} active · ${countOf('inactive')} inactive · ${countOf('deleted')} deleted`
        }
        actions={
          tenants.length > 0 ? (
            <FilterBar search={search} onSearch={setSearch} placeholder="Search by name or realm" />
          ) : undefined
        }
      />

      <LoadState loading={api.loading} error={api.error} onRetry={api.reload}>
        {!membershipsAvailable && (
          <GoabCallout type="important">
            Your tenant memberships couldn't be loaded, so tenants you belong to may be missing. Sign out and sign in
            again to retry.
          </GoabCallout>
        )}

        {membershipsAvailable && tenants.length === 0 ? (
          <EmptyState
            icon="business"
            heading={platformUser ? 'No tenants found' : "You aren't a member of any tenant yet"}
            description={platformUser ? undefined : 'A tenant appears here after you first sign in to it.'}
          />
        ) : (
          tenants.length > 0 && (
            <>
              {platformUser && (
                <div className="tenants-ownership">
                  <GoabButtonGroup alignment="start" gap="compact">
                    <GoabButton
                      type={ownership === 'mine' ? 'primary' : 'secondary'}
                      size="compact"
                      leadingIcon="person"
                      onClick={() => selectOwnership('mine')}
                    >
                      {`My Tenants (${myTenants.length})`}
                    </GoabButton>
                    <GoabButton
                      type={ownership === 'other' ? 'primary' : 'secondary'}
                      size="compact"
                      leadingIcon="business"
                      onClick={() => selectOwnership('other')}
                    >
                      {`Other Tenants (${otherTenants.length})`}
                    </GoabButton>
                  </GoabButtonGroup>
                </div>
              )}
              <GoabTabs
                key={ownership}
                navigation="none"
                initialTab={activeTab}
                onChange={(detail: GoabTabsOnChangeDetail) => setActiveTab(detail.tab)}
              >
                {LIFECYCLES.map(({ id, label }, index) => {
                  const rows = group.filter((t) => lifecycleOf(t) === id && matchSearch(t));
                  return (
                    <GoabTab key={id} heading={`${label} (${countOf(id, group)})`}>
                      {activeTab !== index + 1 ? null : rows.length === 0 ? (
                        <EmptyState icon="business" heading={emptyHeading(ownership, id, search)} />
                      ) : (
                        <TenantsTable tenants={rows} showMembership={ownership === 'mine'} />
                      )}
                    </GoabTab>
                  );
                })}
              </GoabTabs>
            </>
          )
        )}
      </LoadState>
    </div>
  );
}
