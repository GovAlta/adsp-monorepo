import { useEffect, useMemo, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabDropdown,
  GoabDropdownItem,
  GoabTab,
  GoabTabs,
  GoabText,
} from '@abgov/react-components';
import type { GoabBadgeType, GoabTabsOnChangeDetail } from '@abgov/ui-components-common';
import { isPlatformUser } from '../access';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useLinks } from '../links';
import { fetchPerTenant, type TenantFailure } from '../tenantFetchAll';
import { tenantFetch } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

const ALL_TENANTS = 'all';
const CATEGORY_TYPES: Record<string, GoabBadgeType> = { core: 'information', custom: 'archived' };

interface Subscription {
  tenantId: string;
  tenantName: string;
  realm: string;
  typeId: string;
  typeName: string;
  channels: string[];
  subscriberId: string;
}

interface TenantTypeRow {
  tenantId: string;
  tenantName: string;
  realm: string;
  typeId: string;
  typeName: string;
  channels: string[];
  status: 'active' | 'inactive';
  subscriberId?: string;
}

interface SubscriptionRow {
  key: string;
  tenantName: string;
  realm?: string;
  typeId: string;
  typeName: string;
  channels: string[];
  status: 'active' | 'inactive';
  subscriberId?: string;
}

interface MemberTenant {
  id: string;
  name: string;
  realm: string;
  roles: string[] | null;
}

interface SubscriberDetails {
  id: string;
  subscriptions?: Array<{ typeId: string; type?: { name?: string; channels?: string[] } }>;
}

interface NotificationTypeDefinition {
  id: string;
  name: string;
  description?: string;
  channels?: string[];
}

interface AllTenantTypeRow {
  tenantId: string;
  tenantName: string;
  realm: string;
  typeId: string;
  typeName: string;
  description?: string;
  channels: string[];
  category: 'core' | 'custom';
}

async function getTenantSubscriptions(
  tenant: MemberTenant,
): Promise<{ results: Subscription[]; failures: TenantFailure[] }> {
  return fetchPerTenant(
    [tenant],
    'notification-service',
    '/subscription/v1/subscribers/my-subscriber?includeSubscriptions=true',
    async (res) => {
      const details: SubscriberDetails = await res.json();
      return (details.subscriptions ?? []).map((subscription) => ({
        tenantId: tenant.id,
        tenantName: tenant.name,
        realm: tenant.realm,
        typeId: subscription.typeId,
        typeName: subscription.type?.name ?? subscription.typeId,
        channels: subscription.type?.channels ?? [],
        subscriberId: details.id,
      }));
    },
  );
}

async function getTenantTypeRows(
  tenant: MemberTenant,
): Promise<{ results: TenantTypeRow[]; failures: TenantFailure[] }> {
  const [types, subscriber] = await Promise.all([
    fetchPerTenant([tenant], 'notification-service', '/subscription/v1/types', async (res) => {
      const definitions: NotificationTypeDefinition[] = await res.json();
      return definitions;
    }),
    fetchPerTenant(
      [tenant],
      'notification-service',
      '/subscription/v1/subscribers/my-subscriber?includeSubscriptions=true',
      async (res) => [(await res.json()) as SubscriberDetails],
    ),
  ]);

  const subscriberDetails = subscriber.results[0];
  const subscribedTypeIds = new Set((subscriberDetails?.subscriptions ?? []).map((s) => s.typeId));

  const results: TenantTypeRow[] = types.results.map((type) => ({
    tenantId: tenant.id,
    tenantName: tenant.name,
    realm: tenant.realm,
    typeId: type.id,
    typeName: type.name,
    channels: type.channels ?? [],
    status: subscribedTypeIds.has(type.id) ? 'active' : 'inactive',
    subscriberId: subscriberDetails?.id,
  }));

  const failures = new Map<string, TenantFailure>();
  for (const failure of [...types.failures, ...subscriber.failures]) {
    failures.set(failure.tenantId, failure);
  }
  return { results, failures: Array.from(failures.values()) };
}

