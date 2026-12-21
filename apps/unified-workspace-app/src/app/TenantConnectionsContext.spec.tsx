import { render, screen, waitFor } from '@testing-library/react';
import { TenantConnectionsGate, TenantConnectionsProvider, useTenantConnections } from './TenantConnectionsContext';
import * as connections from './tenantConnections';
import * as tokenHandler from './tokenHandler';

function Probe() {
  const { states } = useTenantConnections();
  return <span>{JSON.stringify(states)}</span>;
}

const tenants = ['t1', 't2'];

// The mode this tab picked from the cookie check; undefined leaves the check to run.
const renderWith = (picked?: 'frames' | 'redirects', cookieCheckUrl?: string) => {
  if (picked) sessionStorage.setItem('adsp-tenant-sign-in-mode', picked);
  return render(
    <TenantConnectionsProvider memberTenantIds={tenants} cookieCheckUrl={cookieCheckUrl}>
      <TenantConnectionsGate>
        <Probe />
      </TenantConnectionsGate>
    </TenantConnectionsProvider>,
  );
};

beforeEach(() => {
  sessionStorage.clear();
  jest.restoreAllMocks();
  jest.spyOn(tokenHandler, 'getTokenHandlerSession').mockResolvedValue({
    tenants: [
      { tenantId: 'core', roles: [] },
      { tenantId: 't1', roles: [] },
    ],
  });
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
  const check = jest.spyOn(connections, 'checkSignInMode');
  const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);

  renderWith('redirects');

  await waitFor(() => expect(start).toHaveBeenCalledWith(['t2']));
  expect(screen.getByText('Connecting your tenants')).toBeTruthy();
  expect(screen.queryByText(/connected/)).toBeNull();
  expect(check).not.toHaveBeenCalled();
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
    JSON.stringify({ current: null, queue: [], results: { t2: null }, retried: {}, startedAt: 1 }),
  );

  renderWith('redirects');

  expect(screen.queryByText('Connecting your tenants')).toBeNull();
});

it('keeps the workspace hidden while it checks the browser, then signs in with the mode it picked', async () => {
  let pick: (mode: 'frames' | 'redirects') => void = () => undefined;
  const check = jest.spyOn(connections, 'checkSignInMode').mockReturnValue(new Promise((resolve) => (pick = resolve)));
  const connect = jest.spyOn(connections, 'connectTenants').mockImplementation(async (ids, onState) => {
    ids.forEach((id) => onState(id, 'connected'));
  });

  renderWith(undefined, 'https://kc.example/check');

  expect(check).toHaveBeenCalledWith('https://kc.example/check');
  expect(screen.getByText('Connecting your tenants')).toBeTruthy();
  pick('frames');
  await waitFor(() => expect(screen.getByText('{"t1":"connected","t2":"connected"}')).toBeTruthy());
  expect(connect.mock.calls[0][0]).toEqual(['t2']);
});

it("waits for the member tenants before connecting, so a chain isn't started for an empty list", async () => {
  sessionStorage.setItem('adsp-tenant-sign-in-mode', 'redirects');
  const getSession = jest.spyOn(tokenHandler, 'getTokenHandlerSession');
  const { rerender } = render(
    <TenantConnectionsProvider memberTenantIds={undefined}>
      <Probe />
    </TenantConnectionsProvider>,
  );
  expect(getSession).not.toHaveBeenCalled();

  const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);
  rerender(
    <TenantConnectionsProvider memberTenantIds={tenants}>
      <Probe />
    </TenantConnectionsProvider>,
  );

  await waitFor(() => expect(start).toHaveBeenCalledWith(['t2']));
});

it.each(['frames', 'redirects'] as const)(
  '%s: connect all signs in to every tenant that failed, in the main window',
  async (picked) => {
    sessionStorage.setItem('adsp-tenant-sign-in-mode', picked);
    jest.spyOn(connections, 'connectTenants').mockImplementation(async (ids, onState) => {
      ids.forEach((id) => onState(id, 'failed'));
    });
    jest
      .spyOn(connections, 'readRedirectChain')
      .mockReturnValue({ states: { t2: 'failed' }, startedAt: 1, firstRead: false });
    const start = jest.spyOn(connections, 'startRedirectChain').mockImplementation(() => undefined);
    function ConnectAll() {
      const { states, connectAll } = useTenantConnections();
      return states.t2 === 'failed' ? <button onClick={connectAll}>Connect all</button> : null;
    }
    render(
      <TenantConnectionsProvider memberTenantIds={tenants}>
        <ConnectAll />
      </TenantConnectionsProvider>,
    );

    (await screen.findByText('Connect all')).click();

    expect(start).toHaveBeenLastCalledWith(['t2']);
  },
);
