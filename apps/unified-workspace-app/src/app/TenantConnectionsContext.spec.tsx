import { render, screen, waitFor } from '@testing-library/react';
import { TenantConnectionsGate, TenantConnectionsProvider, useTenantConnections } from './TenantConnectionsContext';
import * as connections from './tenantConnections';
import * as tokenHandler from './tokenHandler';

function Probe() {
  const { states } = useTenantConnections();
  return <span>{JSON.stringify(states)}</span>;
}

const tenants = [
  { id: 't1', name: 'One' },
  { id: 't2', name: 'Two' },
];

const renderWith = (sessionMode: 'frames' | 'redirects') =>
  render(
    <TenantConnectionsProvider memberTenants={tenants} sessionMode={sessionMode}>
      <TenantConnectionsGate>
        <Probe />
      </TenantConnectionsGate>
    </TenantConnectionsProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  jest.restoreAllMocks();
  jest
    .spyOn(tokenHandler, 'getTokenHandlerSession')
    .mockResolvedValue({ tenants: [{ tenantId: 'core' }, { tenantId: 't1' }] });
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
});

it('frames: counts tenants already signed in as connected and signs in to the rest, showing the workspace at once', async () => {
  const connect = jest.spyOn(connections, 'connectTenants').mockImplementation(async (ids, onState) => {
    ids.forEach((id) => onState(id, 'connected'));
  });

  renderWith('frames');

  await waitFor(() => expect(screen.getByText('{"t1":"connected","t2":"connected"}')).toBeTruthy());
  expect(connect.mock.calls[0][0]).toEqual(['t2']);
});

it('redirects: starts the chain for the tenants not yet signed in, and keeps the workspace hidden', async () => {
  const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);

  renderWith('redirects');

  await waitFor(() => expect(start).toHaveBeenCalledWith([{ id: 't2', name: 'Two' }]));
  expect(screen.getByText('Connecting your tenants')).toBeTruthy();
  expect(screen.queryByText(/connected/)).toBeNull();
});

it("redirects: shows a finished chain's results and doesn't start another", async () => {
  jest
    .spyOn(connections, 'readRedirectChain')
    .mockReturnValue({ states: { t2: 'failed' }, startedAt: 1, firstRead: true });
  const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);

  renderWith('redirects');

  await waitFor(() => expect(screen.getByText('{"t1":"connected","t2":"failed"}')).toBeTruthy());
  expect(start).not.toHaveBeenCalled();
});

it('redirects: shows the workspace straight away when this tab already finished a chain', () => {
  sessionStorage.setItem(
    'adsp-tenant-sign-in',
    JSON.stringify({ current: null, queue: [], results: { t2: null }, retried: {}, total: 1, startedAt: 1 }),
  );

  renderWith('redirects');

  expect(screen.queryByText('Connecting your tenants')).toBeNull();
});

it("waits for the member tenants before connecting, so a chain isn't started for an empty list", async () => {
  const getSession = jest.spyOn(tokenHandler, 'getTokenHandlerSession');
  const { rerender } = render(
    <TenantConnectionsProvider memberTenants={undefined} sessionMode="redirects">
      <Probe />
    </TenantConnectionsProvider>,
  );
  expect(getSession).not.toHaveBeenCalled();

  const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);
  rerender(
    <TenantConnectionsProvider memberTenants={tenants} sessionMode="redirects">
      <Probe />
    </TenantConnectionsProvider>,
  );

  await waitFor(() => expect(start).toHaveBeenCalledWith([{ id: 't2', name: 'Two' }]));
});
