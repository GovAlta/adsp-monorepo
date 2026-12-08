import { adspId, AdspId, ServiceDirectory, TenantService, User } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import axios from 'axios';
import * as express from 'express';
import { Express } from 'express';
import * as session from 'express-session';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { Passport, Strategy } from 'passport';
import { join } from 'path';
import * as request from 'supertest';
import { Logger } from 'winston';

import { TokenHandlerConfiguration } from '../token/configuration';
import { ServiceRoles } from '../token/roles';
import { ClientCredentials, UserSessionData } from '../token/types';
import { CORE_REALM_ID, CoreRealmConfiguration } from './core';
import { createMultiTenantRouter } from './router';
import { getStrategy } from './tokens';

jest.mock('axios');
jest.mock('./tokens', () => ({ ...jest.requireActual('./tokens'), getStrategy: jest.fn() }));

// Stand-ins for the SDK's bearer strategies, accepting the tokens of the test users. Like the SDK's, the tenant strategy
// never marks a user as core, and the core strategy only accepts core realm users.
class TestBearerStrategy extends Strategy {
  constructor(
    private users: Record<string, User>,
    private kind: 'tenant' | 'core',
  ) {
    super();
  }

  authenticate(req: express.Request) {
    const user = this.users[req.headers.authorization?.replace(/^Bearer /, '')];
    if (!user || (this.kind === 'core' && !user.isCore)) {
      this.fail(401);
    } else {
      this.success(this.kind === 'tenant' ? { ...user, isCore: false } : user);
    }
  }
}

// Stands in for the OIDC strategy: redirects to access service to start sign in, and signs the user in to the tenant
// of the request (or the core realm, like the client's verify) when access service returns with a code.
class TestOidcStrategy extends Strategy {
  authenticate(req: express.Request) {
    if (req.query.code) {
      const tenantId = req.tenant?.id ?? CORE_REALM_ID;
      const name = tenantId.resource.split('/').pop();
      this.success({
        id: '0a1b2c3d-4e5f-6789-abcd-ef0123456789',
        name: 'Test User',
        email: 'test.user@gov.ab.ca',
        tenantId,
        isCore: false,
        roles: [`urn:ads:platform:form-service:form-admin`],
        token: null,
        accessToken: `${name}-access-token`,
        refreshToken: 'refresh-token',
        exp: Date.now() / 1000 + Number(req.query.expiresIn ?? 300),
        refreshExp: Date.now() / 1000 + Number(req.query.refreshExpiresIn ?? 1800),
        authenticatedBy: req.params.id,
      } as UserSessionData);
    } else if (req.query.error) {
      this.fail();
    } else {
      this.redirect('https://access.example.ca/auth');
    }
  }
}