// Every tenant, not just ones the platform admin belongs to, read with the admin's own core token. A type ID shared
// by most tenants is a platform-wide (core) definition every tenant inherits; one held by few tenants is custom -
// this avoids needing the notification-service admin role that reading core definitions directly would require.
async function getAllTenantTypeRows(
  tenants: Array<{ id: string; name: string; realm: string }>,
): Promise<{ results: AllTenantTypeRow[]; failures: TenantFailure[] }> {
  const outcomes = await Promise.all(
    tenants.map(async (tenant): Promise<{ results: Omit<AllTenantTypeRow, 'category'>[]; failure?: TenantFailure }> => {
      try {
        const res = await tenantFetch(
          'core',
          'notification-service',
          `/subscription/v1/types?tenantId=${encodeURIComponent(tenant.id)}`,
        );
        if (res.status === 404) return { results: [] };
        if (!res.ok) {
          return { results: [], failure: { tenantId: tenant.id, tenantName: tenant.name, status: res.status } };
        }
        const types: NotificationTypeDefinition[] = await res.json();
        return {
          results: types.map((type) => ({
            tenantId: tenant.id,
            tenantName: tenant.name,
            realm: tenant.realm,
            typeId: type.id,
            typeName: type.name,
            description: type.description,
            channels: type.channels ?? [],
          })),
        };
      } catch {
        return { results: [], failure: { tenantId: tenant.id, tenantName: tenant.name, status: 'error' } };
      }
    }),
  );

  const results = outcomes.flatMap((o) => o.results);
  const tenantsWithResults = new Set(results.map((r) => r.tenantId)).size;
  const tenantCountByTypeId = new Map<string, number>();
  for (const row of results) {
    tenantCountByTypeId.set(row.typeId, (tenantCountByTypeId.get(row.typeId) ?? 0) + 1);
  }
  const majorityThreshold = Math.ceil(tenantsWithResults / 2);

  return {
    results: results.map((row) => ({
      ...row,
      category:
        tenantsWithResults > 1 && (tenantCountByTypeId.get(row.typeId) ?? 0) >= majorityThreshold ? 'core' : 'custom',
    })),
    failures: outcomes.flatMap((o) => (o.failure ? [o.failure] : [])),
  };
}

function toSubscriptionRows(subscriptions: Subscription[]): SubscriptionRow[] {
  return subscriptions.map((subscription) => ({
    key: `${subscription.subscriberId}:${subscription.typeId}`,
    tenantName: subscription.tenantName,
    realm: subscription.realm,
    typeId: subscription.typeId,
    typeName: subscription.typeName,
    channels: subscription.channels,
    status: 'active',
    subscriberId: subscription.subscriberId,
  }));
}

function toTypeRows(rows: TenantTypeRow[]): SubscriptionRow[] {
  return rows.map((row) => ({
    key: `${row.tenantId}:${row.typeId}`,
    tenantName: row.tenantName,
    realm: row.realm,
    typeId: row.typeId,
    typeName: row.typeName,
    channels: row.channels,
    status: row.status,
    subscriberId: row.subscriberId,
  }));
}

function TenantCell({ name, realm }: { name: string; realm?: string }) {
  return (
    <td>
      <div>{name}</div>
      {realm && (
        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
          {realm}
        </GoabText>
      )}
    </td>
  );
}

function ManageSubscriptionButton({ realm }: { realm?: string }) {
  const { subscriberAppUrl } = useLinks();
  if (!subscriberAppUrl || !realm) return null;

  const href = `${subscriberAppUrl}/subscriptions/${encodeURIComponent(realm)}`;
  return (
    <GoabButton size="compact" trailingIcon="open" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}>
      Manage
    </GoabButton>
  );
}

