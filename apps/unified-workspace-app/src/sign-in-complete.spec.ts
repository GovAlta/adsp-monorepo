// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complete } = require('./sign-in-complete.js');

const CHAIN_KEY = 'adsp-tenant-sign-in';
const MODE_KEY = 'adsp-tenant-sign-in-mode';
const CHECK_URL = 'https://kc.example/realms/core/protocol/openid-connect/3p-cookies/step1.html';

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
  { responses = {}, cookieCheck = null }: { responses?: Record<string, unknown>; cookieCheck?: string | null } = {},
) {
  const elements: Record<string, { textContent: string }> = {};
  const element = (id: string) => (elements[id] ??= { textContent: '' });
  const fetch = jest.fn(async (url: string) =>
    url in responses ? { ok: true, json: async () => responses[url] } : { ok: false, json: async () => ({}) },
  );
  const listeners: Array<(event: unknown) => void> = [];
  const frames: Array<{ src: string; hidden: boolean; contentWindow: object; remove: jest.Mock }> = [];
  const win = {
    location: { origin: 'https://w.example.ca', search, replace: jest.fn() },
    document: {
      getElementById: element,
      createElement: () => ({ src: '', hidden: false, contentWindow: {}, remove: jest.fn() }),
      body: {
        // Keycloak's check page answers the frame's parent once it loads.
        appendChild: (checkFrame: (typeof frames)[number]) => {
          frames.push(checkFrame);
          const answer = { data: cookieCheck, origin: 'https://kc.example', source: checkFrame.contentWindow };
          if (cookieCheck) setTimeout(() => listeners.forEach((listener) => listener(answer)));
        },
      },
    },
    addEventListener: (_type: string, listener: (event: unknown) => void) => listeners.push(listener),
    removeEventListener: (_type: string, listener: (event: unknown) => void) =>
      listeners.splice(listeners.indexOf(listener), 1),
    fetch,
    close: jest.fn(),
    opener: frame === 'popup' ? { postMessage: jest.fn() } : null,
  } as Record<string, unknown>;
  win.parent = frame === 'frame' ? { postMessage: jest.fn() } : win;
  return { win: win as never, elements, fetch, frames, location: win.location as { replace: jest.Mock } };
}

const chain = (current: string, queue: string[], extra = {}) => ({
  current: { tenantId: current, url: `/sign-in/${current}` },
  queue: queue.map((tenantId) => ({ tenantId, url: `/sign-in/${tenantId}` })),
  results: {},
  retried: {},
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
    const responses = () => ({
      '/api/session': { authenticated: true, cookieCheckUrl: CHECK_URL },
      '/api/tenants?pageSize=1000': {
        tenants: [
          { id: 'urn:t1', name: 'Alpha', roles: [] },
          { id: 'urn:t2', name: 'Beta', roles: ['admin'] },
          { id: 'urn:t3', name: 'Gamma', roles: null },
        ],
      },
      [`${TH}/session`]: { tenants: [{ tenantId: 'core' }, { tenantId: 'urn:t2' }] },
    });
    const pickedStorage = (mode: string) => {
      const storage = memoryStorage();
      storage.setItem(MODE_KEY, mode);
      return storage;
    };

    afterEach(() => jest.useRealTimers());

    it("starts the redirect chain here, so the workspace doesn't show before it", async () => {
      const storage = pickedStorage('redirects');
      const { win, elements, location } = fakeWindow('', 'top', { responses: responses() });

      await complete(win, storage);

      const started = storage.read(CHAIN_KEY);
      expect(started).toMatchObject({ current: { tenantId: 'urn:t1' }, queue: [] });
      expect(started.current.url).toBe(
        `${TH}/clients/unified-workspace/auth?tenant=${encodeURIComponent('urn:t1')}&callbackUrl=` +
          encodeURIComponent(`https://w.example.ca${TH}/clients/unified-workspace/callback`),
      );
      expect(location.replace).toHaveBeenCalledWith(started.current.url);
      expect(elements.title.textContent).toBe('Connecting your tenants');
    });

    it.each([
      ['supported', 'frames'],
      ['unsupported', 'redirects'],
    ])('checks the browser in a hidden frame, and on %s picks %s for the tab', async (cookieCheck, mode) => {
      const storage = memoryStorage();
      const { win, frames, location } = fakeWindow('', 'top', { responses: responses(), cookieCheck });

      await complete(win, storage);

      expect(frames[0]).toMatchObject({ src: CHECK_URL, hidden: true });
      expect(frames[0].remove).toHaveBeenCalled();
      expect(storage.getItem(MODE_KEY)).toBe(mode);
      expect(location.replace).toHaveBeenCalledWith(mode === 'frames' ? '/' : storage.read(CHAIN_KEY).current.url);
    });

    it("uses redirects when Keycloak's check doesn't answer within 3 seconds", async () => {
      jest.useFakeTimers();
      const storage = memoryStorage();
      const { win, frames, location } = fakeWindow('', 'top', { responses: responses() });

      const completed = complete(win, storage);
      await jest.advanceTimersByTimeAsync(3000);
      await completed;

      expect(frames[0].remove).toHaveBeenCalled();
      expect(storage.getItem(MODE_KEY)).toBe('redirects');
      expect(location.replace).toHaveBeenCalledWith(storage.read(CHAIN_KEY).current.url);
    });

    it('uses the mode this tab already picked, without checking again', async () => {
      const { win, frames, fetch, location } = fakeWindow('', 'top', { responses: responses() });

      await complete(win, pickedStorage('frames'));

      expect(frames).toEqual([]);
      expect(fetch).not.toHaveBeenCalledWith('/api/tenants?pageSize=1000');
      expect(location.replace).toHaveBeenCalledWith('/');
    });

    it('opens the workspace when every member tenant is already connected, or when a lookup fails', async () => {
      const connected = responses();
      connected[`${TH}/session`] = { tenants: [{ tenantId: 'urn:t1' }, { tenantId: 'urn:t2' }] };
      const allConnected = fakeWindow('', 'top', { responses: connected });
      const failing = fakeWindow('', 'top', { responses: { '/api/session': {} } });

      await complete(allConnected.win, pickedStorage('redirects'));
      await complete(failing.win, memoryStorage());

      expect(allConnected.location.replace).toHaveBeenCalledWith('/');
      expect(failing.location.replace).toHaveBeenCalledWith('/');
    });
  });

  it('records each tenant in a redirect chain and goes on to the next', () => {
    const storage = memoryStorage({ [CHAIN_KEY]: chain('t1', ['t2']) });
    const { win, elements, location } = fakeWindow('');

    complete(win, storage);

    expect(location.replace).toHaveBeenCalledWith('/sign-in/t2');
    expect(elements.title.textContent).toBe('Connecting your tenants');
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
