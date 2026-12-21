import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLinks } from '../links';
import { getServicesInUse } from '../servicesInUse';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { ConnectionState } from '../tenantConnections';
import type { SessionResponse } from '../types';
import { MyTenants } from './MyTenants';

jest.mock('../links');
jest.mock('../servicesInUse', () => ({ getServicesInUse: jest.fn() }));
jest.mock('../TenantConnectionsContext', () => ({
  useTenantConnections: jest.fn(() => ({ mode: 'frames', states: {}, connect: jest.fn() })),
}));

const session: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'pat@gov.ab.ca', name: 'Pat' },
  tenants: [],
  platformRole: 'none',
};

const tenantAdmin = ['urn:ads:platform:tenant-service:tenant-admin'];

const renderMyTenants = async (sessionOverride: Partial<SessionResponse>, body: object) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body }) as unknown as typeof fetch;
  const view = render(<MyTenants session={{ ...session, ...sessionOverride }} />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  return view;
};

describe('MyTenants', () => {
  beforeEach(() => {
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: null,
      subscriberAppUrl: null,
      formAdminUrl: null,
      formAppUrl: null,
      groups: [],
    });
  });

  test('lists the tenants a user belongs to, with their role', async () => {
    await renderMyTenants(
      {},
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't2', name: 'Beta', realm: 'beta', status: 'active', roles: [] },
        ],
        membershipsAvailable: true,
      },
    );

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('Tenant admin')).toBeTruthy();
    expect(screen.getByText('Beta')).toBeTruthy();
    expect(screen.getByText('Member')).toBeTruthy();
    expect(screen.queryByText('Other Tenants')).toBeNull();
  });

  test('shows platform users the tenants they are not a member of under Other Tenants', async () => {
    const { container } = await renderMyTenants(
      { platformRole: 'operator' },
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't3', name: 'Gamma', realm: 'gamma', status: 'active', roles: null },
        ],
        membershipsAvailable: true,
      },
    );

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Gamma')).toBeNull();

    const other = Array.from(container.querySelectorAll('goa-button')).find(
      (b) => b.textContent === 'Other Tenants (1)',
    );
    fireEvent(other as Element, new CustomEvent('_click'));

    expect(screen.getByText('Gamma')).toBeTruthy();
    expect(screen.queryByText('Alpha')).toBeNull();
  });

  test('counts the tabs for the selected group when switching to Other Tenants', async () => {
    const { container } = await renderMyTenants(
      { platformRole: 'admin' },
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't3', name: 'Gamma', realm: 'gamma', status: 'active', roles: null },
          { id: 't4', name: 'Delta', realm: 'delta', status: 'deleted', roles: null },
        ],
        membershipsAvailable: true,
      },
    );
    const headings = () => Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'));

    expect(headings()).toEqual(['Active (1)', 'Inactive (0)', 'Deleted (0)']);

    const other = Array.from(container.querySelectorAll('goa-button')).find(
      (b) => b.textContent === 'Other Tenants (2)',
    );
    fireEvent(other as Element, new CustomEvent('_click'));

    expect(headings()).toEqual(['Active (1)', 'Inactive (0)', 'Deleted (1)']);
    expect(screen.getByText('Gamma')).toBeTruthy();
  });

  test('only offers the My Tenants / Other Tenants switch to platform users', async () => {
    const { container } = await renderMyTenants(
      {},
      {
        tenants: [{ id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin }],
        membershipsAvailable: true,
      },
    );

    expect(container.querySelector('goa-button-group')).toBeNull();
  });

  test('says when memberships could not be loaded instead of showing no tenants', async () => {
    await renderMyTenants({}, { tenants: [], membershipsAvailable: false });

    expect(screen.getByText(/Your tenant memberships couldn't be loaded/)).toBeTruthy();
    expect(screen.queryByText(/You aren't a member of any tenant yet/)).toBeNull();
  });

  test('tells a user with no memberships how tenants appear', async () => {
    await renderMyTenants({}, { tenants: [], membershipsAvailable: true });

    expect(screen.getByText(/You aren't a member of any tenant yet/)).toBeTruthy();
  });

  test('separates inactive and deleted tenants into their own tabs', async () => {
    const { container } = await renderMyTenants(
      {},
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't2', name: 'Deleted Co', realm: 'deleted-co', status: 'deleted', roles: tenantAdmin },
          { id: 't3', name: 'Paused Co', realm: 'paused-co', status: 'inactive', roles: tenantAdmin },
        ],
        membershipsAvailable: true,
      },
    );

    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
      'Active (1)',
      'Inactive (1)',
      'Deleted (1)',
    ]);
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Deleted Co')).toBeNull();

    fireEvent(container.querySelector('goa-tabs') as Element, new CustomEvent('_change', { detail: { tab: 3 } }));

    expect(screen.getByText('Deleted Co')).toBeTruthy();
    expect(screen.queryByText('Paused Co')).toBeNull();
  });

  test('filters tenants by name or realm', async () => {
    const { container } = await renderMyTenants(
      {},
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't2', name: 'Beta', realm: 'beta', status: 'active', roles: [] },
        ],
        membershipsAvailable: true,
      },
    );

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'beta' } }),
    );

    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByText('Beta')).toBeTruthy();
  });

  test('says no tenants match the search, not that the user has none', async () => {
    const { container } = await renderMyTenants(
      {},
      {
        tenants: [{ id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin }],
        membershipsAvailable: true,
      },
    );

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'zzz' } }),
    );

    expect(screen.getByText('No tenants match "zzz"')).toBeTruthy();
    expect(screen.queryByText(/You aren't a member of any active tenant/)).toBeNull();
  });

  test('keeps the tab counts and page summary stable while searching', async () => {
    const { container } = await renderMyTenants(
      {},
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't2', name: 'Beta', realm: 'beta', status: 'active', roles: [] },
          { id: 't3', name: 'Deleted Co', realm: 'deleted-co', status: 'deleted', roles: tenantAdmin },
        ],
        membershipsAvailable: true,
      },
    );

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'alpha' } }),
    );

    expect(screen.getByText('3 tenants · 2 active · 0 inactive · 1 deleted')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'))).toEqual([
      'Active (2)',
      'Inactive (0)',
      'Deleted (1)',
    ]);
  });

  describe('tenant connections', () => {
    const oneMemberTenant = {
      tenants: [{ id: 'urn:t1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin }],
      membershipsAvailable: true,
    };
    const connectedTo = (state: ConnectionState, connect = jest.fn()) =>
      jest.mocked(useTenantConnections).mockReturnValue({ mode: 'frames', states: { 'urn:t1': state }, connect });

    test('offers Connect for a tenant whose silent sign-in failed, and opens it on click', async () => {
      const connect = jest.fn();
      connectedTo('failed', connect);
      const { container } = await renderMyTenants({}, oneMemberTenant);

      expect(screen.getByText("We couldn't connect to this tenant automatically")).toBeTruthy();
      const button = Array.from(container.querySelectorAll('goa-button')).find((b) => b.textContent === 'Connect');
      fireEvent(button as Element, new CustomEvent('_click'));
      expect(connect).toHaveBeenCalledWith('urn:t1');
    });

    test('shows the services in use of a connected tenant', async () => {
      connectedTo('connected');
      jest.mocked(getServicesInUse).mockResolvedValue(['Form', 'Event']);
      const { container } = await renderMyTenants({}, oneMemberTenant);

      await waitFor(() => expect(container.querySelector('goa-badge[content="Form"]')).not.toBeNull());
      expect(container.querySelector('goa-badge[content="Event"]')).not.toBeNull();
      expect(getServicesInUse).toHaveBeenCalledWith('urn:t1');
    });

    test("doesn't offer Connect for a tenant that refused the sign-in", async () => {
      connectedTo('refused');
      const { container } = await renderMyTenants({}, oneMemberTenant);

      expect(container.querySelector(`goa-badge[content="Can't connect"]`)).not.toBeNull();
      expect(screen.queryByText('Connect')).toBeNull();
    });
  });
});
