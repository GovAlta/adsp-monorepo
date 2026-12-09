import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { LoadingScreen } from './components/LoadingScreen';
import {
  connectTenants,
  readRedirectChain,
  redirectChainFinished,
  reportConnections,
  resolveSignInMode,
  signInInPopup,
  startRedirectChain,
  stateFor,
} from './tenantConnections';
import type { ConnectionState, SignInMode } from './tenantConnections';
import { getTokenHandlerSession, signInUrl } from './tokenHandler';

interface MemberTenant {
  id: string;
  name: string;
}

interface TenantConnectionsValue {
  mode: SignInMode;
  states: Record<string, ConnectionState>;
  // False while a redirect chain may still start, so the workspace isn't shown just before the page leaves.
  ready: boolean;
  connect: (tenantId: string) => Promise<void>;
}

const TenantConnectionsContext = createContext<TenantConnectionsValue>({
  mode: 'redirects',
  states: {},
  ready: true,
  connect: async () => undefined,
});

interface ProviderProps {
  // Undefined until the member tenants are loaded; connecting starts once they're known.
  memberTenants?: MemberTenant[];
  sessionMode?: SignInMode;
  children: ReactNode;
}

export function TenantConnectionsProvider({ memberTenants, sessionMode, children }: ProviderProps) {
  const mode = useMemo(() => resolveSignInMode(sessionMode), [sessionMode]);
  const [states, setStates] = useState<Record<string, ConnectionState>>({});
  const [ready, setReady] = useState(() => mode === 'frames' || redirectChainFinished());
  const setState = useCallback(
    (tenantId: string, state: ConnectionState) => setStates((current) => ({ ...current, [tenantId]: state })),
    [],
  );
  const memberKey = memberTenants?.map(({ id }) => id).join(',');

  useEffect(() => {
    if (!memberTenants) return;
    let active = true;
    const startedAt = Date.now();
    getTokenHandlerSession().then((session) => {
      if (!active) return;
      const signedIn = new Set(session?.tenants.map(({ tenantId }) => tenantId));
      const pending = memberTenants.filter(({ id }) => !signedIn.has(id));
      memberTenants.filter(({ id }) => signedIn.has(id)).forEach(({ id }) => setState(id, 'connected'));

      if (mode === 'redirects') {
        const chain = readRedirectChain();
        if (!chain) {
          if (pending.length) startRedirectChain(pending);
          else setReady(true);
          return;
        }
        // Tenants the chain didn't include, such as ones joined since, can still be connected one by one.
        pending.forEach(({ id }) => setState(id, chain.states[id] ?? 'failed'));
        if (chain.firstRead) reportConnections('redirects', chain.states, chain.startedAt);
        setReady(true);
        return;
      }

      const results: Record<string, ConnectionState> = {};
      connectTenants(
        pending.map(({ id }) => id),
        (id, state) => {
          results[id] = state;
          if (active) setState(id, state);
        },
      ).then(() => pending.length && reportConnections('frames', results, startedAt));
    });
    return () => {
      active = false;
    };
    // memberKey stands for memberTenants, so a new array with the same tenants doesn't restart the sign-ins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberKey, mode, setState]);

  const connect = useCallback(
    async (tenantId: string) => {
      if (mode === 'redirects') {
        const tenant = memberTenants?.find(({ id }) => id === tenantId);
        startRedirectChain([{ id: tenantId, name: tenant?.name ?? '' }]);
        return;
      }
      setState(tenantId, 'connecting');
      setState(tenantId, stateFor(await signInInPopup(signInUrl(tenantId))));
    },
    [memberTenants, mode, setState],
  );

  return (
    <TenantConnectionsContext.Provider value={{ mode, states, ready, connect }}>
      {children}
    </TenantConnectionsContext.Provider>
  );
}

export const useTenantConnections = () => useContext(TenantConnectionsContext);

export function TenantConnectionsGate({ children }: { children: ReactNode }) {
  const { ready } = useTenantConnections();
  if (ready) return <>{children}</>;

  return <LoadingScreen title="Connecting your tenants" detail="Signing you in to each of your tenants" />;
}
