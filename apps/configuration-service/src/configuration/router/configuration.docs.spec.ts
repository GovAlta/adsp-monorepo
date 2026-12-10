import { adspId, AdspId, User } from '@abgov/adsp-service-sdk';
import { AjvValidationService, ConflictError, createErrorHandler, InvalidOperationError } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import * as express from 'express';
import { Express } from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { Logger } from 'winston';
import { ConfigurationEntity } from '../model';
import { ConfigurationServiceRoles, DirectoryServiceRoles, ExportServiceRoles } from '../roles';
import { createConfigurationRouter } from './configuration';

// Verifies the request validation, roles, and error responses documented in configuration.swagger.yml by sending
// requests through the router with the real error handler.
describe('configuration router documented behaviour', () => {
  const serviceId = adspId`urn:ads:platform:configuration-service`;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const documented = createDocumentedResponseRecorder(join(__dirname, 'configuration.swagger.yml'));

  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const repositoryMock = {
    find: jest.fn(),
    get: jest.fn(),
    delete: jest.fn(),
    getRevisions: jest.fn(),
    saveRevision: jest.fn(),
    getActiveRevision: jest.fn(),
    setActiveRevision: jest.fn(),
    setActiveRevisionForward: jest.fn(),
    createRevision: jest.fn(),
  };
  const eventServiceMock = { send: jest.fn() };
  const validationService = new AjvValidationService(loggerMock);

  // Definitions registered in the core configuration of the configuration service.
  const definitions = {
    'app:public-settings': { anonymousRead: true, configurationSchema: { type: 'object' } },
    'app:settings': {
      configurationSchema: {
        type: 'object',
        properties: { theme: { type: 'string' } },
        additionalProperties: false,
      },
    },
  };

  const entity = <C>(namespace: string, name: string, configuration: C, entityTenantId?: AdspId) =>
    new ConfigurationEntity(
      namespace,
      name,
      loggerMock,
      repositoryMock as never,
      validationService,
      { revision: 1, created: new Date(), lastUpdated: new Date(), configuration },
      entityTenantId,
      definitions[`${namespace}:${name}`],
    );

  const user = (id: string, roles: string[], overrides: Partial<User> = {}) =>
    ({ id, name: id, tenantId, isCore: false, roles, ...overrides }) as User;
  const admin = user('admin', [ConfigurationServiceRoles.ConfigurationAdmin]);
  const configuredService = user('service', [ConfigurationServiceRoles.ConfiguredService]);
  const reader = user('reader', [ConfigurationServiceRoles.Reader]);
  const plain = user('plain', []);

  const coreUser = (id: string, roles: string[]) => user(id, roles, { isCore: true, tenantId: undefined });

  // The tenant handler sets the tenant from the token of tenant users, and from tenantId for core users.
  function createApp(
    currentUser: User | null,
    requestTenantId: AdspId | null = currentUser ? tenantId : null,
  ): Express {
    const app = express();
    app.use(documented.middleware);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = currentUser;
      // Passport always sets isAuthenticated on the request, including for anonymous requests.
      req.isAuthenticated = (() => !!currentUser) as typeof req.isAuthenticated;
      req.tenant = requestTenantId ? ({ id: requestTenantId } as typeof req.tenant) : undefined;
      next();
    });
    app.use(
      '/configuration/v2',
      createConfigurationRouter({
        serviceId,
        logger: loggerMock,
        eventService: eventServiceMock,
        configuration: repositoryMock as never,
      } as never),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  afterEach(async () => {
    await documented.assertDocumented();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    repositoryMock.get.mockImplementation((namespace: string, name: string, getTenantId?: AdspId) =>
      Promise.resolve(
        namespace === serviceId.namespace && name === serviceId.service
          ? entity(namespace, name, getTenantId ? {} : definitions)
          : entity(namespace, name, { theme: 'dark' }, getTenantId),
      ),
    );
    repositoryMock.find.mockResolvedValue({ results: [], page: { size: 0 } });
    repositoryMock.getRevisions.mockResolvedValue({ results: [], page: { size: 0 } });
    repositoryMock.saveRevision.mockImplementation((_entity, revision) => Promise.resolve(revision));
    repositoryMock.createRevision.mockImplementation((_entity, revision) => Promise.resolve(revision));
    repositoryMock.setActiveRevisionForward.mockImplementation((_entity, revision) =>
      Promise.resolve({ revision, configuration: {} }),
    );
    repositoryMock.getActiveRevision.mockResolvedValue(null);
    repositoryMock.setActiveRevision.mockImplementation((_entity, revision) =>
      Promise.resolve({ revision, configuration: {} }),
    );
    repositoryMock.delete.mockResolvedValue(true);
  });

  describe('GET /configuration/:namespace', () => {
    it.each([
      ['configuration-admin', admin],
      ['configured-service', configuredService],
      ['export-job', user('export', [ExportServiceRoles.ExportJob])],
    ])('allows the %s role and defaults top to 10', async (_role, currentUser) => {
      const res = await request(createApp(currentUser)).get('/configuration/v2/configuration/app');
      expect(res.status).toBe(200);
      expect(repositoryMock.find).toHaveBeenCalledWith(
        expect.objectContaining({ namespaceEquals: 'app', tenantIdEquals: tenantId }),
        10,
        undefined,
      );
    });

    it('responds 403 for the configuration-reader role', async () => {
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app');
      expect(res.status).toBe(403);
    });

    it.each(['top=0', 'top=1001', 'includeActive=yes', 'criteria=not-json', 'after=zzz'])(
      'responds 400 for %s',
      async (query) => {
        const res = await request(createApp(admin)).get(`/configuration/v2/configuration/app?${query}`);
        expect(res.status).toBe(400);
      },
    );

    it('accepts top=1000', async () => {
      const res = await request(createApp(admin)).get('/configuration/v2/configuration/app?top=1000');
      expect(res.status).toBe(200);
    });

    it('responds 400 for a namespace with invalid characters', async () => {
      const res = await request(createApp(admin)).get('/configuration/v2/configuration/app.settings');
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null)).get('/configuration/v2/configuration/app');
      expect(res.status).toBe(401);
    });

    it('finds the configuration of the tenant in tenantId for a core user with only the configuration-admin role', async () => {
      const res = await request(
        createApp(coreUser('core', [ConfigurationServiceRoles.ConfigurationAdmin]), tenantId),
      ).get('/configuration/v2/configuration/app');
      expect(res.status).toBe(200);
      expect(repositoryMock.find.mock.calls.at(-1)[0].tenantIdEquals).toBe(tenantId);
    });

    it('responds 403 for a core user with only the configuration-reader role', async () => {
      const res = await request(createApp(coreUser('core', [ConfigurationServiceRoles.Reader]), tenantId)).get(
        '/configuration/v2/configuration/app',
      );
      expect(res.status).toBe(403);
    });

    it('filters by registeredId', async () => {
      const res = await request(createApp(admin)).get('/configuration/v2/configuration/app?registeredId=my-service');
      expect(res.status).toBe(200);
      expect(repositoryMock.find.mock.calls.at(-1)[0].registeredIdEquals).toBe('my-service');
    });

    it('finds core configuration for a core user without tenantId', async () => {
      const res = await request(createApp(coreUser('core', [ConfigurationServiceRoles.ConfiguredService]), null)).get(
        '/configuration/v2/configuration/app',
      );
      expect(res.status).toBe(200);
      expect(repositoryMock.find.mock.calls.at(-1)[0].tenantIdEquals).toBeUndefined();
    });

    it('does not let criteria override the tenant', async () => {
      const otherTenant = 'urn:ads:platform:tenant-service:v2:/tenants/other';
      const res = await request(createApp(admin)).get(
        `/configuration/v2/configuration/app?criteria=${encodeURIComponent(JSON.stringify({ tenantIdEquals: otherTenant }))}`,
      );
      expect(res.status).toBe(200);
      expect(repositoryMock.find.mock.calls.at(-1)[0].tenantIdEquals).toBe(tenantId);
    });
  });

  describe('GET /configuration/:namespace/:name', () => {
    it.each([
      ['configuration-reader', reader],
      ['configuration-admin', admin],
      ['configured-service', configuredService],
      ['resource-resolver', user('resolver', [DirectoryServiceRoles.ResourceResolver])],
      ['export-job', user('export', [ExportServiceRoles.ExportJob])],
    ])('allows the %s role', async (_role, currentUser) => {
      const res = await request(createApp(currentUser)).get('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ namespace: 'app', name: 'settings', active: null });
    });

    it('responds 403 without a configuration role', async () => {
      const res = await request(createApp(plain)).get('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(403);
    });

    it('reads core configuration with the core query parameter', async () => {
      await request(createApp(admin)).get('/configuration/v2/configuration/app/settings?core');
      expect(repositoryMock.get).toHaveBeenLastCalledWith('app', 'settings', null, expect.anything());
    });

    it('responds 400 for a name longer than 50 characters', async () => {
      const res = await request(createApp(admin)).get(`/configuration/v2/configuration/app/${'a'.repeat(51)}`);
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null)).get('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(401);
    });

    it('reads tenant configuration for a core user with tenantId', async () => {
      const res = await request(createApp(coreUser('core', [ConfigurationServiceRoles.Reader]), tenantId)).get(
        `/configuration/v2/configuration/app/settings?tenantId=${encodeURIComponent(tenantId.toString())}`,
      );
      expect(res.status).toBe(200);
      expect(repositoryMock.get).toHaveBeenLastCalledWith('app', 'settings', tenantId, expect.anything());
    });

    it('reads core configuration for a core user without tenantId', async () => {
      const res = await request(createApp(coreUser('core', [ConfigurationServiceRoles.Reader]), null)).get(
        '/configuration/v2/configuration/app/settings',
      );
      expect(res.status).toBe(200);
      expect(repositoryMock.get).toHaveBeenLastCalledWith('app', 'settings', undefined, expect.anything());
    });

    it('responds 403 for a tenant user reading configuration of another tenant', async () => {
      const otherTenantUser = user('other', [ConfigurationServiceRoles.Reader], {
        tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/other`,
      });
      const res = await request(createApp(otherTenantUser, tenantId)).get(
        '/configuration/v2/configuration/app/settings',
      );
      expect(res.status).toBe(403);
    });
  });

  describe('PATCH /configuration/:namespace/:name', () => {
    it.each([
      ['configuration-admin', admin],
      ['configured-service', configuredService],
    ])('allows the %s role to update the latest revision without creating a revision', async (_role, currentUser) => {
      const res = await request(createApp(currentUser))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'UPDATE', update: { theme: 'light' } });
      expect(res.status).toBe(200);
      expect(res.body.latest).toMatchObject({ revision: 1, configuration: { theme: 'light' } });
    });

    it('responds 403 for the configuration-reader role', async () => {
      const res = await request(createApp(reader))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'REPLACE', configuration: { theme: 'light' } });
      expect(res.status).toBe(403);
    });

    it('responds 400 when the result does not match the definition schema', async () => {
      const res = await request(createApp(admin))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'UPDATE', update: { unexpected: true } });
      expect(res.status).toBe(400);
      expect(repositoryMock.saveRevision).not.toHaveBeenCalled();
    });

    it.each([
      ['an unrecognized operation', { operation: 'MERGE' }],
      ['REPLACE without configuration', { operation: 'REPLACE' }],
      ['UPDATE without update', { operation: 'UPDATE' }],
      ['DELETE without property', { operation: 'DELETE' }],
    ])('responds 400 for %s', async (_case, body) => {
      const res = await request(createApp(admin)).patch('/configuration/v2/configuration/app/settings').send(body);
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'UPDATE', update: { theme: 'light' } });
      expect(res.status).toBe(401);
    });

    it('replaces the latest revision', async () => {
      const res = await request(createApp(admin))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'REPLACE', configuration: { theme: 'light' } });
      expect(res.status).toBe(200);
      expect(res.body.latest.configuration).toEqual({ theme: 'light' });
    });

    it('removes a property with DELETE', async () => {
      const res = await request(createApp(admin))
        .patch('/configuration/v2/configuration/app/settings')
        .send({ operation: 'DELETE', property: 'theme' });
      expect(res.status).toBe(200);
      expect(res.body.latest.configuration).toEqual({});
    });
  });

  describe('POST /configuration/:namespace/:name', () => {
    it('allows the configuration-admin role to create a revision', async () => {
      const res = await request(createApp(admin))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'CREATE-REVISION' });
      expect(res.status).toBe(200);
      expect(res.body.latest.revision).toBe(2);
    });

    it('moves the active revision forward only with forwardOnly', async () => {
      repositoryMock.setActiveRevisionForward.mockResolvedValueOnce({ revision: 1, configuration: {} });

      const res = await request(createApp(admin))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'SET-ACTIVE-REVISION', revision: 1, forwardOnly: true });

      expect(res.status).toBe(200);
      expect(repositoryMock.setActiveRevisionForward).toHaveBeenCalledWith(expect.anything(), 1);
      expect(repositoryMock.setActiveRevision).not.toHaveBeenCalled();
    });

    it('responds 400 when forwardOnly is not a boolean', async () => {
      const res = await request(createApp(admin))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'SET-ACTIVE-REVISION', revision: 1, forwardOnly: 'yes' });

      expect(res.status).toBe(400);
    });

    it('allows the configuration-admin role to set the active revision', async () => {
      const res = await request(createApp(admin))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'SET-ACTIVE-REVISION', revision: 1 });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ namespace: 'app', name: 'settings', active: 1 });
    });

    describe('CREATE-REVISION with a precondition', () => {
      const lastUpdated = new Date('2026-12-10T16:20:00.123Z');
      const settings = (latest?: { revision: number; lastUpdated: Date }) =>
        new ConfigurationEntity(
          'app',
          'settings',
          loggerMock,
          repositoryMock as never,
          validationService,
          latest ? { ...latest, created: lastUpdated, configuration: { theme: 'dark' } } : undefined,
          tenantId,
          definitions['app:settings'],
        );
      const post = (body: Record<string, unknown>) =>
        request(createApp(admin)).post('/configuration/v2/configuration/app/settings').send(body);

      beforeEach(() => {
        repositoryMock.get.mockResolvedValue(settings({ revision: 1, lastUpdated }));
      });

      it('creates the next revision with the given configuration and makes it active', async () => {
        const res = await post({
          operation: 'CREATE-REVISION',
          expectedRevision: 1,
          expectedLastUpdated: lastUpdated.toISOString(),
          configuration: { theme: 'light' },
          setActive: true,
        });

        expect(res.status).toBe(200);
        expect(res.body.latest.revision).toBe(2);
        expect(res.body.latest.configuration).toEqual({ theme: 'light' });
        expect(repositoryMock.setActiveRevisionForward).toHaveBeenCalledWith(expect.anything(), 2);
      });

      it('creates revision 0 when expectedRevision is null and no revision exists', async () => {
        repositoryMock.get.mockResolvedValue(settings());

        const res = await post({ operation: 'CREATE-REVISION', expectedRevision: null, configuration: {} });

        expect(res.status).toBe(200);
        expect(res.body.latest.revision).toBe(0);
      });

      it.each([
        ['expectedRevision is not the latest revision', { expectedRevision: 0 }],
        ['expectedRevision is null and a revision exists', { expectedRevision: null }],
        ['expectedLastUpdated is not the latest lastUpdated', { expectedRevision: 1, expectedLastUpdated: '2026-12-10T16:21:00.000Z' }],
      ])('responds 409 when %s', async (_case, precondition) => {
        const res = await post({ operation: 'CREATE-REVISION', ...precondition });

        expect(res.status).toBe(409);
        expect(repositoryMock.createRevision).not.toHaveBeenCalled();
      });

      it('responds 409 when expectedRevision is a string of an older revision', async () => {
        const res = await post({ operation: 'CREATE-REVISION', expectedRevision: '0' });

        expect(res.status).toBe(409);
        expect(repositoryMock.createRevision).not.toHaveBeenCalled();
      });

      it('responds 409 when the revision already exists', async () => {
        repositoryMock.createRevision.mockRejectedValueOnce(new ConflictError('Revision 2 already exists.'));

        const res = await post({ operation: 'CREATE-REVISION', expectedRevision: 1 });

        expect(res.status).toBe(409);
      });

      it('responds 400 when the configuration does not match the definition schema', async () => {
        const res = await post({ operation: 'CREATE-REVISION', configuration: { theme: 5 } });

        expect(res.status).toBe(400);
        expect(repositoryMock.createRevision).not.toHaveBeenCalled();
      });

      it.each([
        ['expectedRevision is not a number', { expectedRevision: 'x' }],
        ['expectedRevision is negative', { expectedRevision: -1 }],
        ['expectedLastUpdated is not a date-time', { expectedLastUpdated: 'yesterday' }],
        ['configuration is not an object', { configuration: 'text' }],
        ['setActive is not a boolean', { setActive: 'yes' }],
      ])('responds 400 when %s', async (_case, fields) => {
        const res = await post({ operation: 'CREATE-REVISION', ...fields });

        expect(res.status).toBe(400);
      });
    });

    it.each(['CREATE-REVISION', 'SET-ACTIVE-REVISION'])(
      'responds 403 for the configured-service role with %s',
      async (operation) => {
        const res = await request(createApp(configuredService))
          .post('/configuration/v2/configuration/app/settings')
          .send({ operation, revision: 1 });
        expect(res.status).toBe(403);
      },
    );

    it.each([
      ['an unrecognized operation', { operation: 'DELETE' }],
      ['SET-ACTIVE-REVISION without revision', { operation: 'SET-ACTIVE-REVISION' }],
      ['a revision that is not a number', { operation: 'SET-ACTIVE-REVISION', revision: 'one' }],
    ])('responds 400 for %s', async (_case, body) => {
      const res = await request(createApp(admin)).post('/configuration/v2/configuration/app/settings').send(body);
      expect(res.status).toBe(400);
    });

    it('responds 400 when the revision to set as active does not exist', async () => {
      repositoryMock.setActiveRevision.mockRejectedValueOnce(
        new InvalidOperationError('Specified revision 9 to set as active cannot be found.'),
      );
      const res = await request(createApp(admin))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'SET-ACTIVE-REVISION', revision: 9 });
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null))
        .post('/configuration/v2/configuration/app/settings')
        .send({ operation: 'CREATE-REVISION' });
      expect(res.status).toBe(401);
    });
  });

  describe('DELETE /configuration/:namespace/:name', () => {
    it('allows the configuration-admin role', async () => {
      const res = await request(createApp(admin)).delete('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ deleted: true });
    });

    it('responds 403 for the configured-service role', async () => {
      const res = await request(createApp(configuredService)).delete('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(403);
      expect(repositoryMock.delete).not.toHaveBeenCalled();
    });

    it('responds with deleted false when there is nothing to delete', async () => {
      repositoryMock.delete.mockResolvedValueOnce(false);
      const res = await request(createApp(admin)).delete('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ deleted: false });
      expect(eventServiceMock.send).not.toHaveBeenCalled();
    });

    it('responds 400 for a namespace with invalid characters', async () => {
      const res = await request(createApp(admin)).delete('/configuration/v2/configuration/app.settings/settings');
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null)).delete('/configuration/v2/configuration/app/settings');
      expect(res.status).toBe(401);
    });
  });

  describe.each(['active', 'latest'])('GET /configuration/:namespace/:name/%s', (path) => {
    it('allows the configuration-reader role', async () => {
      const res = await request(createApp(reader)).get(`/configuration/v2/configuration/app/settings/${path}`);
      expect(res.status).toBe(200);
    });

    it('responds 403 without a configuration role', async () => {
      const res = await request(createApp(plain)).get(`/configuration/v2/configuration/app/settings/${path}`);
      expect(res.status).toBe(403);
    });

    it('allows an anonymous request for a definition with anonymousRead, using the tenant query parameter', async () => {
      const res = await request(createApp(null)).get(
        `/configuration/v2/configuration/app/public-settings/${path}?tenant=${encodeURIComponent(tenantId.toString())}`,
      );
      expect(res.status).toBe(200);
      const [namespace, name, getTenantId] = repositoryMock.get.mock.calls.at(-1);
      expect([namespace, name, getTenantId?.toString()]).toEqual(['app', 'public-settings', tenantId.toString()]);
    });

    it('responds 401 for an anonymous request for a definition without anonymousRead', async () => {
      const res = await request(createApp(null)).get(
        `/configuration/v2/configuration/app/settings/${path}?tenant=${encodeURIComponent(tenantId.toString())}`,
      );
      expect(res.status).toBe(401);
    });

    it('rate limits anonymous requests', async () => {
      const app = createApp(null);
      const url = `/configuration/v2/configuration/app/public-settings/${path}?tenant=${encodeURIComponent(
        tenantId.toString(),
      )}`;
      for (let i = 0; i < 200; i++) {
        await request(app).get(url);
      }
      const res = await request(app).get(url);
      expect(res.status).toBe(429);
    });

    it('does not rate limit authenticated requests', async () => {
      const app = createApp(reader);
      const url = `/configuration/v2/configuration/app/settings/${path}`;
      for (let i = 0; i < 200; i++) {
        await request(app).get(url);
      }
      const res = await request(app).get(url);
      expect(res.status).toBe(200);
    });

    it('reads core configuration for an anonymous request without the tenant query parameter', async () => {
      const res = await request(createApp(null)).get(`/configuration/v2/configuration/app/public-settings/${path}`);
      expect(res.status).toBe(200);
      expect(repositoryMock.get.mock.calls.at(-1).slice(0, 3)).toEqual(['app', 'public-settings', undefined]);
    });

    it('responds 400 for an anonymous request with a tenant that is not a URN', async () => {
      const res = await request(createApp(null)).get(
        `/configuration/v2/configuration/app/public-settings/${path}?tenant=my-tenant`,
      );
      expect(res.status).toBe(400);
    });

    it('responds 400 for an anonymous request with a tenant URN that has too many parts', async () => {
      const res = await request(createApp(null)).get(
        `/configuration/v2/configuration/app/public-settings/${path}?tenant=urn:ads:a:b:c:d:e`,
      );
      expect(res.status).toBe(400);
      expect(res.body.errorMessage).toContain('urn:ads:a:b:c:d:e');
    });
  });

  describe('GET /configuration/:namespace/:name/active', () => {
    it('responds with an empty body when there is no active revision', async () => {
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/active');
      expect(res.status).toBe(200);
      expect(res.text).toBe('');
    });

    it('responds with the latest revision with orLatest when there is no active revision', async () => {
      const res = await request(createApp(reader)).get(
        '/configuration/v2/configuration/app/settings/active?orLatest=true',
      );
      expect(res.body).toMatchObject({ revision: 1, configuration: { theme: 'dark' } });
    });
  });

  describe('GET /configuration/:namespace/:name/latest', () => {
    it('responds with the configuration of the latest revision', async () => {
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/latest');
      expect(res.body).toEqual({ theme: 'dark' });
    });

    it('responds with an empty object when there is no configuration', async () => {
      repositoryMock.get.mockImplementation((namespace: string, name: string, getTenantId?: AdspId) =>
        Promise.resolve(
          namespace === serviceId.namespace
            ? entity(namespace, name, definitions)
            : new ConfigurationEntity(
                namespace,
                name,
                loggerMock,
                repositoryMock as never,
                validationService,
                null,
                getTenantId,
              ),
        ),
      );
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/latest');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
    });
  });

  describe('GET /configuration/:namespace/:name/revisions', () => {
    it('defaults top to 10', async () => {
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/revisions');
      expect(res.status).toBe(200);
      expect(repositoryMock.getRevisions).toHaveBeenCalledWith(expect.anything(), 10, null, {});
    });

    it.each(['top=0', 'top=5001', 'criteria=not-json', 'after=not-a-cursor'])('responds 400 for %s', async (query) => {
      const res = await request(createApp(reader)).get(
        `/configuration/v2/configuration/app/settings/revisions?${query}`,
      );
      expect(res.status).toBe(400);
    });

    it('responds 403 without a configuration role', async () => {
      const res = await request(createApp(plain)).get('/configuration/v2/configuration/app/settings/revisions');
      expect(res.status).toBe(403);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null)).get('/configuration/v2/configuration/app/settings/revisions');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /configuration/:namespace/:name/revisions/:revision', () => {
    it('responds with the configuration of the revision', async () => {
      repositoryMock.getRevisions.mockResolvedValueOnce({
        results: [{ revision: 0, configuration: { theme: 'light' } }],
      });
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/revisions/0');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ theme: 'light' });
    });

    it('responds 404 for an unknown revision', async () => {
      const res = await request(createApp(reader)).get('/configuration/v2/configuration/app/settings/revisions/9');
      expect(res.status).toBe(404);
    });

    it.each(['-1', 'one'])('responds 400 for revision %s', async (revision) => {
      const res = await request(createApp(reader)).get(
        `/configuration/v2/configuration/app/settings/revisions/${revision}`,
      );
      expect(res.status).toBe(400);
    });

    it('responds 401 without an authenticated user', async () => {
      const res = await request(createApp(null)).get('/configuration/v2/configuration/app/settings/revisions/0');
      expect(res.status).toBe(401);
    });

    it('responds 403 without a configuration role', async () => {
      const res = await request(createApp(plain)).get('/configuration/v2/configuration/app/settings/revisions/0');
      expect(res.status).toBe(403);
    });
  });
});
