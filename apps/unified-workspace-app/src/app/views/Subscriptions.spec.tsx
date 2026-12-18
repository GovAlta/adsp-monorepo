import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLinks } from '../links';
import { tenantFetch } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { Subscriptions } from './Subscriptions';

jest.mock('../links');
jest.mock('../tokenHandler');
jest.mock('../TenantConnectionsContext');

const nonAdminSession = { platformRole: 'none' } as SessionResponse;
const adminSession = { platformRole: 'admin' } as SessionResponse;

const tenants = [
  { id: 'urn:t1', name: 'Health Link Alberta', realm: 'realm-health', roles: ['tenant-admin'] },
  { id: 'urn:t2', name: 'Land Titles', realm: 'realm-land', roles: ['tenant-admin'] },
];

const subscriberResponses: Record<string, { id: string; subscriptions: unknown[] }> = {
  'urn:t1': {
    id: '2ef492af-0a16-470b-9ea5-c8bfa7b08a7c',
    subscriptions: [
      { typeId: 'form-status', type: { name: 'Form status updates', channels: ['email'] } },
      { typeId: 'health-check', type: { name: 'Application health check change', channels: ['email', 'sms'] } },
    ],
  },
  'urn:t2': {
    id: 'a1c3e9f0-7b2d-4e5f-9a1b-2c3d4e5f6a7b',
    subscriptions: [{ typeId: 'payment', type: { name: 'Payment received', channels: ['slack'] } }],
  },
};

const typeResponses: Record<string, Array<{ id: string; name: string; channels: string[] }>> = {
  'urn:t1': [
    { id: 'form-status', name: 'Form status updates', channels: ['email'] },
    { id: 'health-check', name: 'Application health check change', channels: ['email', 'sms'] },
    { id: 'client-secret', name: 'Client secret rotation', channels: ['email'] },
  ],
  'urn:t2': [{ id: 'payment', name: 'Payment received', channels: ['slack'] }],
};

interface RenderOptions {
  session?: SessionResponse;
  membershipsAvailable?: boolean;
  memberTenants?: typeof tenants;
  states?: Record<string, string>;
  responses?: typeof subscriberResponses;
  types?: typeof typeResponses;
  statuses?: Record<string, number>;
  typeStatuses?: Record<string, number>;
  allTypes?: Record<string, Array<{ id: string; name: string; channels: string[] }>>;
  allTypeStatuses?: Record<string, number>;
}

const renderSubscriptions = async ({
  session = nonAdminSession,
  membershipsAvailable = true,
  memberTenants = tenants,
  states = { 'urn:t1': 'connected', 'urn:t2': 'connected' },
  responses = subscriberResponses,
  types = typeResponses,
  statuses = {},
  typeStatuses = statuses,
  allTypes = {},
  allTypeStatuses = {},
}: RenderOptions = {}) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ tenants: memberTenants, membershipsAvailable }),
  }) as unknown as typeof fetch;

  jest.mocked(useTenantConnections).mockReturnValue({ states, ready: true, connect: jest.fn(), connectAll: jest.fn() });

  jest.mocked(tenantFetch).mockImplementation(async (tenantId: string, _target: string, path: string) => {
    if (tenantId === 'core') {
      const targetTenantId = decodeURIComponent(path.match(/tenantId=([^&]+)/)?.[1] ?? '');
      const status = allTypeStatuses[targetTenantId] ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => allTypes[targetTenantId] ?? [],
      } as unknown as Response;
    }

    const isTypesPath = path.startsWith('/subscription/v1/types');
    const status = (isTypesPath ? typeStatuses : statuses)[tenantId] ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () =>
        isTypesPath ? (types[tenantId] ?? []) : (responses[tenantId] ?? { id: tenantId, subscriptions: [] }),
    } as unknown as Response;
  });

  const view = render(<Subscriptions session={session} />);
  await waitFor(() => {
    const tab = tabPanel(view.container, 0);
    // No tab yet means either the outer page skeleton (tenantsApi.loading) or the membership-unavailable callout;
    // only the former should still be waited on.
    expect(tab ? tab.querySelector('goa-skeleton') : view.container.querySelector('goa-skeleton')).toBeNull();
  });
  return view;
};

