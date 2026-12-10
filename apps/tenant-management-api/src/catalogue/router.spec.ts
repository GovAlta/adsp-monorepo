import { ConflictError, createErrorHandler } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import { emptyCatalogue, PermissionCatalogue, StoredCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import * as express from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { applyCatalogueBodyParser, CATALOGUE_API_PATH } from './index';
import { CatalogueStore, createCatalogueRouter } from './router';

describe('permission catalogue router', () => {
  const documented = createDocumentedResponseRecorder(join(__dirname, 'router.swagger.yml'));
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const now = new Date('2026-12-10T16:20:00.000Z');
  const lastUpdated = '2026-12-10T16:00:00.000Z';

  const adspAdmin = { id: 'admin-1', name: 'Jane Admin', isCore: true, roles: ['adsp-admin'] };
  const tenantAdmin = {
    id: 'tenant-1',
    name: 'Tenant Admin',
    isCore: false,
    roles: ['tenant-admin', 'configuration-admin', 'adsp-admin'],
  };
  const coreUser = { id: 'core-1', name: 'Core User', isCore: true, roles: ['configuration-admin'] };

  const store: jest.Mocked<CatalogueStore> = { get: jest.fn(), create: jest.fn(), activate: jest.fn() };
  const stored = (overrides: Partial<StoredCatalogue> = {}): StoredCatalogue => ({
    revision: 4,
    lastUpdated,
    activeRevision: 4,
    catalogue: formCatalogue(),
    ...overrides,
  });

  function createApp(user: unknown = adspAdmin) {
    const app = express();
    app.use(documented.middleware);
    applyCatalogueBodyParser(app);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = user as never;
      next();
    });
    app.use(CATALOGUE_API_PATH, createCatalogueRouter({ logger: logger as never, store, now: () => now }));
    app.use(createErrorHandler(logger as never));
    return app;
  }

  const put = (body: Record<string, unknown>, user: unknown = adspAdmin) =>
    request(createApp(user)).put(`${CATALOGUE_API_PATH}/catalogue`).send(body);

  beforeEach(() => {
    jest.resetAllMocks();
    store.get.mockResolvedValue(stored());
    store.create.mockResolvedValue({ revision: 5, lastUpdated: '2026-12-10T16:20:00.500Z' });
  });

  afterEach(async () => {
    await documented.assertDocumented();
  });

  describe('access', () => {
    it.each([
      ['a tenant admin, even with a tenant-realm adsp-admin role', tenantAdmin],
      ['a core user without adsp-admin', coreUser],
    ])('responds 403 for %s', async (_case, user) => {
      await request(createApp(user)).get(`${CATALOGUE_API_PATH}/catalogue`).expect(403);
      await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue: formCatalogue() }, user).expect(
        403,
      );
      expect(store.get).not.toHaveBeenCalled();
    });

    it('responds 200 for a core user with adsp-admin', async () => {
      await request(createApp()).get(`${CATALOGUE_API_PATH}/catalogue`).expect(200);
    });
  });

  describe('GET /catalogue', () => {
    it('returns the stored catalogue', async () => {
      const res = await request(createApp()).get(`${CATALOGUE_API_PATH}/catalogue`).expect(200);

      expect(res.body).toEqual(stored());
    });

    it('returns nulls and an empty catalogue when no catalogue exists', async () => {
      store.get.mockResolvedValueOnce({
        revision: null,
        lastUpdated: null,
        activeRevision: null,
        catalogue: emptyCatalogue(),
      });

      const res = await request(createApp()).get(`${CATALOGUE_API_PATH}/catalogue`).expect(200);

      expect(res.body).toEqual({ revision: null, lastUpdated: null, activeRevision: null, catalogue: emptyCatalogue() });
    });
  });

  describe('PUT /catalogue', () => {
    const changed = (): PermissionCatalogue => {
      const catalogue = formCatalogue();
      catalogue.permissions[0].description = 'Retrieve form definitions.';
      return catalogue;
    };

    it('saves a changed catalogue as a new active revision with lastChange from the token', async () => {
      const res = await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue: changed() }).expect(200);

      expect(store.create).toHaveBeenCalledWith(
        { ...changed(), lastChange: { userId: 'admin-1', userName: 'Jane Admin', at: now.toISOString() } },
        4,
        lastUpdated,
      );
      expect(res.body).toEqual({ revision: 5, lastUpdated: '2026-12-10T16:20:00.500Z', changed: true });
    });

    it('replaces a lastChange that the client sent', async () => {
      const catalogue = { ...changed(), lastChange: { userId: 'someone', userName: 'Someone', at: lastUpdated } };

      await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue }).expect(200);

      expect(store.create.mock.calls[0][0].lastChange).toEqual({
        userId: 'admin-1',
        userName: 'Jane Admin',
        at: now.toISOString(),
      });
    });

    it('logs the user, the revisions and the changed permission IDs', async () => {
      await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue: changed() }).expect(200);

      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('formDefinition.read'),
        expect.objectContaining({ context: 'permission-catalogue-router', user: 'Jane Admin (ID: admin-1)' }),
      );
      expect(logger.info.mock.calls[0][0]).toContain('revision 5');
    });

    it('makes no revision when only lastChange differs', async () => {
      const catalogue = { ...formCatalogue(), lastChange: { userId: 'x', userName: 'X', at: lastUpdated } };

      const res = await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue }).expect(200);

      expect(res.body).toEqual({ revision: 4, lastUpdated, changed: false });
      expect(store.create).not.toHaveBeenCalled();
      expect(store.activate).not.toHaveBeenCalled();
    });

    it('activates the latest revision when the content is unchanged but an older revision is active', async () => {
      store.get.mockResolvedValueOnce(stored({ activeRevision: 3 }));

      await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue: formCatalogue() }).expect(200);

      expect(store.activate).toHaveBeenCalledWith(4);
      expect(store.create).not.toHaveBeenCalled();
    });

    it('creates revision 0 when no catalogue exists', async () => {
      store.get.mockResolvedValueOnce({
        revision: null,
        lastUpdated: null,
        activeRevision: null,
        catalogue: emptyCatalogue(),
      });
      store.create.mockResolvedValueOnce({ revision: 0, lastUpdated: '2026-12-10T16:20:00.500Z' });

      const res = await put({ expectedRevision: null, expectedLastUpdated: null, catalogue: formCatalogue() }).expect(
        200,
      );

      expect(store.create).toHaveBeenCalledWith(expect.objectContaining({ groups: formCatalogue().groups }), null, null);
      expect(res.body.revision).toBe(0);
    });

    it('responds 400 with the errors when the catalogue breaks a rule', async () => {
      const catalogue = formCatalogue();
      catalogue.permissions[5].id = 'form.read';

      const res = await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue }).expect(400);

      expect(res.body.errors).toContainEqual({
        path: 'permissions[5].id',
        message: "Permission ID 'form.read' is used more than once.",
      });
      expect(store.create).not.toHaveBeenCalled();
    });

    it.each([
      ['expectedRevision is missing', { expectedLastUpdated: lastUpdated, catalogue: formCatalogue() }],
      ['expectedRevision is not a number', { expectedRevision: 'x', expectedLastUpdated: null, catalogue: formCatalogue() }],
      ['expectedLastUpdated is not a date-time', { expectedRevision: 4, expectedLastUpdated: 'today', catalogue: formCatalogue() }],
      ['catalogue is missing', { expectedRevision: 4, expectedLastUpdated: lastUpdated }],
    ])('responds 400 when %s', async (_case, body) => {
      await put(body).expect(400);
      expect(store.create).not.toHaveBeenCalled();
    });

    it('passes a string expectedRevision to the store as a number', async () => {
      await put({ expectedRevision: '4', expectedLastUpdated: lastUpdated, catalogue: changed() }).expect(200);

      expect(store.create).toHaveBeenCalledWith(expect.anything(), 4, lastUpdated);
    });

    it('responds 409 when another change was saved first', async () => {
      store.create.mockRejectedValueOnce(new ConflictError('Revision 4 is not the latest revision.'));

      const res = await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue: changed() }).expect(409);

      expect(res.body.errorMessage).toBe('Revision 4 is not the latest revision.');
    });

    it('accepts a catalogue larger than 100 KB', async () => {
      const catalogue = changed();
      catalogue.permissions[0].description = 'x'.repeat(300 * 1024);

      await put({ expectedRevision: 4, expectedLastUpdated: lastUpdated, catalogue }).expect(200);
    });
  });
});
