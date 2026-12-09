import { signInUrl } from './tokenHandler';

export type SignInMode = 'frames' | 'redirects';
export type ConnectionState = 'connecting' | 'connected' | 'failed' | 'refused';
type SignIn = (url: string) => Promise<string | null>;

const SIGN_IN_TIMEOUT_MS = 20_000;
const MODE_KEY = 'adsp-tenant-sign-in-mode';
const CHAIN_KEY = 'adsp-tenant-sign-in';
const MODES: SignInMode[] = ['frames', 'redirects'];
// The user isn't in the tenant, or their tenant account isn't their own; retrying or Connect wouldn't help.
const REFUSED_ERRORS = ['not_member', 'account_mismatch'];
const RETRIED_ERRORS = ['timeout', 'membership_unavailable'];

export const stateFor = (error: string | null): ConnectionState =>
  error === null ? 'connected' : REFUSED_ERRORS.includes(error) ? 'refused' : 'failed';

export const withRetry =
  (signIn: SignIn): SignIn =>
  async (url) => {
    const error = await signIn(url);
    return error !== null && RETRIED_ERRORS.includes(error) ? signIn(url) : error;
  };

function waitForSignIn(
  win: Window,
  source: () => MessageEventSource | null,
  timeoutMs?: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    const done = (error: string | null) => {
      win.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(error);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin === win.location.origin && event.source === source() && event.data?.type === 'adsp-sign-in') {
        done(event.data.error ?? null);
      }
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => done('timeout'), timeoutMs);
    win.addEventListener('message', onMessage);
  });
}

// Keycloak won't show its pages in a frame, so a sign-in that needs the user times out and offers Connect instead.
export async function signInInFrame(url: string, win: Window = window, timeoutMs = SIGN_IN_TIMEOUT_MS) {
  const frame = win.document.createElement('iframe');
  frame.hidden = true;
  frame.src = url;
  const result = waitForSignIn(win, () => frame.contentWindow, timeoutMs);
  win.document.body.appendChild(frame);
  try {
    return await result;
  } finally {
    frame.remove();
  }
}

export async function signInInPopup(url: string, win: Window = window): Promise<string | null> {
  const popup = win.open(url, 'adsp-sign-in', 'popup,width=520,height=640');
  if (!popup) return 'popup_blocked';
  const closed = new Promise<string>((resolve) => {
    const timer = setInterval(() => {
      if (popup.closed) {
        clearInterval(timer);
        resolve('popup_closed');
      }
    }, 500);
  });
  return Promise.race([waitForSignIn(win, () => popup), closed]);
}

// One at a time: Token Handler keeps one sign-in's state per session, so parallel sign-ins overwrite each other.
export async function connectTenants(
  tenantIds: string[],
  onState: (tenantId: string, state: ConnectionState) => void,
  signIn: SignIn = withRetry(signInInFrame),
): Promise<void> {
  for (const tenantId of tenantIds) {
    onState(tenantId, 'connecting');
    onState(tenantId, stateFor(await signIn(signInUrl(tenantId))));
  }
}

// `?tenantSignIn=frames|redirects` keeps a choice in this browser for comparing the two; `default` clears it. It's
// read when the app loads, because signing in drops the query.
export function rememberSignInModeChoice(search = window.location.search, storage: Storage = window.localStorage) {
  const requested = new URLSearchParams(search).get('tenantSignIn');
  if (requested === 'default') storage.removeItem(MODE_KEY);
  if (MODES.includes(requested as SignInMode)) storage.setItem(MODE_KEY, requested as string);
}

export function resolveSignInMode(
  sessionMode: SignInMode = 'redirects',
  search = window.location.search,
  storage: Storage = window.localStorage,
): SignInMode {
  rememberSignInModeChoice(search, storage);
  const saved = storage.getItem(MODE_KEY) as SignInMode | null;
  return saved && MODES.includes(saved) ? saved : sessionMode;
}

export function startRedirectChain(
  tenants: Array<{ id: string; name: string }>,
  storage: Storage = sessionStorage,
  win: Window = window,
) {
  const [current, ...queue] = tenants.map(({ id, name }) => ({ tenantId: id, name, url: signInUrl(id) }));
  const chain = { current, queue, results: {}, retried: {}, total: tenants.length, startedAt: Date.now() };
  storage.setItem(CHAIN_KEY, JSON.stringify(chain));
  win.location.assign(current.url);
}

export function redirectChainFinished(storage: Storage = sessionStorage): boolean {
  const stored = storage.getItem(CHAIN_KEY);
  return !!stored && !JSON.parse(stored).current;
}

// A chain the user left part way isn't restarted: its remaining tenants count as failed, so they show Connect.
export function readRedirectChain(storage: Storage = sessionStorage) {
  const stored = storage.getItem(CHAIN_KEY);
  if (!stored) return null;

  const chain = JSON.parse(stored);
  if (chain.current) {
    for (const { tenantId } of [chain.current, ...chain.queue]) chain.results[tenantId] = 'interrupted';
    chain.current = null;
    chain.queue = [];
    chain.finishedAt = Date.now();
  }
  const firstRead = !chain.reported;
  chain.reported = true;
  storage.setItem(CHAIN_KEY, JSON.stringify(chain));

  const states = Object.fromEntries(
    Object.entries(chain.results as Record<string, string | null>).map(([tenantId, error]) => [
      tenantId,
      stateFor(error),
    ]),
  );
  return { states, startedAt: chain.startedAt as number, firstRead };
}

export const clearRedirectChain = (storage: Storage = sessionStorage) => storage.removeItem(CHAIN_KEY);

// A tab can outlive its session, so the last chain is forgotten and the tenants are connected again after sign-in.
export function signInToWorkspace(storage: Storage = sessionStorage, win: Window = window) {
  clearRedirectChain(storage);
  win.location.assign(signInUrl('core'));
}

export function reportConnections(
  mode: SignInMode,
  states: Record<string, ConnectionState>,
  startedAt: number,
  now = Date.now(),
) {
  const values = Object.values(states);
  const count = (state: ConnectionState) => values.filter((value) => value === state).length;
  const summary = {
    mode,
    tenants: values.length,
    connected: count('connected'),
    failed: count('failed'),
    refused: count('refused'),
    ms: now - startedAt,
  };
  console.info('Tenant connections', summary);
  performance.mark?.('adsp-tenant-connections', { detail: summary });
  return summary;
}
