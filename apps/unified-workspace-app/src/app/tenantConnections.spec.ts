import {
  checkSignInMode,
  checkThirdPartyCookies,
  connectTenants,
  pickedSignInMode,
  readRedirectChain,
  redirectChainFinished,
  reportConnections,
  signInInFrame,
  signInToWorkspace,
  startRedirectChain,
  stateFor,
  withRetry,
} from './tenantConnections';

const CHAIN_KEY = 'adsp-tenant-sign-in';

describe('stateFor', () => {
  it.each([
    [null, 'connected'],
    ['not_member', 'refused'],
    ['account_mismatch', 'refused'],
    ['timeout', 'failed'],
    ['membership_unavailable', 'failed'],
  ])('maps %s to %s', (error, state) => expect(stateFor(error)).toBe(state));
});

describe('withRetry', () => {
  it('tries a timed out sign-in once more', async () => {
    const signIn = jest.fn().mockResolvedValueOnce('timeout').mockResolvedValueOnce(null);

    await expect(withRetry(signIn)('/t1')).resolves.toBeNull();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("doesn't retry a refusal", async () => {
    const signIn = jest.fn().mockResolvedValue('not_member');

    await expect(withRetry(signIn)('/t1')).resolves.toBe('not_member');
    expect(signIn).toHaveBeenCalledTimes(1);
  });
});

describe('signInInFrame', () => {
  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  const post = (data: unknown, origin = window.location.origin, source?: MessageEventSource | null) =>
    window.dispatchEvent(new MessageEvent('message', { data, origin, source }));

  it('resolves with the callback page message from its own frame, then removes the frame', async () => {
    const result = signInInFrame('/sign-in');
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/sign-in');
    expect(frame.hidden).toBe(true);

    post({ type: 'adsp-sign-in', error: null }, window.location.origin, frame.contentWindow);

    await expect(result).resolves.toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('ignores messages from another origin or another window, then times out', async () => {
    jest.useFakeTimers();
    const result = signInInFrame('/sign-in', window, 20_000);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;

    post({ type: 'adsp-sign-in', error: null }, 'https://evil.example', frame.contentWindow);
    post({ type: 'adsp-sign-in', error: null }, window.location.origin, window);
    jest.advanceTimersByTime(20_000);

    await expect(result).resolves.toBe('timeout');
  });
});

describe('connectTenants', () => {
  it('signs in one tenant at a time and keeps going after a failure', async () => {
    let active = 0;
    const signIn = jest.fn(async (url: string) => {
      active++;
      expect(active).toBe(1);
      await Promise.resolve();
      active--;
      return url.includes('t1') ? 'timeout' : null;
    });
    const states: Array<[string, string]> = [];

    await connectTenants(['t1', 't2'], (id, state) => states.push([id, state]), signIn);

    expect(states).toEqual([
      ['t1', 'connecting'],
      ['t1', 'failed'],
      ['t2', 'connecting'],
      ['t2', 'connected'],
    ]);
  });
});

describe('checkSignInMode', () => {
  beforeEach(() => sessionStorage.clear());

  it('uses frames where the cookie check passes, and redirects where it fails or there is no check', async () => {
    await expect(checkSignInMode('https://kc.example/check', async () => true)).resolves.toBe('frames');
    await expect(checkSignInMode('https://kc.example/check', async () => false)).resolves.toBe('redirects');
    await expect(checkSignInMode(undefined, async () => true)).resolves.toBe('redirects');
  });

  it('keeps the pick for the tab', async () => {
    expect(pickedSignInMode()).toBeUndefined();

    await checkSignInMode('https://kc.example/check', async () => true);

    expect(pickedSignInMode()).toBe('frames');
  });
});

describe('checkThirdPartyCookies', () => {
  const CHECK_URL = 'https://kc.example/realms/core/protocol/openid-connect/3p-cookies/step1.html';

  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  const post = (data: unknown, origin: string, source?: MessageEventSource | null) =>
    window.dispatchEvent(new MessageEvent('message', { data, origin, source }));

  it.each([
    ['supported', true],
    ['unsupported', false],
  ])("answers Keycloak's %s from its hidden frame, then removes the frame", async (answer, supported) => {
    const result = checkThirdPartyCookies(CHECK_URL);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(CHECK_URL);
    expect(frame.hidden).toBe(true);

    post(answer, 'https://kc.example', frame.contentWindow);

    await expect(result).resolves.toBe(supported);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('ignores messages from another origin or another window, and fails when Keycloak does not answer', async () => {
    jest.useFakeTimers();
    const result = checkThirdPartyCookies(CHECK_URL, window, 3_000);
    const frame = document.querySelector('iframe') as HTMLIFrameElement;

    post('supported', 'https://evil.example', frame.contentWindow);
    post('supported', 'https://kc.example', window);
    jest.advanceTimersByTime(3_000);

    await expect(result).resolves.toBe(false);
  });
});

describe('redirect chain', () => {
  beforeEach(() => sessionStorage.clear());

  it('starts with the first tenant and queues the rest', () => {
    const win = { location: { assign: jest.fn() } } as unknown as Window;

    startRedirectChain(['t1', 't2'], sessionStorage, win);

    const chain = JSON.parse(sessionStorage.getItem(CHAIN_KEY) as string);
    expect(chain).toMatchObject({
      current: { tenantId: 't1' },
      queue: [{ tenantId: 't2' }],
      results: {},
    });
    expect((win.location.assign as jest.Mock).mock.calls[0][0]).toBe(chain.current.url);
  });

  it('tells whether this tab finished a chain, without marking it read', () => {
    expect(redirectChainFinished()).toBe(false);
    sessionStorage.setItem(CHAIN_KEY, JSON.stringify({ current: { tenantId: 't1' }, queue: [], results: {} }));
    expect(redirectChainFinished()).toBe(false);
    sessionStorage.setItem(CHAIN_KEY, JSON.stringify({ current: null, queue: [], results: { t1: null } }));
    expect(redirectChainFinished()).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(CHAIN_KEY) as string).reported).toBeUndefined();
  });

  it('reads a finished chain once as first read', () => {
    sessionStorage.setItem(
      CHAIN_KEY,
      JSON.stringify({
        current: null,
        queue: [],
        results: { t1: null, t2: 'not_member' },
        retried: {},
        startedAt: 5,
        finishedAt: 9,
      }),
    );

    expect(readRedirectChain()).toEqual({ states: { t1: 'connected', t2: 'refused' }, startedAt: 5, firstRead: true });
    expect(readRedirectChain()?.firstRead).toBe(false);
  });

  it('counts the tenants of a chain the user left part way as failed, without restarting it', () => {
    sessionStorage.setItem(
      CHAIN_KEY,
      JSON.stringify({
        current: { tenantId: 't2', url: '/t2' },
        queue: [{ tenantId: 't3', url: '/t3' }],
        results: { t1: null },
        retried: {},
        startedAt: 5,
      }),
    );

    expect(readRedirectChain()?.states).toEqual({ t1: 'connected', t2: 'failed', t3: 'failed' });
    expect(JSON.parse(sessionStorage.getItem(CHAIN_KEY) as string).current).toBeNull();
  });
});

describe('signInToWorkspace', () => {
  it('forgets the last chain and cookie check, so a sign-in after the session expired starts afresh', () => {
    sessionStorage.setItem(CHAIN_KEY, JSON.stringify({ current: null, queue: [], results: { t1: null } }));
    sessionStorage.setItem('adsp-tenant-sign-in-mode', 'frames');
    const win = { location: { assign: jest.fn() } } as unknown as Window;

    signInToWorkspace(sessionStorage, win);

    expect(sessionStorage.getItem(CHAIN_KEY)).toBeNull();
    expect(sessionStorage.getItem('adsp-tenant-sign-in-mode')).toBeNull();
    expect((win.location.assign as jest.Mock).mock.calls[0][0]).toContain(
      '/clients/unified-workspace/auth?tenant=core',
    );
  });
});

describe('reportConnections', () => {
  it('logs the mode, the counts and the time taken', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);

    const summary = reportConnections('frames', { t1: 'connected', t2: 'failed', t3: 'refused' }, 1_000, 4_500);

    expect(summary).toEqual({ mode: 'frames', tenants: 3, connected: 1, failed: 1, refused: 1, ms: 3_500 });
    expect(info).toHaveBeenCalledWith('Tenant connections', summary);
  });
});
