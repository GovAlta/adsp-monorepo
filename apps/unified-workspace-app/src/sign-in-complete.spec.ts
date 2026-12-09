// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complete } = require('./sign-in-complete.js');

const CHAIN_KEY = 'adsp-tenant-sign-in';

function memoryStorage(initial: Record<string, unknown> = {}) {
  const items: Record<string, string> = Object.fromEntries(
    Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  return {
    getItem: (key: string) => items[key] ?? null,
    setItem: (key: string, value: string) => (items[key] = value),
    read: (key: string) => JSON.parse(items[key]),
  };
}

function fakeWindow(
  search: string,
  frame: 'top' | 'frame' | 'popup' = 'top',
  { responses = {}, savedMode = null }: { responses?: Record<string, unknown>; savedMode?: string | null } = {},
) {
  const elements: Record<string, { textContent: string; style: { width: string } }> = {};
  const element = (id: string) => (elements[id] ??= { textContent: '', style: { width: '' } });
  const fetch = jest.fn(async (url: string) =>
    url in responses ? { ok: true, json: async () => responses[url] } : { ok: false, json: async () => ({}) },
  );
  const win = {
    location: { origin: 'https://w.example.ca', search, replace: jest.fn() },
    document: { getElementById: element },
    localStorage: { getItem: () => savedMode },
    fetch,
    close: jest.fn(),
    opener: frame === 'popup' ? { postMessage: jest.fn() } : null,
  } as Record<string, unknown>;
  win.parent = frame === 'frame' ? { postMessage: jest.fn() } : win;
  return { win: win as never, elements, fetch, location: win.location as { replace: jest.Mock } };
}

const chain = (current: string, queue: string[], extra = {}) => ({
  current: { tenantId: current, name: `Tenant ${current}`, url: `/sign-in/${current}` },
  queue: queue.map((tenantId) => ({ tenantId, name: `Tenant ${tenantId}`, url: `/sign-in/${tenantId}` })),
  results: {},
  retried: {},
  total: 1 + queue.length,
  startedAt: 1,
  ...extra,
});

describe('sign-in complete page', () => {
  it('tells the parent of a hidden frame, on this origin only', () => {
    const { win } = fakeWindow('', 'frame');

    complete(win, memoryStorage());

    expect((win as { parent: { postMessage: jest.Mock } }).parent.postMessage).toHaveBeenCalledWith(
      { type: 'adsp-sign-in', error: null },
      'https://w.example.ca',
    );
  });

  it('tells the opener of a popup about a failure, then closes', () => {
    const { win } = fakeWindow('?error=not_member', 'popup');

    complete(win, memoryStorage());

    expect((win as { opener: { postMessage: jest.Mock } }).opener.postMessage).toHaveBeenCalledWith(
      { type: 'adsp-sign-in', error: 'not_member' },
      'https://w.example.ca',
    );
    expect((win as { close: jest.Mock }).close).toHaveBeenCalled();
  });

  it('sends a failed core sign-in to the app with the error', () => {
    const failed = fakeWindow('?error=membership_unavailable');

    complete(failed.win, memoryStorage());

    expect(failed.location.replace).toHaveBeenCalledWith('/?auth_error=membership_unavailable');
  });

  describe('after the core sign-in', () => {
    const TH = '/token-handler/v1/multi-tenant';
    const responses = (tenantSignIn: string) => ({
      '/api/session': { authenticated: true, tenantSignIn },
      '/api/tenants?pageSize=1000': {
        tenants: [
          { id: 'urn:t1', name: 'Alpha', roles: [] },
          { id: 'urn:t2', name: 'Beta', roles: ['admin'] },
          { id: 'urn:t3', name: 'Gamma', roles: null },
        ],
      },
      [`${TH}/session`]: { tenants: [{ tenantId: 'core' }, { tenantId: 'urn:t2' }] },
    });

    it("starts the redirect chain here, so the workspace doesn't show before it", async () => {
      const storage = memoryStorage();
      const { win, elements, location } = fakeWindow('', 'top', { responses: responses('redirects') });

      await complete(win, storage);

      const started = storage.read(CHAIN_KEY);
      expect(started).toMatchObject({ current: { tenantId: 'urn:t1', name: 'Alpha' }, queue: [], total: 1 });
      expect(started.current.url).toBe(
        `${TH}/clients/unified-workspace/auth?tenant=${encodeURIComponent('urn:t1')}&callbackUrl=` +
          encodeURIComponent(`https://w.example.ca${TH}/clients/unified-workspace/callback`),
      );
      expect(location.replace).toHaveBeenCalledWith(started.current.url);
      expect(elements.title.textContent).toBe('Connecting your tenants');
      expect(elements.status.textContent).toBe('Signing in to Alpha');
    });

    it('opens the workspace in frames mode, chosen in this browser or by the service', async () => {
      const chosen = fakeWindow('', 'top', { responses: responses('redirects'), savedMode: 'frames' });
      const configured = fakeWindow('', 'top', { responses: responses('frames') });

      await complete(chosen.win, memoryStorage());
      await complete(configured.win, memoryStorage());

      expect(chosen.location.replace).toHaveBeenCalledWith('/');
      expect(configured.location.replace).toHaveBeenCalledWith('/');
      expect(configured.fetch).not.toHaveBeenCalledWith('/api/tenants?pageSize=1000');
    });

    it('opens the workspace when every member tenant is already connected, or when a lookup fails', async () => {
      const connected = responses('redirects');
      connected[`${TH}/session`] = { tenants: [{ tenantId: 'urn:t1' }, { tenantId: 'urn:t2' }] };
      const allConnected = fakeWindow('', 'top', { responses: connected });
      const failing = fakeWindow('', 'top', { responses: { '/api/session': { tenantSignIn: 'redirects' } } });

      await complete(allConnected.win, memoryStorage());
      await complete(failing.win, memoryStorage());

      expect(allConnected.location.replace).toHaveBeenCalledWith('/');
      expect(failing.location.replace).toHaveBeenCalledWith('/');
    });
  });

  it('records each tenant in a redirect chain and goes on to the next, showing which and how far along', () => {
    const storage = memoryStorage({ [CHAIN_KEY]: chain('t1', ['t2']) });
    const { win, elements, location } = fakeWindow('');

    complete(win, storage);

    expect(location.replace).toHaveBeenCalledWith('/sign-in/t2');
    expect(elements.title.textContent).toBe('Connecting your tenants');
    expect(elements.status.textContent).toBe('Signing in to Tenant t2');
    expect(elements.count.textContent).toBe('2 of 2');
    expect(elements.progress.style.width).toBe('50%');
    expect(storage.read(CHAIN_KEY)).toMatchObject({ results: { t1: null }, current: { tenantId: 't2' }, queue: [] });
  });

  it('opens the app after the last tenant, and marks the chain finished', () => {
    const storage = memoryStorage({ [CHAIN_KEY]: chain('t1', []) });
    const { win, location } = fakeWindow('?error=not_member');

    complete(win, storage);

    expect(location.replace).toHaveBeenCalledWith('/');
    expect(storage.read(CHAIN_KEY)).toMatchObject({ results: { t1: 'not_member' }, current: null });
    expect(storage.read(CHAIN_KEY).finishedAt).toEqual(expect.any(Number));
  });

  it('retries a tenant once when its membership could not be checked', () => {
    const storage = memoryStorage({ [CHAIN_KEY]: chain('t1', []) });
    const first = fakeWindow('?error=membership_unavailable');
    const second = fakeWindow('?error=membership_unavailable');

    complete(first.win, storage);
    complete(second.win, storage);

    expect(first.location.replace).toHaveBeenCalledWith('/sign-in/t1');
    expect(second.location.replace).toHaveBeenCalledWith('/');
    expect(storage.read(CHAIN_KEY).results).toEqual({ t1: 'membership_unavailable' });
  });
});