function SubscriptionsTable({ rows, showManage = true }: { rows: SubscriptionRow[]; showManage?: boolean }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <th>Tenant</th>
          <th>Type Name</th>
          <th>Type ID</th>
          <th>Channels</th>
          <th>Status</th>
          {showManage && <th></th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <TenantCell name={row.tenantName} realm={row.realm} />
            <td>{row.typeName}</td>
            <td>
              <code className="type-id">{row.typeId}</code>
            </td>
            <td>
              <div className="chip-row">
                {row.channels.map((channel) => (
                  <GoabBadge key={channel} type="information" emphasis="subtle" content={channel} />
                ))}
              </div>
            </td>
            <td>
              <StatusBadge status={row.status} />
            </td>
            {showManage && (
              <td>
                <ManageSubscriptionButton realm={row.realm} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function AllTypesTable({ rows }: { rows: AllTenantTypeRow[] }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <th>Tenant</th>
          <th>Type Name</th>
          <th>Type ID</th>
          <th>Channels</th>
          <th>Category</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.tenantId}:${row.typeId}`}>
            <TenantCell name={row.tenantName} realm={row.realm} />
            <td>
              {row.typeName}
              {row.description && (
                <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
                  {row.description}
                </GoabText>
              )}
            </td>
            <td>
              <code className="type-id">{row.typeId}</code>
            </td>
            <td>
              <div className="chip-row">
                {row.channels.map((channel) => (
                  <GoabBadge key={channel} type="information" emphasis="subtle" content={channel} />
                ))}
              </div>
            </td>
            <td>
              <GoabBadge type={CATEGORY_TYPES[row.category]} content={row.category} />
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

export function Subscriptions({ session }: { session: SessionResponse }) {
  const [search, setSearch] = useState('');
  const [tenantFilter, setTenantFilter] = useState(ALL_TENANTS);
  const [byTenantSearch, setByTenantSearch] = useState('');
  const [byTenantFilter, setByTenantFilter] = useState(ALL_TENANTS);
  const [activeTab, setActiveTab] = useState(1);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [failures, setFailures] = useState<TenantFailure[]>([]);
  const [loadingSubscriptions, setLoadingSubscriptions] = useState(true);
  const [typeRows, setTypeRows] = useState<TenantTypeRow[]>([]);
  const [typeFailures, setTypeFailures] = useState<TenantFailure[]>([]);
  const [loadingTypeRows, setLoadingTypeRows] = useState(true);
  const [allTypeSearch, setAllTypeSearch] = useState('');
  const [allTypeTenantFilter, setAllTypeTenantFilter] = useState(ALL_TENANTS);
  const [allTypeRows, setAllTypeRows] = useState<AllTenantTypeRow[]>([]);
  const [allTypeFailures, setAllTypeFailures] = useState<TenantFailure[]>([]);
  const [loadingAllTypeRows, setLoadingAllTypeRows] = useState(true);
  const tenantsApi = useApi<{ tenants?: MemberTenant[]; membershipsAvailable?: boolean }>('/api/tenants?pageSize=1000');
  const { states, ready } = useTenantConnections();
  const membershipsAvailable = tenantsApi.data?.membershipsAvailable !== false;
  const canSeeAllTypes = isPlatformUser(session);
  const allTenants = useMemo(() => tenantsApi.data?.tenants ?? [], [tenantsApi.data]);

  const memberTenants = useMemo(
    () => (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles),
    [tenantsApi.data],
  );

  useEffect(() => {
    if (tenantsApi.loading || !ready || activeTab !== 1) return;
    const connected = memberTenants.filter((tenant) => states[tenant.id] === 'connected');
    if (connected.length === 0) {
      setSubscriptions([]);
      setFailures([]);
      setLoadingSubscriptions(false);
      return;
    }
    let active = true;
    setLoadingSubscriptions(true);
    Promise.all(connected.map(getTenantSubscriptions)).then((outcomes) => {
      if (!active) return;
      setSubscriptions(outcomes.flatMap((o) => o.results));
      setFailures(outcomes.flatMap((o) => o.failures));
      setLoadingSubscriptions(false);
    });
    return () => {
      active = false;
    };
  }, [memberTenants, states, ready, tenantsApi.loading, activeTab]);

  useEffect(() => {
    if (tenantsApi.loading || !ready || activeTab !== 2) return;
    const connected = memberTenants.filter((tenant) => states[tenant.id] === 'connected');
    if (connected.length === 0) {
      setTypeRows([]);
      setTypeFailures([]);
      setLoadingTypeRows(false);
      return;
    }
    let active = true;
    setLoadingTypeRows(true);
    Promise.all(connected.map(getTenantTypeRows)).then((outcomes) => {
      if (!active) return;
      setTypeRows(outcomes.flatMap((o) => o.results));
      setTypeFailures(outcomes.flatMap((o) => o.failures));
      setLoadingTypeRows(false);
    });
    return () => {
      active = false;
    };
  }, [memberTenants, states, ready, tenantsApi.loading, activeTab]);

  useEffect(() => {
    if (tenantsApi.loading || !ready || !canSeeAllTypes || activeTab !== 3) {
      setLoadingAllTypeRows(false);
      return;
    }
    if (allTenants.length === 0) {
      setAllTypeRows([]);
      setAllTypeFailures([]);
      setLoadingAllTypeRows(false);
      return;
    }
    let active = true;
    setLoadingAllTypeRows(true);
    getAllTenantTypeRows(allTenants).then((outcome) => {
      if (!active) return;
      setAllTypeRows(outcome.results);
      setAllTypeFailures(outcome.failures);
      setLoadingAllTypeRows(false);
    });
    return () => {
      active = false;
    };
  }, [allTenants, canSeeAllTypes, ready, tenantsApi.loading, activeTab]);

  const pageLoading = tenantsApi.loading;

  const tenantOptions = Array.from(new Map(subscriptions.map((s) => [s.tenantId, s.tenantName])).entries()).sort(
    (a, b) => a[1].localeCompare(b[1]),
  );

  const matchSearch = (s: Subscription) =>
    !search ||
    s.tenantName.toLowerCase().includes(search.toLowerCase()) ||
    s.typeName.toLowerCase().includes(search.toLowerCase());

  const filtered = subscriptions.filter(
    (s) => (tenantFilter === ALL_TENANTS || s.tenantId === tenantFilter) && matchSearch(s),
  );
  const tenantCount = new Set(subscriptions.map((s) => s.tenantId)).size;
  const filteredTenantCount = new Set(filtered.map((s) => s.tenantId)).size;
  const filteredChannelCount = new Set(filtered.flatMap((s) => s.channels)).size;

  const byTenantOptions = [...memberTenants].sort((a, b) => a.name.localeCompare(b.name));

  const matchTypeSearch = (row: TenantTypeRow) =>
    !byTenantSearch ||
    row.tenantName.toLowerCase().includes(byTenantSearch.toLowerCase()) ||
    row.typeName.toLowerCase().includes(byTenantSearch.toLowerCase()) ||
    row.typeId.toLowerCase().includes(byTenantSearch.toLowerCase());

  const filteredTypeRows = typeRows.filter(
    (row) => (byTenantFilter === ALL_TENANTS || row.tenantId === byTenantFilter) && matchTypeSearch(row),
  );
  const totalTypeCount = filteredTypeRows.length;
  const activeTypeCount = filteredTypeRows.filter((row) => row.status === 'active').length;
  const inactiveTypeCount = totalTypeCount - activeTypeCount;

  const allTenantOptions = [...allTenants].sort((a, b) => a.name.localeCompare(b.name));

  const matchAllTypeSearch = (row: AllTenantTypeRow) =>
    !allTypeSearch ||
    row.tenantName.toLowerCase().includes(allTypeSearch.toLowerCase()) ||
    row.typeName.toLowerCase().includes(allTypeSearch.toLowerCase()) ||
    row.typeId.toLowerCase().includes(allTypeSearch.toLowerCase());

  const filteredAllTypeRows = allTypeRows.filter(
    (row) => (allTypeTenantFilter === ALL_TENANTS || row.tenantId === allTypeTenantFilter) && matchAllTypeSearch(row),
  );
  const totalAllTypeCount = filteredAllTypeRows.length;
  const coreAllTypeCount = filteredAllTypeRows.filter((row) => row.category === 'core').length;
  const customAllTypeCount = totalAllTypeCount - coreAllTypeCount;

  return (
    <div className="page">
      <PageHeader
        title={canSeeAllTypes ? 'Subscriptions & Notifications' : 'Subscriptions'}
        description={
          tenantsApi.loading || (activeTab === 3 && canSeeAllTypes ? loadingAllTypeRows : loadingSubscriptions)
            ? 'Loading…'
            : activeTab === 3 && canSeeAllTypes
              ? `${allTypeRows.length} notification types across ${new Set(allTypeRows.map((r) => r.tenantId)).size} tenants`
              : `${subscriptions.length} subscriptions across ${tenantCount} tenants`
        }
      />

      <LoadState loading={pageLoading} error={tenantsApi.error} onRetry={tenantsApi.reload}>
        {!membershipsAvailable ? (
          <GoabCallout type="important">
            Your tenant memberships couldn't be loaded, so subscriptions in tenants you belong to may be missing. Sign
            out and sign in again to retry.
          </GoabCallout>
        ) : (
          <GoabTabs
            navigation="none"
            initialTab={activeTab}
            onChange={(detail: GoabTabsOnChangeDetail) => setActiveTab(detail.tab)}
          >
            <GoabTab heading="My Subscriptions">
              <LoadState loading={loadingSubscriptions || !ready}>
                {failures.length > 0 && (
                  <GoabCallout type="important">
                    Couldn't load subscriptions for {failures.length} tenant{failures.length === 1 ? '' : 's'}.
                  </GoabCallout>
                )}
                {memberTenants.length === 0 ? (
                  <MissingRoleState page="Subscriptions" />
                ) : subscriptions.length === 0 ? (
                  <EmptyState
                    icon="notifications"
                    heading="You have no active subscriptions"
                    description="Subscriptions you create in a tenant appear here."
                  />
                ) : (
                  <>
                    <div className="stat-summary">
                      <GoabBadge
                        type="information"
                        emphasis="subtle"
                        content={`${filtered.length} Total Subscriptions`}
                      />
                      <GoabBadge type="information" emphasis="subtle" content={`${filteredTenantCount} Tenants`} />
                      <GoabBadge
                        type="information"
                        emphasis="subtle"
                        content={`${filteredChannelCount} Channels Used`}
                      />
                    </div>
                    <div className="tab-filter-bar">
                      <FilterBar
                        search={search}
                        onSearch={setSearch}
                        placeholder="Search by tenant or subscription type"
                      >
                        <GoabDropdown
                          name="all-subscriptions-filter"
                          ariaLabel="Filter by tenant"
                          value={tenantFilter}
                          width="14rem"
                          onChange={(detail) => setTenantFilter(detail.value ?? ALL_TENANTS)}
                        >
                          <GoabDropdownItem value={ALL_TENANTS} label={`All tenants (${tenantCount})`} />
                          {tenantOptions.map(([id, name]) => (
                            <GoabDropdownItem key={id} value={id} label={name} />
                          ))}
                        </GoabDropdown>
                      </FilterBar>
                    </div>
                    {filtered.length === 0 ? (
                      <EmptyState
                        icon="notifications"
                        heading={search ? `No subscriptions match "${search}"` : 'No subscriptions for this tenant'}
                      />
                    ) : (
                      <SubscriptionsTable rows={toSubscriptionRows(filtered)} />
                    )}
                  </>
                )}
              </LoadState>
            </GoabTab>
            <GoabTab heading="All Subscriptions">
              <LoadState loading={loadingTypeRows || !ready}>
                {typeFailures.length > 0 && (
                  <GoabCallout type="important">
                    Couldn't load subscription types for {typeFailures.length} tenant
                    {typeFailures.length === 1 ? '' : 's'}.
                  </GoabCallout>
                )}
                {memberTenants.length === 0 ? (
                  <MissingRoleState page="Subscriptions" />
                ) : (
                  <>
                    <div className="stat-summary">
                      <GoabBadge type="information" emphasis="subtle" content={`${totalTypeCount} Total Types`} />
                      <GoabBadge type="success" emphasis="subtle" content={`${activeTypeCount} Active`} />
                      <GoabBadge type="archived" emphasis="subtle" content={`${inactiveTypeCount} Inactive`} />
                    </div>
                    <div className="tab-filter-bar">
                      <FilterBar
                        search={byTenantSearch}
                        onSearch={setByTenantSearch}
                        placeholder="Search by tenant or subscription type"
                      >
                        <GoabDropdown
                          name="by-tenant-filter"
                          ariaLabel="Select a tenant"
                          value={byTenantFilter}
                          width="14rem"
                          onChange={(detail) => setByTenantFilter(detail.value ?? ALL_TENANTS)}
                        >
                          <GoabDropdownItem value={ALL_TENANTS} label={`All tenants (${memberTenants.length})`} />
                          {byTenantOptions.map((tenant) => (
                            <GoabDropdownItem key={tenant.id} value={tenant.id} label={tenant.name} />
                          ))}
                        </GoabDropdown>
                      </FilterBar>
                    </div>
                    {typeRows.length === 0 ? (
                      <EmptyState
                        icon="notifications"
                        heading="No subscription types available"
                        description="Subscription types configured for your tenants appear here."
                      />
                    ) : filteredTypeRows.length === 0 ? (
                      <EmptyState
                        icon="notifications"
                        heading={
                          byTenantSearch
                            ? `No subscription types match "${byTenantSearch}"`
                            : 'No subscription types available for this tenant'
                        }
                      />
                    ) : (
                      <SubscriptionsTable rows={toTypeRows(filteredTypeRows)} showManage={false} />
                    )}
                  </>
                )}
              </LoadState>
            </GoabTab>
            {canSeeAllTypes && (
              <GoabTab heading="All Notification Types">
                <LoadState loading={loadingAllTypeRows || !ready}>
                  {allTypeFailures.length > 0 && (
                    <GoabCallout type="important">
                      Couldn't load notification types for {allTypeFailures.length} tenant
                      {allTypeFailures.length === 1 ? '' : 's'}.
                    </GoabCallout>
                  )}
                  <div className="stat-summary">
                    <GoabBadge type="information" emphasis="subtle" content={`${totalAllTypeCount} Total Types`} />
                    <GoabBadge type={CATEGORY_TYPES['core']} emphasis="subtle" content={`${coreAllTypeCount} Core`} />
                    <GoabBadge
                      type={CATEGORY_TYPES['custom']}
                      emphasis="subtle"
                      content={`${customAllTypeCount} Custom`}
                    />
                  </div>
                  <div className="tab-filter-bar">
                    <FilterBar
                      search={allTypeSearch}
                      onSearch={setAllTypeSearch}
                      placeholder="Search by tenant or notification type"
                    >
                      <GoabDropdown
                        name="all-types-filter"
                        ariaLabel="Select a tenant"
                        value={allTypeTenantFilter}
                        width="14rem"
                        onChange={(detail) => setAllTypeTenantFilter(detail.value ?? ALL_TENANTS)}
                      >
                        <GoabDropdownItem value={ALL_TENANTS} label={`All tenants (${allTenants.length})`} />
                        {allTenantOptions.map((tenant) => (
                          <GoabDropdownItem key={tenant.id} value={tenant.id} label={tenant.name} />
                        ))}
                      </GoabDropdown>
                    </FilterBar>
                  </div>
                  {allTypeRows.length === 0 ? (
                    <EmptyState
                      icon="notifications"
                      heading="No notification types available"
                      description="Notification types configured across tenants appear here."
                    />
                  ) : filteredAllTypeRows.length === 0 ? (
                    <EmptyState
                      icon="notifications"
                      heading={
                        allTypeSearch
                          ? `No notification types match "${allTypeSearch}"`
                          : 'No notification types available for this tenant'
                      }
                    />
                  ) : (
                    <AllTypesTable rows={filteredAllTypeRows} />
                  )}
                </LoadState>
              </GoabTab>
            )}
          </GoabTabs>
        )}
      </LoadState>
    </div>
  );
}
