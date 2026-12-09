import {
  connectTenants,
  readRedirectChain,
  redirectChainFinished,
  reportConnections,
  resolveSignInMode,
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

describe('resolveSignInMode', () => {
  beforeEach(() => localStorage.clear());

  it('uses the session mode unless this browser chose one', () => {
    expect(resolveSignInMode('redirects', '')).toBe('redirects');
    expect(resolveSignInMode('redirects', '?tenantSignIn=frames')).toBe('frames');
    expect(resolveSignInMode('redirects', '')).toBe('frames');
    expect(resolveSignInMode('redirects', '?tenantSignIn=default')).toBe('redirects');
  });

  it('ignores an unknown choice', () => {
    expect(resolveSignInMode('frames', '?tenantSignIn=parallel')).toBe('frames');
  });
});

describe('redirect chain', () => {
  beforeEach(() => sessionStorage.clear());

  it('starts with the first tenant and queues the rest, with their names for the connecting page', () => {
    const win = { location: { assign: jest.fn() } } as unknown as Window;

    startRedirectChain(
      [
        { id: 't1', name: 'One' },
        { id: 't2', name: 'Two' },
      ],
      sessionStorage,
      win,
    );

    const chain = JSON.parse(sessionStorage.getItem(CHAIN_KEY) as string);
    expect(chain).toMatchObject({
      current: { tenantId: 't1', name: 'One' },
      queue: [{ tenantId: 't2', name: 'Two' }],
      total: 2,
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
        total: 2,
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
        total: 3,
        startedAt: 5,
      }),
    );

    expect(readRedirectChain()?.states).toEqual({ t1: 'connected', t2: 'failed', t3: 'failed' });
    expect(JSON.parse(sessionStorage.getItem(CHAIN_KEY) as string).current).toBeNull();
  });
});

describe('signInToWorkspace', () => {
  it('forgets the last chain, so a sign-in after the session expired connects the tenants again', () => {
    sessionStorage.setItem(CHAIN_KEY, JSON.stringify({ current: null, queue: [], results: { t1: null } }));
    const win = { location: { assign: jest.fn() } } as unknown as Window;

    signInToWorkspace(sessionStorage, win);

    expect(sessionStorage.getItem(CHAIN_KEY)).toBeNull();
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
