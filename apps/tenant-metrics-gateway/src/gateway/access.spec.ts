import * as express from 'express';
import * as session from 'express-session';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createAccessHandler, getStatus } from './access';
import { MembershipsClient } from './memberships';
import { CoreOidcClient } from './oidc';
import { createSessionMiddleware } from './session';
import { TokenSet } from './types';

describe('access', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const oidcMock = { authorizationUrl: jest.fn(), exchangeCode: jest.fn(), refresh: jest.fn() };
  const membershipsMock = { findMemberships: jest.fn() };
  const grantStoreMock = { save: jest.fn(), find: jest.fn(), remove: jest.fn() };
  const syncTeamsMock = jest.fn();
  const viewerRole = 'urn:ads:platform:tenant-metrics-gateway:tenant-metrics-viewer';
  const RECHECK_MS = 300000;
  const GRANT_TTL_MS = 600000;

  let now: number;
  const tenantA = { id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Tenant A', realm: 'realm-a' };
  const asViewer = { ...tenantA, roles: ['urn:ads:platform:tenant-service:tenant-admin', viewerRole] };
  const withoutViewer = { ...tenantA, roles: ['urn:ads:platform:tenant-service:tenant-admin'] };

  // Holds /slow open, as a slow Grafana response would.
  let slowResponse: Promise<void>;
  let slowReached: boolean;

  function createApp(store: session.Store = new session.MemoryStore()) {
    const app = express();
    app.use(express.json());
    app.use(createSessionMiddleware({ store, sessionSecret: 'secret', idleSeconds: 3600 }));
    // Stands in for the sign-in callback.
    app.post('/sign-in', (req, res) => {
      req.session.user = { sub: 'abc', login: 'core:abc', name: 'Tester' };
      req.session.tokens = req.body?.accessToken
        ? req.body
        : {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            idToken: 'id-1',
            expiresAt: now + 300000,
          };
      res.sendStatus(204);
    });
    const access = createAccessHandler({
      logger: loggerMock,
      oidc: oidcMock as unknown as CoreOidcClient,
      memberships: membershipsMock as unknown as MembershipsClient,
      grantStore: grantStoreMock,
      viewerRole,
      recheckMs: RECHECK_MS,
      grantTtlMs: GRANT_TTL_MS,
      onGrantsChecked: syncTeamsMock,
    });
    app.get('/gateway/status', access, getStatus);
    app.get('/d/usage', access, (_req, res) => res.send('dashboard'));
    app.post('/api/ds/query', access, (_req, res) => res.json({ ok: true }));
    app.get('/slow', access, async (_req, res) => {
      slowReached = true;
      await slowResponse;
      res.send('slow');
    });
    return app;
  }

  async function signedIn(tokens?: TokenSet, store?: session.Store) {
    const agent = request.agent(createApp(store));
    await (tokens ? agent.post('/sign-in').send(tokens) : agent.post('/sign-in')).expect(204);
    return agent;
  }

  beforeEach(() => {
    // Starts from the real time, so the test client keeps the session cookie.
    now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    oidcMock.refresh.mockReset();
    membershipsMock.findMemberships.mockReset();
    grantStoreMock.save.mockReset().mockResolvedValue(undefined);
    grantStoreMock.remove.mockReset().mockResolvedValue(undefined);
    syncTeamsMock.mockReset().mockResolvedValue(undefined);
    slowResponse = Promise.resolve();
    slowReached = false;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends a signed-out browser to sign in, and refuses a script call', async () => {
    const app = createApp();

    const page = await request(app).get('/d/usage?orgId=1').set('Accept', 'text/html').expect(302);
    await request(app).post('/api/ds/query').set('Accept', 'application/json').expect(401);

    expect(page.headers.location).toBe('/gateway/login?returnTo=%2Fd%2Fusage%3ForgId%3D1');
    expect(membershipsMock.findMemberships).not.toHaveBeenCalled();
  });

  it('grants the tenants with the viewer role, saves them for the filter, and lets the user through', async () => {
    membershipsMock.findMemberships.mockResolvedValueOnce([asViewer]);
    const agent = await signedIn();

    await agent.get('/d/usage').set('Accept', 'text/html').expect(200, 'dashboard');

    expect(membershipsMock.findMemberships).toHaveBeenCalledWith('access-1');
    expect(grantStoreMock.save).toHaveBeenCalledWith(
      'core:abc',
      [{ tenantId: 'a1', name: 'Tenant A', realm: 'realm-a', checkedAt: now, expiresAt: now + GRANT_TTL_MS }],
      GRANT_TTL_MS,
    );
    const { body } = await agent.get('/gateway/status').expect(200);
    expect(body).toEqual(
      expect.objectContaining({
        user: 'core:abc',
        grants: [{ tenantId: 'a1', name: 'Tenant A', expiresInSeconds: 600 }],
      }),
    );
  });

  it("puts the user on their tenants' Grafana teams after each check, and off them when the role goes", async () => {
    membershipsMock.findMemberships.mockResolvedValueOnce([asViewer]).mockResolvedValueOnce([withoutViewer]);
    oidcMock.refresh.mockResolvedValueOnce({ accessToken: 'access-2', expiresAt: now + 2 * RECHECK_MS });
    const agent = await signedIn();

    await agent.get('/d/usage').set('Accept', 'text/html').expect(200);
    now += RECHECK_MS;
    await agent.get('/d/usage').set('Accept', 'text/html').expect(403);

    const user = { sub: 'abc', login: 'core:abc', name: 'Tester' };
    expect(syncTeamsMock).toHaveBeenNthCalledWith(1, user, [expect.objectContaining({ tenantId: 'a1' })]);
    expect(syncTeamsMock).toHaveBeenNthCalledWith(2, user, []);
  });

  it("lets the user through when their Grafana teams can't be updated", async () => {
    membershipsMock.findMemberships.mockResolvedValueOnce([asViewer]);
    syncTeamsMock.mockRejectedValueOnce(new Error('Grafana unavailable'));
    const agent = await signedIn();

    await agent.get('/d/usage').set('Accept', 'text/html').expect(200, 'dashboard');

    expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('Grafana unavailable'), expect.anything());
  });

  it('refuses a user without the viewer role in any tenant', async () => {
    membershipsMock.findMemberships.mockResolvedValueOnce([withoutViewer]);
    const agent = await signedIn();

    await agent.get('/d/usage').set('Accept', 'text/html').expect(403);

    expect(grantStoreMock.save).toHaveBeenCalledWith('core:abc', [], GRANT_TTL_MS);
  });

  it('checks again only after the recheck interval, and a removed role then stops access', async () => {
    membershipsMock.findMemberships.mockResolvedValueOnce([asViewer]).mockResolvedValueOnce([withoutViewer]);
    // The refreshed token for the second check.
    oidcMock.refresh.mockResolvedValueOnce({ accessToken: 'access-2', expiresAt: now + RECHECK_MS + 300000 });
    const agent = await signedIn();
    await agent.get('/d/usage').expect(200);

    now += RECHECK_MS - 1;
    await agent.get('/d/usage').expect(200);
    expect(membershipsMock.findMemberships).toHaveBeenCalledTimes(1);

    now += 1;
    await agent.get('/d/usage').expect(403);
    expect(membershipsMock.findMemberships).toHaveBeenCalledTimes(2);
    expect(grantStoreMock.save).toHaveBeenLastCalledWith('core:abc', [], GRANT_TTL_MS);
  });

  it('refreshes the access token close to expiry, keeping the refresh token Keycloak did not replace', async () => {
    membershipsMock.findMemberships.mockResolvedValue([asViewer]);
    oidcMock.refresh.mockResolvedValueOnce({ accessToken: 'access-2', expiresAt: now + 300000 });
    const agent = await signedIn({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: now + 59000 });

    await agent.get('/d/usage').expect(200);

    expect(oidcMock.refresh).toHaveBeenCalledWith('refresh-1');
    expect(membershipsMock.findMemberships).toHaveBeenCalledWith('access-2');
    now += RECHECK_MS;
    oidcMock.refresh.mockResolvedValueOnce({ accessToken: 'access-3', expiresAt: now + 300000 });
    await agent.get('/d/usage').expect(200);
    expect(oidcMock.refresh).toHaveBeenLastCalledWith('refresh-1');
  });

  it('ends the session when the core realm refuses the refresh token', async () => {
    oidcMock.refresh.mockRejectedValueOnce(Object.assign(new Error('invalid_grant'), { response: { status: 400 } }));
    const agent = await signedIn({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: now });

    const res = await agent.get('/d/usage').set('Accept', 'text/html').expect(302);

    expect(res.headers.location).toBe('/gateway/login?returnTo=%2Fd%2Fusage');
    expect(grantStoreMock.remove).toHaveBeenCalledWith('core:abc');
    expect(membershipsMock.findMemberships).not.toHaveBeenCalled();
    await agent.get('/gateway/status').set('Accept', 'application/json').expect(401);
  });

  it('saves the refreshed tokens before the response ends, so the next request does not refresh again', async () => {
    oidcMock.refresh.mockResolvedValueOnce({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: now + 300000,
    });
    membershipsMock.findMemberships.mockResolvedValue([asViewer]);
    const agent = await signedIn({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: now });
    let finishSlow!: () => void;
    slowResponse = new Promise((resolve) => (finishSlow = resolve));

    const slow = agent.get('/slow').then((res) => res.status);
    while (!slowReached) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await agent.get('/d/usage').expect(200);
    finishSlow();

    expect(await slow).toBe(200);
    expect(oidcMock.refresh).toHaveBeenCalledTimes(1);
    expect(membershipsMock.findMemberships).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when its refresh token was already refreshed by another request', async () => {
    const store = new session.MemoryStore();
    membershipsMock.findMemberships.mockResolvedValue([asViewer]);
    // Another pod refreshes first and saves the new tokens; Keycloak then refuses the old refresh token.
    oidcMock.refresh.mockImplementationOnce(async () => {
      const sessions = await new Promise<Record<string, session.SessionData>>((resolve) =>
        store.all((_err, all) => resolve(all as Record<string, session.SessionData>)),
      );
      const [[sid, stored]] = Object.entries(sessions);
      const tokens = { accessToken: 'access-2', refreshToken: 'refresh-2', expiresAt: now + 300000 };
      await new Promise((resolve) => store.set(sid, { ...stored, tokens }, resolve));
      throw Object.assign(new Error('invalid_grant'), { response: { status: 400 } });
    });
    const agent = await signedIn({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: now }, store);

    await agent.get('/d/usage').expect(200);

    expect(membershipsMock.findMemberships).toHaveBeenCalledWith('access-2');
    expect(grantStoreMock.remove).not.toHaveBeenCalled();
  });

  it('keeps unexpired grants through a failed check, and refuses once there are none', async () => {
    membershipsMock.findMemberships
      .mockResolvedValueOnce([asViewer])
      .mockRejectedValueOnce(new Error('tenant service unavailable'))
      .mockRejectedValueOnce(new Error('tenant service unavailable'));
    oidcMock.refresh.mockResolvedValue({ accessToken: 'access-2', expiresAt: now + 3600000 });
    const agent = await signedIn();
    await agent.get('/d/usage').expect(200);

    now += RECHECK_MS;
    await agent.get('/d/usage').expect(200);

    now += GRANT_TTL_MS;
    await agent.post('/api/ds/query').set('Accept', 'application/json').expect(503);
  });

  it('makes one check for requests of the same session that arrive together', async () => {
    let release!: (value: unknown) => void;
    membershipsMock.findMemberships.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const agent = await signedIn();

    const requests = [agent.get('/d/usage'), agent.post('/api/ds/query')].map((req) => req.then((res) => res.status));
    await new Promise((resolve) => setTimeout(resolve, 50));
    release([asViewer]);

    expect(await Promise.all(requests)).toEqual([200, 200]);
    expect(membershipsMock.findMemberships).toHaveBeenCalledTimes(1);
  });
});
