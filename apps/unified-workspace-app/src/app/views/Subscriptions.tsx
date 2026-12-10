import { useEffect, useMemo, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabDropdown,
  GoabDropdownItem,
  GoabGrid,
  GoabTab,
  GoabTabs,
} from '@abgov/react-components';
import type { GoabTabsOnChangeDetail } from '@abgov/ui-components-common';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { StatTile } from '../components/StatTile';
import { StatusBadge } from '../components/StatusBadge';
import { useLinks } from '../links';
import { fetchPerTenant, type TenantFailure } from '../tenantFetchAll';
import { useTenantConnections } from '../TenantConnectionsContext';
import { useApi } from '../useApi';

const ALL_TENANTS = 'all';

interface Subscription {
  tenantId: string;
  tenantName: string;
  typeId: string;
  typeName: string;
  channels: string[];
  subscriberId: string;
}

interface TenantTypeRow {
  tenantId: string;
  tenantName: string;
  typeId: string;
  typeName: string;
  channels: string[];
  status: 'active' | 'inactive';
  subscriberId?: string;
}

interface SubscriptionRow {
  key: string;
  tenantName: string;
  typeId: string;
  typeName: string;
  channels: string[];
  status: 'active' | 'inactive';
  subscriberId?: string;
}

interface MemberTenant {
  id: string;
  name: string;
  roles: string[] | null;
}

interface SubscriberDetails {
  id: string;
  subscriptions?: Array<{ typeId: string; type?: { name?: string; channels?: string[] } }>;
}

interface NotificationTypeDefinition {
  id: string;
  name: string;
  channels?: string[];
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

function toSubscriptionRows(subscriptions: Subscription[]): SubscriptionRow[] {
  return subscriptions.map((subscription) => ({
    key: `${subscription.subscriberId}:${subscription.typeId}`,
    tenantName: subscription.tenantName,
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
    typeId: row.typeId,
    typeName: row.typeName,
    channels: row.channels,
    status: row.status,
    subscriberId: row.subscriberId,
  }));
}

function ManageSubscriptionButton({ subscriberId }: { subscriberId?: string }) {
  const { subscriberAppUrl } = useLinks();
  if (!subscriberAppUrl || !subscriberId) return null;

  const href = `${subscriberAppUrl}/${subscriberId}`;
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
            <td>{row.tenantName}</td>
            <td>{row.typeName}</td>
            <td>{row.typeId}</td>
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
                <ManageSubscriptionButton subscriberId={row.subscriberId} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

export function Subscriptions() {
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
  const tenantsApi = useApi<{ tenants?: MemberTenant[]; membershipsAvailable?: boolean }>('/api/tenants?pageSize=1000');
  const { states } = useTenantConnections();
  const membershipsAvailable = tenantsApi.data?.membershipsAvailable !== false;

  const memberTenants = useMemo(
    () => (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles),
    [tenantsApi.data],
  );

  useEffect(() => {
    if (tenantsApi.loading) return;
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
  }, [memberTenants, states, tenantsApi.loading]);

  useEffect(() => {
    if (tenantsApi.loading) return;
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
  }, [memberTenants, states, tenantsApi.loading]);

  const loading = tenantsApi.loading || loadingSubscriptions || loadingTypeRows;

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

  return (
    <div className="page">
      <PageHeader
        title="Subscriptions"
        description={loading ? 'Loading…' : `${subscriptions.length} subscriptions across ${tenantCount} tenants`}
      />

      <LoadState loading={loading} error={tenantsApi.error} onRetry={tenantsApi.reload}>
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
              {failures.length > 0 && (
                <GoabCallout type="important">
                  Couldn't load subscriptions for {failures.length} tenant{failures.length === 1 ? '' : 's'}.
                </GoabCallout>
              )}
              {subscriptions.length === 0 ? (
                <EmptyState
                  icon="notifications"
                  heading="You have no active subscriptions"
                  description="Subscriptions you create in a tenant appear here."
                />
              ) : (
                <>
                  <GoabGrid minChildWidth="12rem" gap="m" mb="l">
                    <StatTile label="Total Subscriptions" value={filtered.length} />
                    <StatTile label="Tenants" value={filteredTenantCount} />
                    <StatTile label="Channels Used" value={filteredChannelCount} />
                  </GoabGrid>
                  <div className="tab-filter-bar">
                    <FilterBar search={search} onSearch={setSearch} placeholder="Search by tenant or subscription type">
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
            </GoabTab>
            <GoabTab heading="All Subscriptions">
              {typeFailures.length > 0 && (
                <GoabCallout type="important">
                  Couldn't load subscription types for {typeFailures.length} tenant
                  {typeFailures.length === 1 ? '' : 's'}.
                </GoabCallout>
              )}
              <GoabGrid minChildWidth="12rem" gap="m" mb="l">
                <StatTile label="Total Types" value={totalTypeCount} />
                <StatTile label="Active" value={activeTypeCount} />
                <StatTile label="Inactive" value={inactiveTypeCount} />
              </GoabGrid>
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
            </GoabTab>
          </GoabTabs>
        )}
      </LoadState>
    </div>
  );
}
