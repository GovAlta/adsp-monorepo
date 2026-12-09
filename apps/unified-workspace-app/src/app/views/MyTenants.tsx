import { useEffect, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabContainer,
  GoabDetails,
  GoabTab,
  GoabTabs,
  GoabText,
} from '@abgov/react-components';
import type { GoabTabsOnChangeDetail } from '@abgov/ui-components-common';
import { isPlatformUser } from '../access';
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
  const [services, setServices] = useState<{ inUse: string[]; unchecked: string[] }>();

  useEffect(() => {
    let active = true;
    getServicesInUse(tenantId).then((result) => active && setServices(result));
    return () => {
      active = false;
    };
  }, [tenantId]);

  if (!services) return null;
  const { inUse, unchecked } = services;
  return (
    <div className="tenant-services">
      {inUse.length > 0 && (
        <div className="chip-row">
          {inUse.map((name) => (
            <GoabBadge key={name} type="information" emphasis="subtle" content={name} />
          ))}
        </div>
      )}
      {inUse.length === 0 && unchecked.length === 0 && (
        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
          No services in use yet
        </GoabText>
      )}
      {unchecked.length > 0 && (
        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
          {`Your access in this tenant can't check: ${unchecked.join(', ')}`}
        </GoabText>
      )}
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

function TenantListItem({ tenant, showRoles }: { tenant: TenantRow; showRoles: boolean }) {
  return (
    <GoabContainer type="non-interactive" padding="compact">
      <div className="tenants-list__item">
        <div className="tenants-list__header">
          <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
            {tenant.name}
          </GoabText>
          <StatusBadge status={tenant.status} />
        </div>
        <div className="tenants-list__fields">
          <div className="tenants-list__field">
            <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
              Realm ID
            </GoabText>
            <GoabText tag="span" size="body-s" mt="none" mb="none">
              {tenant.realm}
            </GoabText>
          </div>
          {showRoles && (
            <div className="tenants-list__field">
              <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                Your Role
              </GoabText>
              <strong>{roleLabel(tenant.roles ?? [])}</strong>
            </div>
          )}
        </div>
        <div className="tenants-list__actions">
          <OpenButton realm={tenant.realm} />
        </div>
      </div>
      {showRoles && <TenantConnection tenantId={tenant.id} />}
      {showRoles && <TenantRoleDetails roles={tenant.roles ?? []} />}
    </GoabContainer>
  );
}

function TenantsList({ tenants, showRoles }: { tenants: TenantRow[]; showRoles: boolean }) {
  return (
    <div className="tenants-list">
      {tenants.map((t) => (
        <TenantListItem key={t.id} tenant={t} showRoles={showRoles} />
      ))}
    </div>
  );
}

export function MyTenants({ session }: MyTenantsProps) {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState(1);
  const platformUser = isPlatformUser(session);
  const api = useApi<{ tenants?: TenantRow[]; membershipsAvailable?: boolean }>('/api/tenants?pageSize=1000');
  const tenants = api.data?.tenants ?? [];
  const membershipsAvailable = api.data?.membershipsAvailable !== false;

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
  const totalActive = tenants.filter((t) => {
    const s = (t.status || '').toLowerCase().trim();
    return s === 'active' || s === '';
  }).length;
  const totalInactive = tenants.length - totalActive;
  const myTenants = activeTenants.filter((t) => t.roles);
  const otherTenants = activeTenants.filter((t) => !t.roles);

  return (
    <div className="page">
      <PageHeader
        title="My Tenants"
        description={
          api.loading ? 'Loading…' : `${tenants.length} tenants · ${totalActive} active · ${totalInactive} inactive`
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
            <GoabTabs
              navigation="none"
              initialTab={activeTab}
              onChange={(detail: GoabTabsOnChangeDetail) => setActiveTab(detail.tab)}
            >
              <GoabTab heading={`Active (${totalActive})`}>
                {myTenants.length === 0 ? (
                  <EmptyState
                    icon="business"
                    heading={search ? `No tenants match "${search}"` : "You aren't a member of any active tenant"}
                  />
                ) : (
                  <TenantsList tenants={myTenants} showRoles />
                )}

                {platformUser && otherTenants.length > 0 && (
                  <section className="tenants-other">
                    <div className="section-header">
                      <GoabText tag="h2" size="heading-s" mt="none" mb="none">
                        Other Tenants
                      </GoabText>
                      <GoabBadge type="information" content={String(otherTenants.length)} />
                    </div>
                    <TenantsList tenants={otherTenants} showRoles={false} />
                  </section>
                )}
              </GoabTab>
              <GoabTab heading={`Inactive (${totalInactive})`}>
                {inactiveTenants.length === 0 ? (
                  <EmptyState
                    icon="business"
                    heading={search ? `No inactive tenants match "${search}"` : 'No inactive tenants found'}
                  />
                ) : (
                  <TenantsList tenants={inactiveTenants} showRoles={false} />
                )}
              </GoabTab>
            </GoabTabs>
          )
        )}
      </LoadState>
    </div>
  );
}
