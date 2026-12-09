import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { LoadingScreen } from './components/LoadingScreen';
import {
  checkSignInMode,
  connectTenants,
  pickedSignInMode,
  readRedirectChain,
  redirectChainFinished,
  reportConnections,
  signInInPopup,
  startRedirectChain,
  stateFor,
} from './tenantConnections';
import type { ConnectionState } from './tenantConnections';
import { getTokenHandlerSession, signInUrl } from './tokenHandler';

interface TenantConnectionsValue {
  states: Record<string, ConnectionState>;
  // False while the browser is checked or a redirect chain may still start, so the workspace isn't shown just before
  // the page leaves.
  ready: boolean;
  connect: (tenantId: string) => Promise<void>;
  // Signs in to every tenant that failed, in the main window, so Keycloak can show any page a tenant needs.
  connectAll: () => void;
}

const TenantConnectionsContext = createContext<TenantConnectionsValue>({
  states: {},
  ready: true,
  connect: async () => undefined,
  connectAll: () => undefined,
});

interface ProviderProps {
  // Undefined until the member tenants are loaded; connecting starts once they're known.
  memberTenantIds?: string[];
  cookieCheckUrl?: string;
  children: ReactNode;
}

export function TenantConnectionsProvider({ memberTenantIds, cookieCheckUrl, children }: ProviderProps) {
  const [mode, setMode] = useState(pickedSignInMode);
  const [states, setStates] = useState<Record<string, ConnectionState>>({});
  const [redirectsDone, setRedirectsDone] = useState(redirectChainFinished);
  const ready = mode === 'frames' || redirectsDone;
  const setState = useCallback(
    (tenantId: string, state: ConnectionState) => setStates((current) => ({ ...current, [tenantId]: state })),
    [],
  );
  const memberKey = memberTenantIds?.join(',');

  useEffect(() => {
    if (!mode) checkSignInMode(cookieCheckUrl).then(setMode);
  }, [mode, cookieCheckUrl]);

  useEffect(() => {
    if (!memberTenantIds || !mode) return;
    let active = true;
    const startedAt = Date.now();
    getTokenHandlerSession().then((session) => {
      if (!active) return;
      const signedIn = new Set(session?.tenants.map(({ tenantId }) => tenantId));
      const pending = memberTenantIds.filter((id) => !signedIn.has(id));
      memberTenantIds.filter((id) => signedIn.has(id)).forEach((id) => setState(id, 'connected'));

      if (mode === 'redirects') {
        const chain = readRedirectChain();
        if (!chain) {
          if (pending.length) startRedirectChain(pending);
          else setRedirectsDone(true);
          return;
        }
        // Tenants the chain didn't include, such as ones joined since, can still be connected one by one.
        pending.forEach((id) => setState(id, chain.states[id] ?? 'failed'));
        if (chain.firstRead) reportConnections('redirects', chain.states, chain.startedAt);
        setRedirectsDone(true);
        return;
      }

      const results: Record<string, ConnectionState> = {};
      connectTenants(pending, (id, state) => {
        results[id] = state;
        if (active) setState(id, state);
      }).then(() => pending.length && reportConnections('frames', results, startedAt));
    });
    return () => {
      active = false;
    };
    // memberKey stands for memberTenantIds, so a new array with the same tenants doesn't restart the sign-ins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberKey, mode, setState]);

  const connect = useCallback(
    async (tenantId: string) => {
      if (mode === 'redirects') {
        startRedirectChain([tenantId]);
        return;
      }
      setState(tenantId, 'connecting');
      setState(tenantId, stateFor(await signInInPopup(signInUrl(tenantId))));
    },
    [mode, setState],
  );

  const connectAll = useCallback(() => {
    const failed = (memberTenantIds ?? []).filter((id) => states[id] === 'failed');
    if (failed.length) startRedirectChain(failed);
  }, [memberTenantIds, states]);

  return (
    <TenantConnectionsContext.Provider value={{ states, ready, connect, connectAll }}>
      {children}
    </TenantConnectionsContext.Provider>
  );
}

export const useTenantConnections = () => useContext(TenantConnectionsContext);

export function TenantConnectionsGate({ children }: { children: ReactNode }) {
  const { ready } = useTenantConnections();
  if (ready) return <>{children}</>;

  return <LoadingScreen title="Connecting your tenants" />;
}
