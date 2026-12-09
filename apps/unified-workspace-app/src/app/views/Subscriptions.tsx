import { useEffect, useMemo, useState } from 'react';
import { GoabBadge, GoabButton, GoabCallout, GoabDropdown, GoabDropdownItem } from '@abgov/react-components';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { useLinks } from '../links';
import { fetchPerTenant, type TenantFailure } from '../tenantFetchAll';
import { useTenantConnections } from '../TenantConnectionsContext';
import { useApi } from '../useApi';

const ALL_TENANTS = 'all';

interface Subscription {
  tenantId: string;
  tenantName: string;
  typeName: string;
  channels: string[];
  subscriberId: string;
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
        typeName: subscription.type?.name ?? subscription.typeId,
        channels: subscription.type?.channels ?? [],
        subscriberId: details.id,
      }));
    },
  );
}

function ManageSubscriptionButton({ subscriberId }: { subscriberId: string }) {
  const { subscriberAppUrl } = useLinks();
  if (!subscriberAppUrl) return null;

  const href = `${subscriberAppUrl}/${subscriberId}`;
  return (
    <GoabButton size="compact" trailingIcon="open" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}>
      Manage
    </GoabButton>
  );
}

function SubscriptionsTable({ subscriptions }: { subscriptions: Subscription[] }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <th>Tenant</th>
          <th>Type Name</th>
          <th>Channels</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {subscriptions.map((subscription) => (
          <tr key={`${subscription.subscriberId}:${subscription.typeName}`}>
            <td>{subscription.tenantName}</td>
            <td>{subscription.typeName}</td>
            <td>
              <div className="chip-row">
                {subscription.channels.map((channel) => (
                  <GoabBadge key={channel} type="information" emphasis="subtle" content={channel} />
                ))}
              </div>
            </td>
            <td>
              <ManageSubscriptionButton subscriberId={subscription.subscriberId} />
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

export function Subscriptions() {
  const [search, setSearch] = useState('');
  const [tenantFilter, setTenantFilter] = useState(ALL_TENANTS);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [failures, setFailures] = useState<TenantFailure[]>([]);
  const [loadingSubscriptions, setLoadingSubscriptions] = useState(true);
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

  const loading = tenantsApi.loading || loadingSubscriptions;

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

  return (
    <div className="page">
      <PageHeader
        title="Subscriptions"
        description={loading ? 'Loading…' : `${subscriptions.length} subscriptions across ${tenantCount} tenants`}
        actions={
          subscriptions.length > 0 ? (
            <FilterBar search={search} onSearch={setSearch} placeholder="Search by tenant or subscription type">
              <GoabDropdown
                name="tenant"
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
          ) : undefined
        }
      />

      <LoadState loading={loading} error={tenantsApi.error} onRetry={tenantsApi.reload}>
        {!membershipsAvailable && (
          <GoabCallout type="important">
            Your tenant memberships couldn't be loaded, so subscriptions in tenants you belong to may be missing. Sign
            out and sign in again to retry.
          </GoabCallout>
        )}

        {failures.length > 0 && (
          <GoabCallout type="important">
            Couldn't load subscriptions for {failures.length} tenant{failures.length === 1 ? '' : 's'}.
          </GoabCallout>
        )}

        {membershipsAvailable && subscriptions.length === 0 ? (
          <EmptyState
            icon="notifications"
            heading="You have no active subscriptions"
            description="Subscriptions you create in a tenant appear here."
          />
        ) : (
          subscriptions.length > 0 &&
          (filtered.length === 0 ? (
            <EmptyState icon="notifications" heading={`No subscriptions match "${search}"`} />
          ) : (
            <SubscriptionsTable subscriptions={filtered} />
          ))
        )}
      </LoadState>
    </div>
  );
}