const tabPanel = (container: HTMLElement, index: number) => container.querySelectorAll('goa-tab')[index] as HTMLElement;
const allSubscriptionsTab = (container: HTMLElement) => within(tabPanel(container, 0));
const byTenantTab = (container: HTMLElement) => within(tabPanel(container, 1));
const allTypesTab = (container: HTMLElement) => within(tabPanel(container, 2));

// Switching tabs lazily fetches that tab's data, so wait for its own skeleton to clear before asserting on it.
const goToTab = async (container: HTMLElement, tab: number, panelIndex: number) => {
  fireEvent(container.querySelector('goa-tabs') as Element, new CustomEvent('_change', { detail: { tab } }));
  await waitFor(() => expect(tabPanel(container, panelIndex).querySelector('goa-skeleton')).toBeNull());
};

describe('Subscriptions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: null,
      subscriberAppUrl: 'https://subscriber.example.ca',
      formAdminUrl: null,
      formAppUrl: null,
      groups: [],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('lists every subscription with its tenant, type name and type ID', async () => {
    const { container } = await renderSubscriptions();
    const tab = allSubscriptionsTab(container);

    expect(tab.getAllByText('Health Link Alberta').length).toBe(2);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.getByText('Form status updates')).toBeTruthy();
    expect(tab.getByText('form-status')).toBeTruthy();
    expect(tab.getByText('Payment received')).toBeTruthy();
    expect(tab.getByText('payment')).toBeTruthy();
  });

  test('shows the realm ID under the tenant name', async () => {
    const { container } = await renderSubscriptions();

    expect(allSubscriptionsTab(container).getAllByText('realm-health').length).toBe(2);
    expect(allSubscriptionsTab(container).getByText('realm-land')).toBeTruthy();
  });

  test('shows Total Subscriptions, Tenants and Channels stats for the My Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();
    const badges = Array.from(tabPanel(container, 0).querySelectorAll('.stat-summary goa-badge')).map((badge) =>
      badge.getAttribute('content'),
    );

    expect(badges).toEqual(['3 Total Subscriptions', '2 Tenants', '3 Channels Used']);
  });

  test('shows every subscription as active in the My Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();

    const badges = Array.from(tabPanel(container, 0).querySelectorAll('goa-badge[content="active"]'));
    expect(badges.length).toBe(3);
  });

  test('shows the channels for each subscription', async () => {
    const { container } = await renderSubscriptions();

    const badges = Array.from(tabPanel(container, 0).querySelectorAll('goa-badge'));
    expect(badges.map((badge) => badge.getAttribute('content'))).toEqual(
      expect.arrayContaining(['email', 'sms', 'slack']),
    );
  });

  test('only reads tenants the caller is connected to', async () => {
    await renderSubscriptions({ states: { 'urn:t1': 'connected', 'urn:t2': 'failed' } });

    expect(tenantFetch).toHaveBeenCalledWith(
      'urn:t1',
      'notification-service',
      '/subscription/v1/subscribers/my-subscriber?includeSubscriptions=true',
    );
    expect(tenantFetch).not.toHaveBeenCalledWith('urn:t2', expect.anything(), expect.anything());
  });

  test('opens the tenant subscriptions page in the subscriber app when Manage is clicked', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const { container } = await renderSubscriptions();

    fireEvent(allSubscriptionsTab(container).getAllByText('Manage')[0], new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://subscriber.example.ca/subscriptions/realm-health',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('hides the Manage button when the subscriber app URL is unknown', async () => {
    jest.mocked(useLinks).mockReturnValue({
      environment: null,
      tenantAdminUrl: null,
      subscriberAppUrl: null,
      formAdminUrl: null,
      formAppUrl: null,
      groups: [],
    });
    const { container } = await renderSubscriptions();

    expect(container.querySelector('goa-button')).toBeNull();
  });

  test('filters by tenant or subscription type', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      tabPanel(container, 0).querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'land titles' } }),
    );

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });

  test('narrows the list to one tenant from the tenant dropdown', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      tabPanel(container, 0).querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'all-subscriptions-filter', value: 'urn:t2' } }),
    );

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });

  test('shows a message when no subscription matches the search', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      tabPanel(container, 0).querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'no such tenant' } }),
    );

    expect(allSubscriptionsTab(container).getByText('No subscriptions match "no such tenant"')).toBeTruthy();
  });

  test('keeps the search box and tenant dropdown visible when a search matches nothing', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      tabPanel(container, 0).querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'no such tenant' } }),
    );

    const tab = tabPanel(container, 0);
    expect(tab.querySelector('goa-input')).not.toBeNull();
    expect(tab.querySelector('goa-dropdown')).not.toBeNull();
  });

  test('says there are no subscriptions for the tenant, not that an empty search matched nothing', async () => {
    const { container } = await renderSubscriptions({
      responses: {
        'urn:t1': { id: 'sub-1', subscriptions: [] },
        'urn:t2': subscriberResponses['urn:t2'],
      },
    });

    fireEvent(
      tabPanel(container, 0).querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'all-subscriptions-filter', value: 'urn:t1' } }),
    );

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText('No subscriptions for this tenant')).toBeTruthy();
    expect(tab.queryByText(/No subscriptions match/)).toBeNull();
  });

  test('says there are no subscriptions, not that the search found nothing', async () => {
    const { container } = await renderSubscriptions({
      responses: {
        'urn:t1': { id: 'sub-1', subscriptions: [] },
        'urn:t2': { id: 'sub-2', subscriptions: [] },
      },
    });

    expect(allSubscriptionsTab(container).getByText('You have no active subscriptions')).toBeTruthy();
  });

  test('says the user has no access, not that there are no subscriptions, when they belong to no tenant', async () => {
    const { container } = await renderSubscriptions({ memberTenants: [], states: {} });

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText("You don't have access to Subscriptions")).toBeTruthy();
    expect(tab.queryByText('You have no active subscriptions')).toBeNull();
  });

  test('says the user has no access in the All Subscriptions tab when they belong to no tenant', async () => {
    const { container } = await renderSubscriptions({ memberTenants: [], states: {} });
    await goToTab(container, 2, 1);

    const tab = byTenantTab(container);
    expect(tab.getByText("You don't have access to Subscriptions")).toBeTruthy();
    expect(tab.queryByText('No subscription types available')).toBeNull();
  });

  test('warns when tenant memberships are unavailable, instead of saying there are no subscriptions', async () => {
    await renderSubscriptions({ membershipsAvailable: false, memberTenants: [], states: {} });

    expect(screen.getByText(/tenant memberships couldn't be loaded/)).toBeTruthy();
    expect(screen.queryByText('You have no active subscriptions')).toBeNull();
  });

  test('treats a 404 for a tenant as no subscriptions there, not a failure', async () => {
    const { container } = await renderSubscriptions({ statuses: { 'urn:t1': 404 } });
    const tab = allSubscriptionsTab(container);

    expect(tab.queryByText('Health Link Alberta')).toBeNull();
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText(/Couldn't load subscriptions/)).toBeNull();
  });

  test('shows a failure callout when a tenant request fails with a non-404 status', async () => {
    const { container } = await renderSubscriptions({ statuses: { 'urn:t1': 500 } });

    expect(allSubscriptionsTab(container).getByText("Couldn't load subscriptions for 1 tenant.")).toBeTruthy();
    expect(allSubscriptionsTab(container).getByText('Land Titles')).toBeTruthy();
  });

  test('shows a failure callout for every failed tenant in a mix of success, 404 and failure', async () => {
    const { container } = await renderSubscriptions({
      memberTenants: [...tenants, { id: 'urn:t3', name: 'Third', realm: 'realm-third', roles: ['tenant-admin'] }],
      states: { 'urn:t1': 'connected', 'urn:t2': 'connected', 'urn:t3': 'connected' },
      statuses: { 'urn:t2': 404, 'urn:t3': 500 },
      types: { ...typeResponses, 'urn:t3': [] },
    });
    const tab = allSubscriptionsTab(container);

    expect(tab.getByText("Couldn't load subscriptions for 1 tenant.")).toBeTruthy();
    expect(tab.getAllByText('Health Link Alberta').length).toBe(2);
    expect(tab.queryByText('Land Titles')).toBeNull();
  });

  test('shows the My Subscriptions and All Subscriptions tabs', async () => {
    const { container } = await renderSubscriptions();

    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
      'My Subscriptions',
      'All Subscriptions',
    ]);
  });

  test('hides the Manage column in the All Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);

    expect(tabPanel(container, 1).querySelector('goa-button')).toBeNull();
  });

  test('lists every available subscription type for each tenant in the All Subscriptions tab, not just ones subscribed to', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);
    const tab = byTenantTab(container);

    expect(tab.getByText('Form status updates')).toBeTruthy();
    expect(tab.getByText('Application health check change')).toBeTruthy();
    expect(tab.getByText('Client secret rotation')).toBeTruthy();
    expect(tab.getByText('client-secret')).toBeTruthy();
    expect(tab.getByText('Payment received')).toBeTruthy();
  });

  test('marks a subscribed type as active and an unsubscribed type as inactive in the All Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);
    const tab = byTenantTab(container);

    const formStatusRow = tab.getByText('Form status updates').closest('tr') as HTMLElement;
    const clientSecretRow = tab.getByText('Client secret rotation').closest('tr') as HTMLElement;
    const statusOf = (row: HTMLElement) =>
      row.querySelectorAll('td')[4].querySelector('goa-badge')?.getAttribute('content');

    expect(statusOf(formStatusRow)).toBe('active');
    expect(statusOf(clientSecretRow)).toBe('inactive');
  });

  test('shows Total Types, Active and Inactive stats for the All Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);
    const badges = Array.from(tabPanel(container, 1).querySelectorAll('.stat-summary goa-badge')).map((badge) =>
      badge.getAttribute('content'),
    );

    expect(badges).toEqual(['4 Total Types', '3 Active', '1 Inactive']);
  });

  test('lists every tenant the caller belongs to in the All Subscriptions dropdown, including ones not connected', async () => {
    const { container } = await renderSubscriptions({
      memberTenants: [
        ...tenants,
        { id: 'urn:t3', name: 'Access Service', realm: 'realm-access', roles: ['tenant-admin'] },
      ],
      states: { 'urn:t1': 'connected', 'urn:t2': 'connected' },
    });
    await goToTab(container, 2, 1);

    const values = Array.from(tabPanel(container, 1).querySelectorAll('goa-dropdown-item')).map((item) =>
      item.getAttribute('value'),
    );
    expect(values).toEqual(expect.arrayContaining(['all', 'urn:t1', 'urn:t2', 'urn:t3']));
  });

  test('narrows the All Subscriptions tab to one tenant from the tenant dropdown', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);

    fireEvent(
      tabPanel(container, 1).querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'by-tenant-filter', value: 'urn:t2' } }),
    );

    const tab = byTenantTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });

  test('filters the All Subscriptions tab by type ID as well as name', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);

    fireEvent(
      tabPanel(container, 1).querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'client-secret' } }),
    );

    const tab = byTenantTab(container);
    expect(tab.getByText('Client secret rotation')).toBeTruthy();
    expect(tab.queryByText('Payment received')).toBeNull();
  });

  test('shows a failure callout scoped to the All Subscriptions tab when a type fetch fails', async () => {
    const { container } = await renderSubscriptions({ typeStatuses: { 'urn:t1': 500 }, statuses: {} });
    await goToTab(container, 2, 1);

    expect(byTenantTab(container).getByText("Couldn't load subscription types for 1 tenant.")).toBeTruthy();
    expect(allSubscriptionsTab(container).queryByText(/Couldn't load subscriptions/)).toBeNull();
  });

  test('shows a message when no subscription type matches the search in the All Subscriptions tab', async () => {
    const { container } = await renderSubscriptions();
    await goToTab(container, 2, 1);

    fireEvent(
      tabPanel(container, 1).querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'no such type' } }),
    );

    expect(byTenantTab(container).getByText('No subscription types match "no such type"')).toBeTruthy();
  });

  test('says there are no subscription types for the tenant, not that an empty search matched nothing', async () => {
    const { container } = await renderSubscriptions({
      types: { ...typeResponses, 'urn:t1': [] },
    });
    await goToTab(container, 2, 1);

    fireEvent(
      tabPanel(container, 1).querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'by-tenant-filter', value: 'urn:t1' } }),
    );

    const tab = byTenantTab(container);
    expect(tab.getByText('No subscription types available for this tenant')).toBeTruthy();
    expect(tab.queryByText(/No subscription types match/)).toBeNull();
  });

  test('hides the All Notification Types tab for a non-platform user', async () => {
    const { container } = await renderSubscriptions();

    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).not.toContain(
      'All Notification Types',
    );
  });

  test('titles the page Subscriptions for a non-platform user', async () => {
    await renderSubscriptions();

    expect(screen.getByText('Subscriptions')).toBeTruthy();
    expect(screen.queryByText('Subscriptions & Notifications')).toBeNull();
  });

  test('titles the page Subscriptions & Notifications for a platform admin', async () => {
    await renderSubscriptions({ session: adminSession });

    expect(screen.getByText('Subscriptions & Notifications')).toBeTruthy();
  });

  test('shows the All Notification Types tab for a platform admin', async () => {
    const { container } = await renderSubscriptions({ session: adminSession });

    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
      'My Subscriptions',
      'All Subscriptions',
      'All Notification Types',
    ]);
  });

  test('lists notification types for every tenant, including ones the admin is not a member of', async () => {
    const { container } = await renderSubscriptions({
      session: adminSession,
      memberTenants: [...tenants, { id: 'urn:t3', name: 'Access Service', realm: 'realm-access', roles: null }],
      allTypes: {
        'urn:t1': [{ id: 'health-check', name: 'Application health check', channels: ['email'] }],
        'urn:t3': [{ id: 'custom-type', name: 'Custom Access Notice', channels: ['sms'] }],
      },
    });
    await goToTab(container, 3, 2);

    const tab = allTypesTab(container);
    expect(tab.getByText('Application health check')).toBeTruthy();
    expect(tab.getByText('Custom Access Notice')).toBeTruthy();
    expect(tab.getByText('Access Service')).toBeTruthy();
  });

  test('marks a type shared by most tenants as Core and one held by a single tenant as Custom', async () => {
    const { container } = await renderSubscriptions({
      session: adminSession,
      memberTenants: [...tenants, { id: 'urn:t3', name: 'Access Service', realm: 'realm-access', roles: null }],
      allTypes: {
        'urn:t1': [
          { id: 'health-check', name: 'Application health check', channels: ['email'] },
          { id: 'custom-type', name: 'Custom Type', channels: ['email'] },
        ],
        'urn:t2': [{ id: 'health-check', name: 'Application health check', channels: ['email'] }],
        'urn:t3': [{ id: 'health-check', name: 'Application health check', channels: ['email'] }],
      },
    });
    await goToTab(container, 3, 2);

    const tab = allTypesTab(container);
    const coreRows = tab.getAllByText('Application health check').map((el) => el.closest('tr') as HTMLElement);
    const customRow = tab.getByText('Custom Type').closest('tr') as HTMLElement;
    const categoryOf = (row: HTMLElement) =>
      row.querySelectorAll('td')[4].querySelector('goa-badge')?.getAttribute('content');
    expect(coreRows.every((row) => categoryOf(row) === 'core')).toBe(true);
    expect(categoryOf(customRow)).toBe('custom');
  });

  test('shows a failure callout scoped to the All Notification Types tab when a tenant fetch fails', async () => {
    const { container } = await renderSubscriptions({
      session: adminSession,
      allTypeStatuses: { 'urn:t1': 500 },
    });
    await goToTab(container, 3, 2);

    expect(allTypesTab(container).getByText("Couldn't load notification types for 1 tenant.")).toBeTruthy();
  });
});
