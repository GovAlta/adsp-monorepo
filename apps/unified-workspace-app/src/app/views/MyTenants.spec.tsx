import { render, screen, waitFor } from '@testing-library/react';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';
import { MyTenants } from './MyTenants';

jest.mock('../links');

const session: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'pat@gov.ab.ca', name: 'Pat' },
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

const tenantAdmin = ['urn:ads:platform:tenant-service:tenant-admin'];

const renderMyTenants = async (sessionOverride: Partial<SessionResponse>, body: object) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body }) as unknown as typeof fetch;
  render(<MyTenants session={{ ...session, ...sessionOverride }} />);
  await waitFor(() => expect(screen.queryByText('Loading live tenant data…')).toBeNull());
};

describe('MyTenants', () => {
  beforeEach(() => {
    jest.mocked(useLinks).mockReturnValue({ environment: 'adsp-dev', tenantAdminUrl: null, groups: [] });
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
    await renderMyTenants(
      { platformRole: 'operator', shell: 'operator' },
      {
        tenants: [
          { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active', roles: tenantAdmin },
          { id: 't3', name: 'Gamma', realm: 'gamma', status: 'active', roles: null },
        ],
        membershipsAvailable: true,
      },
    );

    expect(screen.getByText('Other Tenants')).toBeTruthy();
    expect(screen.getByText('Gamma')).toBeTruthy();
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
});
