import * as express from 'express';
import * as session from 'express-session';
import { sign } from 'jsonwebtoken';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createAuthRouter, safeReturnTo } from './auth';
import { CoreOidcClient } from './oidc';
import { createSessionMiddleware, SESSION_COOKIE } from './session';

describe('auth', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const oidcMock = {
    authorizationUrl: jest.fn(({ state }) => `https://access.example/auth?state=${state}`),
    exchangeCode: jest.fn(),
    refresh: jest.fn(),
  };
  const grantStoreMock = { save: jest.fn(), find: jest.fn(), remove: jest.fn(() => Promise.resolve()) };

  function createApp() {
    const app = express();
    app.use(
      createSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: 'session-secret', idleSeconds: 60 }),
    );
    app.use(
      '/gateway',
      createAuthRouter({
        logger: loggerMock,
        oidc: oidcMock as unknown as CoreOidcClient,
        grantStore: grantStoreMock,
      }),
    );
    app.get('/whoami', (req, res) => res.json({ user: req.session.user ?? null, tokens: req.session.tokens ?? null }));
    return app;
  }

  // Starts a sign-in and returns the state it sent to Keycloak.
  async function startSignIn(agent: request.SuperAgentTest, returnTo = '/d/usage?var-tenant=a') {
    const res = await agent.get(`/gateway/login?returnTo=${encodeURIComponent(returnTo)}`).expect(302);
    return new URL(res.headers.location).searchParams.get('state');
  }

  const tokensFor = (claims: Record<string, string>) => ({
    accessToken: 'access',
    refreshToken: 'refresh',
    idToken: sign(claims, 'not-checked'),
    expiresAt: Date.now() + 300000,
  });

  beforeEach(() => {
    oidcMock.authorizationUrl.mockClear();
    oidcMock.exchangeCode.mockReset();
  });

  it('signs the user in through the core realm and returns them to where they started', async () => {
    const agent = request.agent(createApp());
    const state = await startSignIn(agent);
    const { nonce, challenge } = oidcMock.authorizationUrl.mock.calls[0][0];
    oidcMock.exchangeCode.mockResolvedValueOnce(tokensFor({ sub: 'core-123', nonce, name: 'Tester' }));

    const callback = await agent.get(`/gateway/callback?code=code-1&state=${state}`).expect(302);

    expect(callback.headers.location).toBe('/d/usage?var-tenant=a');
    expect(oidcMock.exchangeCode).toHaveBeenCalledWith('code-1', expect.any(String));
    expect(challenge).toEqual(expect.any(String));
    const { body } = await agent.get('/whoami');
    expect(body.user).toEqual({ sub: 'core-123', login: 'core:core-123', name: 'Tester' });
    expect(body.tokens).toEqual(expect.objectContaining({ accessToken: 'access', refreshToken: 'refresh' }));
  });

  it('gives the session a new ID after sign-in', async () => {
    const agent = request.agent(createApp());
    const login = await agent.get('/gateway/login').expect(302);
    const state = new URL(login.headers.location).searchParams.get('state');
    const { nonce } = oidcMock.authorizationUrl.mock.calls[0][0];
    oidcMock.exchangeCode.mockResolvedValueOnce(tokensFor({ sub: 'core-123', nonce }));

    const callback = await agent.get(`/gateway/callback?code=code-1&state=${state}`).expect(302);

    const cookie = (res: request.Response) =>
      [].concat(res.headers['set-cookie']).find((value: string) => value.startsWith(`${SESSION_COOKIE}=`));
    expect(cookie(callback)).toBeDefined();
    expect(cookie(callback)).not.toBe(cookie(login));
  });

  it.each([
    ['an unknown state', (state: string) => `code=code-1&state=${state}-other`],
    ['no code', (state: string) => `state=${state}`],
    ['an error from Keycloak', (state: string) => `error=access_denied&state=${state}`],
  ])('refuses a callback with %s', async (_case, query) => {
    const agent = request.agent(createApp());
    const state = await startSignIn(agent);

    await agent.get(`/gateway/callback?${query(state)}`).expect(400);

    expect(oidcMock.exchangeCode).not.toHaveBeenCalled();
    expect((await agent.get('/whoami')).body.user).toBeNull();
  });

  it('refuses a callback without a sign-in started in the same session', async () => {
    await request(createApp()).get('/gateway/callback?code=code-1&state=state-1').expect(400);

    expect(oidcMock.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses an ID token for another sign-in (nonce mismatch)', async () => {
    const agent = request.agent(createApp());
    const state = await startSignIn(agent);
    oidcMock.exchangeCode.mockResolvedValueOnce(tokensFor({ sub: 'core-123', nonce: 'other-nonce' }));

    await agent.get(`/gateway/callback?code=code-1&state=${state}`).expect(400);

    expect((await agent.get('/whoami')).body.user).toBeNull();
  });

  it('signs out of the gateway only, leaving the core realm and GoA sessions for other apps', async () => {
    const agent = request.agent(createApp());
    const state = await startSignIn(agent);
    const { nonce } = oidcMock.authorizationUrl.mock.calls[0][0];
    const tokens = tokensFor({ sub: 'core-123', nonce });
    oidcMock.exchangeCode.mockResolvedValueOnce(tokens);
    await agent.get(`/gateway/callback?code=code-1&state=${state}`).expect(302);

    const logout = await agent.get('/gateway/logout').expect(302);

    expect(logout.headers.location).toBe('/gateway/signed-out');
    expect(grantStoreMock.remove).toHaveBeenCalledWith('core:core-123');
    expect((await agent.get('/whoami')).body.user).toBeNull();
  });

  it('limits sign-in requests from one address to 100 per 5 minutes', async () => {
    const app = createApp();
    for (let i = 0; i < 100; i++) {
      await request(app).get('/gateway/login').expect(302);
    }

    await request(app).get('/gateway/login').expect(429);
    await request(app).get('/gateway/callback?state=x&code=y').expect(429);
  });

  describe('safeReturnTo', () => {
    it.each([
      ['/d/usage?var-tenant=a', '/d/usage?var-tenant=a'],
      ['/', '/'],
      ['//evil.example/path', '/'],
      ['/\\evil.example', '/'],
      ['https://evil.example', '/'],
      ['d/usage', '/'],
      [undefined, '/'],
      [['/a', '/b'], '/'],
    ])('returns %p as %p', (value, expected) => {
      expect(safeReturnTo(value)).toBe(expected);
    });
  });
});