// Verifies the responses documented in router.swagger.yml by signing in to tenants and proxying requests through the
// multi-tenant router as mounted in the service, with the real error handler and a local upstream.
describe('multi-tenant router documented behaviour', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/my-tenant-id`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other-tenant-id`;
  const tenants = [
    { id: tenantId, name: 'My tenant', realm: 'my-realm' },
    { id: otherTenantId, name: 'Other tenant', realm: 'other-realm' },
  ];
  const callbackUrl = 'https://myapp.example.ca/token-handler/multi-tenant/clients/my-client/callback';
  const documented = createDocumentedResponseRecorder(join(__dirname, 'router.swagger.yml'));
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;

  const tenantServiceMock = {
    getTenant: jest.fn(async (id: AdspId) => tenants.find((tenant) => tenant.id.toString() === id.toString())),
    getTenantByName: jest.fn(async (name: string) =>
      tenants.find((tenant) => tenant.name.toLowerCase() === name.toLowerCase()),
    ),
  } as unknown as TenantService;

  const credentials: ClientCredentials = {
    realm: 'my-realm',
    clientId: '3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f',
    clientSecret: 'client-secret',
    registrationUrl: 'https://access.example.ca/auth/realms/my-realm/clients-registrations/openid-connect/abc',
    registrationToken: 'registration-token',
  };
  const repositoryMock = {
    get: jest.fn(async ({ id }) => (id === 'my-client' ? credentials : null)),
    save: jest.fn(async (_client, saved: ClientCredentials) => saved),
  };
  const coreRealmRepositoryMock = {
    get: jest.fn(async () => null),
    save: jest.fn(async (_client, saved: ClientCredentials) => saved),
  };
  const clients = {
    'my-client': {
      id: 'my-client',
      name: 'My client',
      successRedirectUrl: '/signed-in',
      failureRedirectUrl: '/sign-in-failed',
      redirectUris: [callbackUrl],
      targets: { 'form-service': { id: 'form-service', upstream: 'urn:ads:platform:form-service' } },
    },
    'unregistered-client': {
      id: 'unregistered-client',
      name: 'Unregistered client',
      targets: { 'form-service': { id: 'form-service', upstream: 'urn:ads:platform:form-service' } },
    },
    workspace: {
      id: 'workspace',
      name: 'Workspace',
      core: true,
      redirectUris: ['https://workspace.example.ca/callback'],
      targets: {},
    },
  };
  const eventServiceMock = { send: jest.fn() };

  const bearerUser = (isCore: boolean, roles: string[]) =>
    ({
      id: 'admin',
      name: 'Admin',
      email: 'admin@gov.ab.ca',
      tenantId: isCore ? undefined : tenantId,
      isCore,
      roles,
    }) as User;
  const bearerUsers = {
    'core-admin': bearerUser(true, [ServiceRoles.Admin]),
    'core-user': bearerUser(true, []),
    'tenant-admin': bearerUser(false, [ServiceRoles.Admin]),
  };

  let upstream: Server;
  let upstreamUrl: URL;
  const upstreamRequests: { method: string; path: string; authorization: string }[] = [];
  const directoryMock = {
    getServiceUrl: jest.fn(async (id: AdspId) => (id.service === 'form-service' ? upstreamUrl : null)),
    getResourceUrl: jest.fn(),
  } as unknown as ServiceDirectory;

  beforeAll(async () => {
    const upstreamApp = express();
    upstreamApp.use(express.json());
    upstreamApp.all('*', (req, res) => {
      upstreamRequests.push({ method: req.method, path: req.path, authorization: req.headers.authorization });
      res.json({ path: req.path });
    });
    upstream = upstreamApp.listen(0);
    await new Promise((resolve) => upstream.once('listening', resolve));
    upstreamUrl = new URL(`http://localhost:${(upstream.address() as AddressInfo).port}/api/`);
    jest.mocked(getStrategy).mockResolvedValue(new TestOidcStrategy() as never);
  });

  afterAll(async () => {
    await new Promise((resolve) => upstream.close(resolve));
  });

  function createApp(): Express {
    const passport = new Passport();
    passport.use('tenant', new TestBearerStrategy(bearerUsers, 'tenant'));
    const app = express();
    app.use(
      session({
        secret: 'test',
        resave: false,
        saveUninitialized: false,
        store: new session.MemoryStore(),
        // The same cookie settings as the service's multi-tenant session.
        cookie: { secure: 'auto', sameSite: 'lax', httpOnly: true },
      }),
    );
    app.use(passport.initialize());
    app.use('/token-handler/v1/multi-tenant', documented.middleware);
    app.use(
      '/token-handler/v1/multi-tenant',
      createMultiTenantRouter({
        accessServiceUrl: new URL('https://access.example.ca'),
        // configurationHandler is an SDK handler; it provides the configuration of the tenant of the request, or the
        // core realm configuration for requests without a tenant.
        configurationHandler: (req, _res, next) => {
          const contextTenantId = req.tenant?.id ?? (req.user as UserSessionData)?.tenantId;
          req.getConfiguration = jest.fn(async (explicitTenantId?: AdspId) => {
            const requestTenantId = explicitTenantId ?? contextTenantId;
            return requestTenantId
              ? new TokenHandlerConfiguration(
                  new URL('https://access.example.ca'),
                  loggerMock,
                  directoryMock,
                  repositoryMock,
                  requestTenantId,
                  { clients },
                )
              : new CoreRealmConfiguration(
                  new URL('https://access.example.ca'),
                  loggerMock,
                  directoryMock,
                  repositoryMock,
                  coreRealmRepositoryMock,
                  clients,
                );
          }) as typeof req.getConfiguration;
          next();
        },
        directory: directoryMock,
        coreStrategy: new TestBearerStrategy(bearerUsers, 'core'),
        eventService: eventServiceMock as never,
        coreRealmRepository: coreRealmRepositoryMock,
        platformDirectory: {
          getServiceUrl: jest.fn(async () => new URL('https://tenant-service.example.ca/api/tenant/v2')),
          getResourceUrl: jest.fn(),
        } as unknown as ServiceDirectory,
        logger: loggerMock,
        passport: passport as never,
        tenantService: tenantServiceMock,
      }),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  // Signs in to the tenant as the browser would: start sign in, then return from access service with a code.
  async function signIn(
    agent: request.SuperAgentTest,
    tenant: string,
    client = 'my-client',
    expiresIn = 300,
    refreshExpiresIn = 1800,
  ) {
    await agent.get(
      `/token-handler/v1/multi-tenant/clients/${client}/auth?tenant=${tenant}&callbackUrl=${encodeURIComponent(callbackUrl)}`,
    );
    return agent.get(
      `/token-handler/v1/multi-tenant/clients/${client}/callback?code=abc&expiresIn=${expiresIn}&refreshExpiresIn=${refreshExpiresIn}`,
    );
  }

  async function signInToBothTenants() {
    const agent = request.agent(createApp());
    const first = await signIn(agent, 'my-tenant');
    await signIn(agent, 'other-tenant');
    const csrfToken = /XSRF-TOKEN=([^;]+)/.exec(String(first.headers['set-cookie']))[1];
    return { agent, csrfToken };
  }

  beforeEach(() => {
    upstreamRequests.length = 0;
  });

  afterEach(async () => {
    await documented.assertDocumented();
  });

  describe('GET /token-handler/v1/multi-tenant/clients/{clientId}/auth', () => {
    it('redirects to access service', async () => {
      const res = await request(createApp()).get(
        `/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=my-tenant&callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://access.example.ca/auth');
    });

    it('redirects to access service to sign in to the core realm', async () => {
      const res = await request(createApp()).get(
        `/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=core&callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://access.example.ca/auth');
    });

    it('returns 400 without a callback URL', async () => {
      const res = await request(createApp()).get(
        '/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=my-tenant',
      );

      expect(res.status).toBe(400);
    });

    it('returns 400 without a tenant', async () => {
      const res = await request(createApp()).get(
        `/token-handler/v1/multi-tenant/clients/my-client/auth?callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      expect(res.status).toBe(400);
    });

    it('returns 404 for a client that does not exist', async () => {
      const res = await request(createApp()).get(
        `/token-handler/v1/multi-tenant/clients/no-client/auth?tenant=my-tenant&callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      expect(res.status).toBe(404);
    });

    describe('after the user signed in to the core realm', () => {
      const startTenantSignIn = (agent: request.SuperAgentTest) =>
        agent.get(
          `/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=my-tenant&callbackUrl=${encodeURIComponent(callbackUrl)}`,
        );

      beforeEach(() => {
        jest.mocked(axios.get).mockReset();
      });

      it("redirects to access service for a tenant in the user's memberships", async () => {
        jest.mocked(axios.get).mockResolvedValueOnce({ data: { results: [{ id: tenantId.toString() }] } });
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await startTenantSignIn(agent);

        expect(res.headers.location).toBe('https://access.example.ca/auth');
        expect(axios.get).toHaveBeenCalledWith('https://tenant-service.example.ca/api/tenant/v2/memberships', {
          headers: { Authorization: 'Bearer core-access-token' },
        });
      });

      it("adds the tenant when its account is the core user's linked account", async () => {
        jest.mocked(axios.get).mockResolvedValueOnce({
          data: { results: [{ id: tenantId.toString(), userId: '0a1b2c3d-4e5f-6789-abcd-ef0123456789' }] },
        });
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await signIn(agent, 'my-tenant');
        const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

        expect(res.headers.location).toBe('/signed-in');
        expect(sessionInfo.body.tenants.map(({ tenantId }) => tenantId)).toEqual(['core', tenantId.toString()]);
      });

      it("redirects with error account_mismatch and doesn't add the tenant when its account isn't the core user's", async () => {
        jest.mocked(axios.get).mockResolvedValueOnce({
          data: { results: [{ id: tenantId.toString(), userId: 'another-account' }] },
        });
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await signIn(agent, 'my-tenant');
        const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

        expect(res.headers.location).toBe('/sign-in-failed?error=account_mismatch');
        expect(sessionInfo.body.tenants.map(({ tenantId }) => tenantId)).toEqual(['core']);
      });

      it("redirects to the failure URL with error not_member for a tenant that isn't in the memberships", async () => {
        jest.mocked(axios.get).mockResolvedValueOnce({ data: { results: [{ id: otherTenantId.toString() }] } });
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await startTenantSignIn(agent);

        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/sign-in-failed?error=not_member');
      });

      it('redirects to the failure URL with error membership_unavailable when memberships cannot be read', async () => {
        jest.mocked(axios.get).mockRejectedValueOnce(new Error('Request failed with status code 503'));
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await startTenantSignIn(agent);
        const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

        expect(res.headers.location).toBe('/sign-in-failed?error=membership_unavailable');
        expect(sessionInfo.status).toBe(200);
      });

      it('ends the session and redirects with error session_expired when the core tokens cannot be refreshed', async () => {
        const agent = request.agent(createApp());
        await signIn(agent, 'core', 'my-client', -10);

        const res = await startTenantSignIn(agent);
        const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

        expect(res.headers.location).toBe('/sign-in-failed?error=session_expired');
        expect(sessionInfo.status).toBe(401);
        expect(axios.get).not.toHaveBeenCalled();
      });
    });
  });

  describe('GET /token-handler/v1/multi-tenant/clients/{clientId}/callback', () => {
    it('adds the tenant to the session and redirects to the success URL', async () => {
      const agent = request.agent(createApp());

      const res = await signIn(agent, 'my-tenant');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/signed-in');
      expect(String(res.headers['set-cookie'])).toContain('XSRF-TOKEN=');
    });

    it('adds the core realm to the session', async () => {
      const agent = request.agent(createApp());

      const res = await signIn(agent, 'core');
      const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

      expect(res.headers.location).toBe('/signed-in');
      expect(sessionInfo.body.tenants).toEqual([
        expect.objectContaining({ tenantId: 'core', authenticatedBy: 'my-client' }),
      ]);
    });

    it('signs in to the tenant when a tenant sign in is started after a core realm sign in was started', async () => {
      const agent = request.agent(createApp());
      await agent.get(
        `/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=core&callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      await signIn(agent, 'my-tenant');
      const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

      expect(sessionInfo.body.tenants).toEqual([expect.objectContaining({ tenantId: tenantId.toString() })]);
    });

    it("keeps the session for as long as the core realm's tokens once the user signs in to it", async () => {
      const agent = request.agent(createApp());
      await signIn(agent, 'my-tenant', 'my-client', 300, 1800);

      const res = await signIn(agent, 'core', 'my-client', 300, 7200);

      const expires = Date.parse(/Expires=([^;]+)/.exec(String(res.headers['set-cookie']))[1]);
      expect(expires - Date.now()).toBeGreaterThan(7000 * 1000);
    });

    it('redirects to the failure URL when sign in fails', async () => {
      const agent = request.agent(createApp());
      await agent.get(
        `/token-handler/v1/multi-tenant/clients/my-client/auth?tenant=my-tenant&callbackUrl=${encodeURIComponent(callbackUrl)}`,
      );

      const res = await agent.get('/token-handler/v1/multi-tenant/clients/my-client/callback?error=access_denied');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/sign-in-failed');
    });

    it('returns 400 without starting sign in on the session', async () => {
      const res = await request(createApp()).get('/token-handler/v1/multi-tenant/clients/my-client/callback?code=abc');

      expect(res.status).toBe(400);
    });
  });

  describe('GET /token-handler/v1/multi-tenant/session', () => {
    it("returns the user and every tenant on the session, keeping earlier tenants' tokens", async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get('/token-handler/v1/multi-tenant/session');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: '0a1b2c3d-4e5f-6789-abcd-ef0123456789',
        name: 'Test User',
        email: 'test.user@gov.ab.ca',
        tenants: [
          expect.objectContaining({ tenantId: tenantId.toString(), authenticatedBy: 'my-client' }),
          expect.objectContaining({ tenantId: otherTenantId.toString(), authenticatedBy: 'my-client' }),
        ],
      });
    });

    it('returns 401 when no user is signed in', async () => {
      const res = await request(createApp()).get('/token-handler/v1/multi-tenant/session');

      expect(res.status).toBe(401);
    });
  });

  describe('GET /token-handler/v1/multi-tenant/logout', () => {
    it('ends the session', async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get('/token-handler/v1/multi-tenant/logout');
      const after = await agent.get('/token-handler/v1/multi-tenant/session');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/');
      expect(after.status).toBe(401);
    });
  });

  describe('POST /token-handler/v1/multi-tenant/clients/{clientId}/core-registration', () => {
    const register = (
      token: string | null,
      client = 'my-client',
      body: object = { registrationToken: 'initial-access' },
    ) => {
      const req = request(createApp()).post(`/token-handler/v1/multi-tenant/clients/${client}/core-registration`);
      return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
    };

    beforeEach(() => {
      jest.mocked(axios.post).mockReset();
      coreRealmRepositoryMock.save.mockClear();
    });

    it('registers the client in the core realm and keeps its credentials for the core realm', async () => {
      jest.mocked(axios.post).mockResolvedValueOnce({
        data: {
          client_id: 'core-client-id',
          client_secret: 'core-client-secret',
          registration_client_uri: 'https://access.example.ca/auth/realms/core/clients-registrations/openid-connect/x',
          registration_access_token: 'core-registration-token',
        },
      });

      const res = await register('core-admin');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ registered: true });
      expect(axios.post).toHaveBeenCalledWith(
        'https://access.example.ca/auth/realms/core/clients-registrations/openid-connect',
        expect.objectContaining({ client_name: 'my-client', redirect_uris: [callbackUrl] }),
        { headers: { Authorization: 'Bearer initial-access' } },
      );
      expect(coreRealmRepositoryMock.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'my-client' }),
        expect.objectContaining({ realm: 'core', clientId: 'core-client-id' }),
      );
    });

    it('returns 400 without a registration token', async () => {
      const res = await register('core-admin', 'my-client', {});

      expect(res.status).toBe(400);
    });

    it('returns 401 without a bearer token', async () => {
      const res = await register(null);

      expect(res.status).toBe(401);
    });

    it('returns 403 for a core user without the token-handler-admin role', async () => {
      const res = await register('core-user');

      expect(res.status).toBe(403);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('returns 401 for a tenant realm token, even with the token-handler-admin role', async () => {
      const res = await register('tenant-admin');

      expect(res.status).toBe(401);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('returns 404 for a client that is not in the core configuration', async () => {
      const res = await register('core-admin', 'no-client');

      expect(res.status).toBe(404);
    });
  });

  describe('GET /token-handler/v1/multi-tenant/clients/{clientId}/registrations', () => {
    const getRegistration = (token: string | null, tenant = tenantId.toString()) => {
      const req = request(createApp()).get(
        `/token-handler/v1/multi-tenant/clients/workspace/registrations?tenantId=${encodeURIComponent(tenant)}`,
      );
      return token ? req.set('Authorization', `Bearer ${token}`) : req;
    };

    it("returns that the core configuration client isn't registered in the tenant's realm", async () => {
      const res = await getRegistration('core-admin');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ registered: false });
    });

    it("returns that the core configuration client is registered in the tenant's realm", async () => {
      repositoryMock.get.mockResolvedValueOnce(credentials);

      const res = await getRegistration('core-admin');

      expect(res.body).toEqual({ registered: true });
      expect(repositoryMock.get).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'workspace', core: true, tenantId }),
      );
    });

    it('returns 400 for a tenant name instead of a tenant ID', async () => {
      const res = await getRegistration('core-admin', 'my-tenant');

      expect(res.status).toBe(400);
    });

    it('returns 400 for a tenant ID given more than once', async () => {
      const tenant = encodeURIComponent(tenantId.toString());
      const res = await request(createApp())
        .get(`/token-handler/v1/multi-tenant/clients/workspace/registrations?tenantId=${tenant}&tenantId=${tenant}`)
        .set('Authorization', 'Bearer core-admin');

      expect(res.status).toBe(400);
    });

    it('returns 401 without a bearer token', async () => {
      const res = await getRegistration(null);

      expect(res.status).toBe(401);
    });

    it('returns 401 for a tenant realm token, even with the token-handler-admin role', async () => {
      const res = await getRegistration('tenant-admin');

      expect(res.status).toBe(401);
    });
  });

  describe('POST /token-handler/v1/multi-tenant/clients/{clientId}/registrations', () => {
    const register = (
      token: string | null,
      {
        client = 'workspace',
        tenant = tenantId.toString(),
        body = { registrationToken: 'tenant-initial-access' } as object,
      } = {},
    ) => {
      const req = request(createApp()).post(
        `/token-handler/v1/multi-tenant/clients/${client}/registrations?tenantId=${encodeURIComponent(tenant)}`,
      );
      return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
    };

    beforeEach(() => {
      jest.mocked(axios.post).mockReset();
      repositoryMock.save.mockClear();
      eventServiceMock.send.mockClear();
    });

    it("registers the core configuration client in the tenant's realm and sends the client-registered event", async () => {
      jest.mocked(axios.post).mockResolvedValueOnce({
        data: {
          client_id: 'tenant-client-id',
          client_secret: 'tenant-client-secret',
          registration_client_uri:
            'https://access.example.ca/auth/realms/my-realm/clients-registrations/openid-connect/y',
          registration_access_token: 'tenant-registration-token',
        },
      });

      const res = await register('core-admin');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ registered: true });
      expect(axios.post).toHaveBeenCalledWith(
        'https://access.example.ca/auth/realms/my-realm/clients-registrations/openid-connect',
        expect.objectContaining({ client_name: 'workspace', redirect_uris: ['https://workspace.example.ca/callback'] }),
        { headers: { Authorization: 'Bearer tenant-initial-access' } },
      );
      expect(repositoryMock.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'workspace', core: true }),
        expect.objectContaining({ realm: 'my-realm', clientId: 'tenant-client-id' }),
      );
      expect(eventServiceMock.send).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'client-registered', tenantId }),
      );
    });

    it('returns 400 without a registration token', async () => {
      const res = await register('core-admin', { body: {} });

      expect(res.status).toBe(400);
    });

    it('returns 401 without a bearer token', async () => {
      const res = await register(null);

      expect(res.status).toBe(401);
    });

    it('returns 401 for a tenant realm token, even with the token-handler-admin role', async () => {
      const res = await register('tenant-admin');

      expect(res.status).toBe(401);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('returns 400 for a tenant name instead of a tenant ID', async () => {
      const res = await register('core-admin', { tenant: 'my-tenant' });

      expect(res.status).toBe(400);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('returns 400 for a tenant ID given more than once', async () => {
      const tenant = encodeURIComponent(tenantId.toString());
      const res = await request(createApp())
        .post(`/token-handler/v1/multi-tenant/clients/workspace/registrations?tenantId=${tenant}&tenantId=${tenant}`)
        .set('Authorization', 'Bearer core-admin')
        .send({ registrationToken: 'tenant-initial-access' });

      expect(res.status).toBe(400);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('returns 404 for a tenant that does not exist', async () => {
      const res = await register('core-admin', {
        tenant: 'urn:ads:platform:tenant-service:v2:/tenants/no-such-tenant',
      });

      expect(res.status).toBe(404);
    });

    it("returns 404 for a tenant's own client, which only its tenant admins register", async () => {
      const res = await register('core-admin', { client: 'my-client' });

      expect(res.status).toBe(404);
      expect(axios.post).not.toHaveBeenCalled();
    });
  });

  describe('GET /token-handler/v1/multi-tenant/tenants/{tenant}/targets/{targetId}/{targetPath}', () => {
    it("proxies the request with the user's token in the tenant in the path", async () => {
      const { agent } = await signInToBothTenants();

      const first = await agent.get('/token-handler/v1/multi-tenant/tenants/my-tenant/targets/form-service/forms');
      const other = await agent.get(
        '/token-handler/v1/multi-tenant/tenants/other-tenant/targets/form-service/forms?top=10',
      );

      expect(first.status).toBe(200);
      expect(other.status).toBe(200);
      expect(other.body).toEqual({ path: '/api/forms' });
      expect(upstreamRequests).toEqual([
        { method: 'GET', path: '/api/forms', authorization: 'Bearer my-tenant-id-access-token' },
        { method: 'GET', path: '/api/forms', authorization: 'Bearer other-tenant-id-access-token' },
      ]);
    });

    it('accepts the tenant URN', async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get(
        `/token-handler/v1/multi-tenant/tenants/${encodeURIComponent(otherTenantId.toString())}/targets/form-service/forms`,
      );

      expect(res.status).toBe(200);
      expect(upstreamRequests).toEqual([
        expect.objectContaining({ authorization: 'Bearer other-tenant-id-access-token' }),
      ]);
    });

    it('returns 400 for a path with an encoded path separator', async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get('/token-handler/v1/multi-tenant/tenants/my-tenant/targets/form-service/..%2Fsecrets');

      expect(res.status).toBe(400);
      expect(upstreamRequests).toHaveLength(0);
    });

    it('returns 401 when the user is not signed in to the tenant on the session', async () => {
      const agent = request.agent(createApp());
      await signIn(agent, 'my-tenant');

      const res = await agent.get('/token-handler/v1/multi-tenant/tenants/other-tenant/targets/form-service/forms');

      expect(res.status).toBe(401);
      expect(upstreamRequests).toHaveLength(0);
    });

    it('returns 401 when no user is signed in', async () => {
      const res = await request(createApp()).get(
        '/token-handler/v1/multi-tenant/tenants/my-tenant/targets/form-service/forms',
      );

      expect(res.status).toBe(401);
    });

    it("returns 401 and drops only that tenant's tokens when they cannot be refreshed", async () => {
      const agent = request.agent(createApp());
      await signIn(agent, 'my-tenant');
      // The unregistered client has no credentials, so its expiring tokens cannot be refreshed.
      await signIn(agent, 'other-tenant', 'unregistered-client', 30);

      const failed = await agent.get('/token-handler/v1/multi-tenant/tenants/other-tenant/targets/form-service/forms');
      const kept = await agent.get('/token-handler/v1/multi-tenant/tenants/my-tenant/targets/form-service/forms');
      const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

      expect(failed.status).toBe(401);
      expect(kept.status).toBe(200);
      expect(sessionInfo.body.tenants).toEqual([expect.objectContaining({ tenantId: tenantId.toString() })]);
    });

    it('returns 404 for a tenant that does not exist', async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get('/token-handler/v1/multi-tenant/tenants/no-such-tenant/targets/form-service/forms');

      expect(res.status).toBe(404);
    });

    describe('for the core realm', () => {
      beforeEach(() => {
        jest.mocked(axios.get).mockReset();
        coreRealmRepositoryMock.get.mockClear();
      });

      it("proxies the request with the user's core realm token and the core realm client's target", async () => {
        const agent = request.agent(createApp());
        await signIn(agent, 'core');

        const res = await agent.get('/token-handler/v1/multi-tenant/tenants/core/targets/form-service/forms');

        expect(res.status).toBe(200);
        expect(upstreamRequests).toEqual([
          { method: 'GET', path: '/api/forms', authorization: 'Bearer core-access-token' },
        ]);
      });

      it('returns 401 when the user is not signed in to the core realm on the session', async () => {
        const agent = request.agent(createApp());
        await signIn(agent, 'my-tenant');

        const res = await agent.get('/token-handler/v1/multi-tenant/tenants/core/targets/form-service/forms');

        expect(res.status).toBe(401);
        expect(upstreamRequests).toHaveLength(0);
      });

      it("ends the whole session when the core realm's tokens cannot be refreshed", async () => {
        jest.mocked(axios.get).mockResolvedValueOnce({
          data: { results: [{ id: tenantId.toString(), userId: '0a1b2c3d-4e5f-6789-abcd-ef0123456789' }] },
        });
        const agent = request.agent(createApp());
        // Expiring within a minute, so the proxy refreshes it; the core realm client has no credentials to refresh with.
        await signIn(agent, 'core', 'my-client', 45);
        await signIn(agent, 'my-tenant');

        const res = await agent.get('/token-handler/v1/multi-tenant/tenants/core/targets/form-service/forms');
        const sessionInfo = await agent.get('/token-handler/v1/multi-tenant/session');

        expect(res.status).toBe(401);
        expect(coreRealmRepositoryMock.get).toHaveBeenCalled();
        expect(sessionInfo.status).toBe(401);
      });
    });

    it("returns 404 for a target that is not a target of the tenant's client", async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent.get('/token-handler/v1/multi-tenant/tenants/my-tenant/targets/file-service/files');

      expect(res.status).toBe(404);
    });
  });

  describe('POST /token-handler/v1/multi-tenant/tenants/{tenant}/targets/{targetId}/{targetPath}', () => {
    it("proxies the request with the CSRF token and the user's token in the tenant", async () => {
      const { agent, csrfToken } = await signInToBothTenants();

      const res = await agent
        .post('/token-handler/v1/multi-tenant/tenants/other-tenant/targets/form-service/forms')
        .set('X-XSRF-TOKEN', csrfToken)
        .send({ definitionId: 'my-form-definition' });

      expect(res.status).toBe(200);
      expect(upstreamRequests).toEqual([
        { method: 'POST', path: '/api/forms', authorization: 'Bearer other-tenant-id-access-token' },
      ]);
    });

    it('returns 400 without the CSRF token', async () => {
      const { agent } = await signInToBothTenants();

      const res = await agent
        .post('/token-handler/v1/multi-tenant/tenants/other-tenant/targets/form-service/forms')
        .send({});

      expect(res.status).toBe(400);
      expect(upstreamRequests).toHaveLength(0);
    });
  });
});
