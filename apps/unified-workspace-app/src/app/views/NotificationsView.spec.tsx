import { render, screen, waitFor } from '@testing-library/react';
import { tenantFetch } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import { NotificationsView } from './NotificationsView';
import type { SessionResponse } from '../types';

jest.mock('../tokenHandler');
jest.mock('../TenantConnectionsContext');

const tenants = [
  { id: 'urn:t1', name: 'Health Link Alberta', realm: 'health-link', roles: ['tenant-admin'] },
  { id: 'urn:t2', name: 'Land Titles', realm: 'land-titles', roles: ['tenant-admin'] },
];

const typesByTenant: Record<string, { results: Array<{ id: string; name: string }> }> = {
  'urn:t1': { results: [{ id: 'form-status', name: 'Form status updates' }] },
  'urn:t2': { results: [{ id: 'payment', name: 'Payment received' }] },
};

const session = {} as SessionResponse;

interface RenderOptions {
  memberTenants?: typeof tenants;
  states?: Record<string, string>;
  statuses?: Record<string, number>;
}

const renderView = async ({
  memberTenants = tenants,
  states = { 'urn:t1': 'connected', 'urn:t2': 'connected' },
  statuses = {},
}: RenderOptions = {}) => {
  global.fetch = jest.fn().mockImplementation((url: string) => {
    if (url.startsWith('/api/tenants')) {
      return Promise.resolve({ ok: true, json: async () => ({ tenants: memberTenants }) });
    }
    return Promise.resolve({ ok: true, json: async () => ({ notifications: [] }) });
  }) as unknown as typeof fetch;

  jest.mocked(useTenantConnections).mockReturnValue({ states, ready: true, connect: jest.fn(), connectAll: jest.fn() });

  jest.mocked(tenantFetch).mockImplementation(async (tenantId: string) => {
    const status = statuses[tenantId] ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => typesByTenant[tenantId] ?? { results: [] },
    } as unknown as Response;
  });

  const view = render(<NotificationsView session={session} />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  return view;
};

describe('NotificationsView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('loads subscription types per connected tenant through Token Handler', async () => {
    await renderView();

    expect(tenantFetch).toHaveBeenCalledWith('urn:t1', 'notification-service', '/subscription/v1/types');
    expect(tenantFetch).toHaveBeenCalledWith('urn:t2', 'notification-service', '/subscription/v1/types');
    expect(screen.getByText('Form status updates')).toBeTruthy();
    expect(screen.getByText('Payment received')).toBeTruthy();
  });

  test('never calls the removed /api/subscriptions route', async () => {
    await renderView();

    const fetchedUrls = jest.mocked(global.fetch).mock.calls.map(([url]) => url as string);
    expect(fetchedUrls.some((url) => url.includes('/api/subscriptions'))).toBe(false);
  });

  test('only reads types for tenants the caller is connected to', async () => {
    await renderView({ states: { 'urn:t1': 'connected', 'urn:t2': 'failed' } });

    expect(tenantFetch).toHaveBeenCalledWith('urn:t1', expect.anything(), expect.anything());
    expect(tenantFetch).not.toHaveBeenCalledWith('urn:t2', expect.anything(), expect.anything());
  });

  test('shows a failure callout when a tenant fails with a non-404 status', async () => {
    await renderView({ statuses: { 'urn:t1': 500 } });

    expect(screen.getByText("Couldn't load subscription types for 1 tenant.")).toBeTruthy();
    expect(screen.getByText('Payment received')).toBeTruthy();
  });

  test('treats a 404 for a tenant as no types there, not a failure', async () => {
    await renderView({ statuses: { 'urn:t1': 404 } });

    expect(screen.queryByText(/Couldn't load subscription types/)).toBeNull();
    expect(screen.getByText('Payment received')).toBeTruthy();
  });
});
