import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLinks } from '../links';
import { tenantFetch } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import { Subscriptions } from './Subscriptions';

jest.mock('../links');
jest.mock('../tokenHandler');
jest.mock('../TenantConnectionsContext');

const tenants = [
  { id: 'urn:t1', name: 'Health Link Alberta', roles: ['tenant-admin'] },
  { id: 'urn:t2', name: 'Land Titles', roles: ['tenant-admin'] },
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

interface RenderOptions {
  membershipsAvailable?: boolean;
  memberTenants?: typeof tenants;
  states?: Record<string, string>;
  responses?: typeof subscriberResponses;
  statuses?: Record<string, number>;
}

const renderSubscriptions = async ({
  membershipsAvailable = true,
  memberTenants = tenants,
  states = { 'urn:t1': 'connected', 'urn:t2': 'connected' },
  responses = subscriberResponses,
  statuses = {},
}: RenderOptions = {}) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ tenants: memberTenants, membershipsAvailable }),
  }) as unknown as typeof fetch;

  jest.mocked(useTenantConnections).mockReturnValue({ states, ready: true, connect: jest.fn(), connectAll: jest.fn() });

  jest.mocked(tenantFetch).mockImplementation(async (tenantId: string) => {
    const status = statuses[tenantId] ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => responses[tenantId] ?? { id: tenantId, subscriptions: [] },
    } as unknown as Response;
  });

  const view = render(<Subscriptions />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  return view;
};

const tabPanel = (container: HTMLElement, index: number) => container.querySelectorAll('goa-tab')[index] as HTMLElement;
const allSubscriptionsTab = (container: HTMLElement) => within(tabPanel(container, 0));
const byTenantTab = (container: HTMLElement) => within(tabPanel(container, 1));

describe('Subscriptions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: null,
      subscriberAppUrl: 'https://subscriber.example.ca',
      groups: [],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('lists every subscription with its tenant and type', async () => {
    const { container } = await renderSubscriptions();
    const tab = allSubscriptionsTab(container);

    expect(tab.getAllByText('Health Link Alberta').length).toBe(2);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.getByText('Form status updates')).toBeTruthy();
    expect(tab.getByText('Payment received')).toBeTruthy();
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

  test('opens the subscriber app for that subscriber when Manage is clicked', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const { container } = await renderSubscriptions();

    fireEvent(allSubscriptionsTab(container).getAllByText('Manage')[0], new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://subscriber.example.ca/2ef492af-0a16-470b-9ea5-c8bfa7b08a7c',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('hides the Manage button when the subscriber app URL is unknown', async () => {
    jest
      .mocked(useLinks)
      .mockReturnValue({ environment: null, tenantAdminUrl: null, subscriberAppUrl: null, groups: [] });
    const { container } = await renderSubscriptions();

    expect(container.querySelector('goa-button')).toBeNull();
  });

  test('filters by tenant or subscription type', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'land titles' } }),
    );

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });

  test('narrows the list to one tenant from the tenant dropdown', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      container.querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'tenant', value: 'urn:t2' } }),
    );

    const tab = allSubscriptionsTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });

  test('shows a message when no subscription matches the search', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'no such tenant' } }),
    );

    expect(screen.getByText('No subscriptions match "no such tenant"')).toBeTruthy();
  });

  test('says there are no subscriptions, not that the search found nothing', async () => {
    await renderSubscriptions({
      responses: {
        'urn:t1': { id: 'sub-1', subscriptions: [] },
        'urn:t2': { id: 'sub-2', subscriptions: [] },
      },
    });

    expect(screen.getByText('You have no active subscriptions')).toBeTruthy();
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
    expect(screen.queryByText(/Couldn't load subscriptions/)).toBeNull();
  });

  test('shows a failure callout when a tenant request fails with a non-404 status', async () => {
    const { container } = await renderSubscriptions({ statuses: { 'urn:t1': 500 } });

    expect(screen.getByText("Couldn't load subscriptions for 1 tenant.")).toBeTruthy();
    expect(allSubscriptionsTab(container).getByText('Land Titles')).toBeTruthy();
  });

  test('shows a failure callout for every failed tenant in a mix of success, 404 and failure', async () => {
    const { container } = await renderSubscriptions({
      memberTenants: [...tenants, { id: 'urn:t3', name: 'Third', roles: ['tenant-admin'] }],
      states: { 'urn:t1': 'connected', 'urn:t2': 'connected', 'urn:t3': 'connected' },
      statuses: { 'urn:t2': 404, 'urn:t3': 500 },
    });
    const tab = allSubscriptionsTab(container);

    expect(screen.getByText("Couldn't load subscriptions for 1 tenant.")).toBeTruthy();
    expect(tab.getAllByText('Health Link Alberta').length).toBe(2);
    expect(tab.queryByText('Land Titles')).toBeNull();
  });

  test('shows the By Tenant and All Subscriptions tabs', async () => {
    const { container } = await renderSubscriptions();

    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
      'All Subscriptions',
      'By Tenant',
    ]);
  });

  test('groups subscriptions under each tenant in the By Tenant tab', async () => {
    const { container } = await renderSubscriptions();
    const tab = byTenantTab(container);

    expect(tab.getByText('Health Link Alberta')).toBeTruthy();
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.getByText('Form status updates')).toBeTruthy();
    expect(tab.getByText('Application health check change')).toBeTruthy();
    expect(tab.getByText('Payment received')).toBeTruthy();
  });

  test('shows a count badge for each tenant group in the By Tenant tab', async () => {
    const { container } = await renderSubscriptions();

    const badges = Array.from(tabPanel(container, 1).querySelectorAll('goa-badge'));
    expect(badges.map((badge) => badge.getAttribute('content'))).toEqual(expect.arrayContaining(['2', '1']));
  });

  test('narrows the By Tenant tab to one tenant from the tenant dropdown', async () => {
    const { container } = await renderSubscriptions();

    fireEvent(
      container.querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'tenant', value: 'urn:t2' } }),
    );

    const tab = byTenantTab(container);
    expect(tab.getByText('Land Titles')).toBeTruthy();
    expect(tab.queryByText('Health Link Alberta')).toBeNull();
  });
});
