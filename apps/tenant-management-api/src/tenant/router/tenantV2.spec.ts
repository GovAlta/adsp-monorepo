import { AdspId, adspId, UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, InvalidValueError, NotFoundError, UnauthorizedError } from '@core-services/core-common';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { Tenant, TenantEntity } from '../models';
import { TenantDeletionRegistry } from '../deletionRegistry';
import { TenantServiceRoles } from '../roles';
import { RealmService } from '../services/realm';
import { ProvisioningTracker } from '../provisioning';
import {
  createTenant,
  createTenantV2Router,
  deleteTenant,
  getCreationLimit,
  getDeletedTenants,
  getTenant,
  getTenants,
  restoreTenant,
  updateTenantName,
} from './tenantV2';
import { TenantCreationLimitError } from './creationLimit';

describe('createTenantV2Router', () => {
  const repositoryMock = {
    save: jest.fn(),
    delete: jest.fn(),
    find: jest.fn(),
    get: jest.fn(),
  };

  const realmServiceMock = {
    createRealm: jest.fn(),
    disableRealm: jest.fn(),
    enableRealm: jest.fn(),
    deleteRealm: jest.fn(),
    deleteUserIdp: jest.fn(),
    findUserId: jest.fn(),
    findRealmRoles: jest.fn(),
    checkUserDefaultIdpInCore: jest.fn(),
  };

  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const eventServiceMock = {
    send: jest.fn(),
  };

  const auditServiceMock = {
    record: jest.fn(),
    query: jest.fn(),
    flush: jest.fn(),
    droppedEventCount: 0,
  };

  const tenantUrn = 'urn:ads:platform:tenant-service:v2:/tenants/test';
  const tenantAudit = (resource: Record<string, unknown>, details: Record<string, unknown> = {}) =>
    expect.objectContaining({ resource: expect.objectContaining({ type: 'tenant', ...resource }), ...details });
  const tenant: Tenant = {
    id: 'test',
    name: 'Test',
    realm: 'test-realm',
    adminEmail: 'tester@test.co',
  };
  const archivedTenant: Tenant = { ...tenant, status: 'archived', deletedAt: new Date() };
  const purgeUser = { id: 'user-1', name: 'Tester', isCore: true, roles: [TenantServiceRoles.TenantPurge] };
  const adminUser = { id: 'user-1', name: 'Tester', isCore: true, roles: [TenantServiceRoles.TenantServiceAdmin] };

  beforeEach(() => {
    repositoryMock.find.mockReset();
    repositoryMock.get.mockReset();
    repositoryMock.save.mockReset();
    repositoryMock.delete.mockReset();

    realmServiceMock.createRealm.mockReset();
    realmServiceMock.disableRealm.mockReset();
    realmServiceMock.enableRealm.mockReset();
    realmServiceMock.deleteRealm.mockReset();
    realmServiceMock.deleteUserIdp.mockReset();
    realmServiceMock.findUserId.mockReset();
    realmServiceMock.checkUserDefaultIdpInCore.mockReset();
    eventServiceMock.send.mockReset();
    auditServiceMock.record.mockReset();
    auditServiceMock.record.mockResolvedValue({ status: 'recorded', eventId: 'event-1' });
    Object.values(loggerMock).forEach((log: jest.Mock) => log.mockClear());
  });

  it('can create router', () => {
    const router = createTenantV2Router({
      logger: loggerMock,
      tenantRepository: repositoryMock,
      realmService: realmServiceMock as RealmService,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });
    expect(router).toBeTruthy();
  });

  describe('getTenants', () => {
    it('can create handler', () => {
      const handler = getTenants(loggerMock, repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can get tenants', async () => {
      const req = {
        query: {},
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      const tenant = {
        id: 'tenant-a',
        name: 'tenant-a',
        realm: 'tenant-a-realm',
        adminEmail: 'tester@test.co',
      };
      repositoryMock.find.mockResolvedValueOnce([tenant]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          results: expect.arrayContaining([
            expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
          ]),
          page: expect.objectContaining({ size: 1 }),
        }),
      );
    });

    it('can get tenants with criteria', async () => {
      const req = {
        query: {
          name: 'tenant-a',
          realm: 'tenant-a-realm',
          adminEmail: 'test-admin@gov.ab.ca',
        },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      const tenant = {
        id: 'tenant-a',
        name: 'tenant-a',
        realm: 'tenant-a-realm',
        adminEmail: 'test-admin@gov.ab.ca',
      };
      repositoryMock.find.mockResolvedValueOnce([tenant]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.find).toHaveBeenCalledWith(
        expect.objectContaining({
          nameEquals: req.query.name,
          realmEquals: req.query.realm,
          adminEmailEquals: req.query.adminEmail,
        }),
      );
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          results: expect.arrayContaining([
            expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
          ]),
          page: expect.objectContaining({ size: 1 }),
        }),
      );
    });

    it('can get own tenant', async () => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-a`;
      const req = {
        query: {},
        user: { isCore: false, tenantId },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      const tenant = {
        id: 'tenant-a',
        name: 'tenant-a',
        realm: 'tenant-a-realm',
        adminEmail: 'tester@test.co',
      };
      repositoryMock.find.mockResolvedValueOnce([tenant]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          results: expect.arrayContaining([
            expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
          ]),
          page: expect.objectContaining({ size: 1 }),
        }),
      );
    });

    it('can filter other tenant', async () => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-321`;
      const req = {
        query: {},
        user: { isCore: false, tenantId },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          results: expect.arrayContaining([]),
          page: expect.objectContaining({ size: 0 }),
        }),
      );
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ idEquals: 'tenant-321' }));
    });

    it('can get archived tenants as tenant-service-admin', async () => {
      const req = { query: { status: 'archived' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([new TenantEntity(repositoryMock, archivedTenant)]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ statusIn: ['archived'] }));
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.not.objectContaining({ activeOnly: true }));
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          results: [expect.objectContaining({ status: 'archived', deletedAt: archivedTenant.deletedAt })],
        }),
      );
    });

    it('can reject archived tenants for non-admin', async () => {
      const req = { query: { status: 'archived' }, user: { isCore: true, roles: [] } };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(repositoryMock.find).not.toHaveBeenCalled();
    });

    it('can reject archived tenants for anonymous', async () => {
      const req = { query: { status: 'archived' } };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    });

    it('can get active tenants as tenant-service-admin', async () => {
      const req = { query: { status: 'active' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([new TenantEntity(repositoryMock, tenant)]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ statusIn: ['active'] }));
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ results: [expect.objectContaining({ name: tenant.name })] }),
      );
    });

    it('can reject active status filter for non-admin', async () => {
      const req = { query: { status: 'active' }, user: { isCore: true, roles: [] } };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(repositoryMock.find).not.toHaveBeenCalled();
    });

    it('can reject active status filter for anonymous', async () => {
      const req = { query: { status: 'active' } };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(repositoryMock.find).not.toHaveBeenCalled();
    });

    it('can get tenants of several statuses as tenant-service-admin', async () => {
      const req = { query: { status: 'active,provisioning' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).not.toHaveBeenCalled();
      expect(repositoryMock.find).toHaveBeenCalledWith(
        expect.objectContaining({ statusIn: ['active', 'provisioning'] }),
      );
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.not.objectContaining({ activeOnly: true }));
    });

    it('can trim and de-duplicate statuses', async () => {
      const req = { query: { status: ' active , active' }, user: adminUser };
      const res = { send: jest.fn() };
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ statusIn: ['active'] }));
    });

    it('can reject a status filter for a tenant realm user', async () => {
      const req = {
        query: { status: 'provisioning' },
        user: {
          isCore: false,
          roles: [TenantServiceRoles.TenantServiceAdmin],
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-321`,
        },
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      await handler(req as unknown as Request, { send: jest.fn() } as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(repositoryMock.find).not.toHaveBeenCalled();
    });

    it('can limit default results to active tenants', async () => {
      const req = { query: {}, user: { isCore: true } };
      const res = { send: jest.fn() };
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ activeOnly: true }));
      expect(repositoryMock.find).toHaveBeenCalledWith(
        expect.not.objectContaining({ statusEquals: expect.anything() }),
      );
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.not.objectContaining({ statusIn: expect.anything() }));
    });

    it('can get tenants of every status for tenant-service-admin without a status filter', async () => {
      const req = { query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.not.objectContaining({ activeOnly: expect.anything() }));
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.not.objectContaining({ statusIn: expect.anything() }));
    });

    it('can limit default results to active tenants for a tenant realm user with the tenant-service-admin role', async () => {
      const req = {
        query: {},
        user: {
          isCore: false,
          roles: [TenantServiceRoles.TenantServiceAdmin],
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-321`,
        },
      };
      const res = { send: jest.fn() };
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(repositoryMock.find).toHaveBeenCalledWith(
        expect.objectContaining({ activeOnly: true, idEquals: 'tenant-321' }),
      );
    });

    it('can call next for error', async () => {
      const req = {
        query: {},
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenants(loggerMock, repositoryMock);

      repositoryMock.find.mockRejectedValueOnce(new Error('oh noes!'));
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('getTenant', () => {
    it('can create handler', () => {
      const handler = getTenant(loggerMock, repositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can get tenant', async () => {
      const req = {
        params: { id: 'tenant-a' },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      const tenant = {
        id: 'tenant-a',
        name: 'tenant-a',
        realm: 'tenant-a-realm',
        adminEmail: 'tester@test.co',
      };
      repositoryMock.get.mockResolvedValueOnce(tenant);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
      );
    });

    it('can get own tenant', async () => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-a`;
      const req = {
        params: { id: 'tenant-a' },
        user: { isCore: false, tenantId },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      const tenant = {
        id: 'tenant-a',
        name: 'tenant-a',
        realm: 'tenant-a-realm',
        adminEmail: 'tester@test.co',
      };
      repositoryMock.get.mockResolvedValueOnce(tenant);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
      );
    });

    it('can throw not found for not own tenant', async () => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/tenant-321`;
      const req = {
        params: { id: 'tenant-123' },
        user: { isCore: false, tenantId },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
      expect(repositoryMock.get).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    it('can throw not found for tenant user without tenant id', async () => {
      const req = {
        params: { id: 'tenant-123' },
        user: { isCore: false },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
      expect(res.send).not.toHaveBeenCalled();
    });

    it('can call next with error', async () => {
      const req = {
        params: { id: 'tenant-a' },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      repositoryMock.get.mockRejectedValueOnce(new Error('oh noes!'));
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });

    it('can throw not found for an archived tenant of a tenant user', async () => {
      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
      const req = { params: { id: 'test' }, user: { isCore: false, tenantId } };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can get an archived tenant as core user', async () => {
      const req = { params: { id: 'test' }, user: { isCore: true } };
      const res = { send: jest.fn() };
      const handler = getTenant(loggerMock, repositoryMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'archived' }));
    });

    it('can throw not found for a deleted/unknown tenant', async () => {
      const req = {
        params: { id: 'tenant-a' },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = getTenant(loggerMock, repositoryMock);

      repositoryMock.get.mockResolvedValueOnce(null);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });
  });

  describe('deleteTenant', () => {
    it('can create handler', () => {
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);
      expect(handler).toBeTruthy();
    });

    it('can archive tenant', async () => {
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, tenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.save.mockImplementationOnce((e) => Promise.resolve(e));
      realmServiceMock.disableRealm.mockResolvedValueOnce(undefined);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).not.toHaveBeenCalled();
      expect(realmServiceMock.disableRealm).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      expect(repositoryMock.delete).not.toHaveBeenCalled();
      expect(repositoryMock.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'archived', deletedAt: expect.any(Date) }),
      );
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ id: tenantUrn, status: 'archived', deletedAt: expect.any(Date) }),
      );
      expect(eventServiceMock.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'tenant-archived' }));
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.archived' }),
        tenantAudit({ id: tenantUrn, name: tenant.name }),
      );
      expect(loggerMock.info).toHaveBeenCalledWith(`Archived tenant '${tenant.name}' with realm '${tenant.realm}'.`, {
        context: 'TenantRouter',
      });
    });

    it('can leave an archived tenant unchanged when archived again', async () => {
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());

      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'archived' }));
      expect(realmServiceMock.disableRealm).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
    });

    it('can reject archive of a provisioning tenant', async () => {
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }));
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(realmServiceMock.disableRealm).not.toHaveBeenCalled();
    });

    it('can not archive when the realm cannot be disabled', async () => {
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const error = new Error('Keycloak unavailable');
      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));
      realmServiceMock.disableRealm.mockRejectedValueOnce(error);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(repositoryMock.save).not.toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(loggerMock.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /step 'disable realm'.*Realm 'test-realm' may be disabled while the tenant is not archived/,
        ),
        { context: 'TenantRouter' },
      );
      expect(loggerMock.error).toHaveBeenCalledWith("Failed to archive tenant 'tenant-a': Keycloak unavailable", {
        context: 'TenantRouter',
      });
    });

    it('can log that the realm is disabled when the archived tenant cannot be saved', async () => {
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const error = new Error('Database unavailable');
      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));
      realmServiceMock.disableRealm.mockResolvedValueOnce(undefined);
      repositoryMock.save.mockRejectedValueOnce(error);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.send).not.toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(loggerMock.error).toHaveBeenCalledWith(
        expect.stringMatching(/step 'save tenant'.*Realm 'test-realm' is disabled while the tenant is not archived/),
        { context: 'TenantRouter' },
      );
    });

    it('can reject purge without the tenant-purge role', async () => {
      const req = { params: { id: 'tenant-a' }, query: { purge: 'true' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
      expect(repositoryMock.get).not.toHaveBeenCalled();
      expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
    });

    it('can reject purge of a tenant that is not archived', async () => {
      const req = { params: { id: 'tenant-a' }, query: { purge: 'true' }, user: purgeUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      expect(repositoryMock.delete).not.toHaveBeenCalled();
    });

    it('can purge an archived tenant', async () => {
      const req = {
        params: { id: 'tenant-a' },
        query: { purge: 'true' },
        user: purgeUser,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.delete.mockResolvedValueOnce(true);
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
      expect(repositoryMock.delete).toHaveBeenCalledWith(entity.id);
      expect(realmServiceMock.deleteRealm).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(eventServiceMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            tenant: expect.objectContaining({ name: tenant.name, realm: tenant.realm, adminEmail: tenant.adminEmail }),
          }),
        }),
      );
      expect(auditServiceMock.record).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.deleted', severity: 'critical', retentionClass: 'compliance' }),
        tenantAudit(
          { id: tenantUrn, name: tenant.name },
          { metadata: { tenantName: tenant.name, realm: tenant.realm } },
        ),
      );
      expect(loggerMock.info).toHaveBeenCalledWith(`Removed tenant '${tenant.name}' with realm '${tenant.realm}'.`, {
        context: 'TenantRouter',
      });
    });

    it('can record a purged tenant in the deletion registry', async () => {
      const deletionRegistry = { recordPurged: jest.fn() } as unknown as TenantDeletionRegistry;
      const req = { params: { id: 'tenant-a' }, query: { purge: 'true' }, user: purgeUser };
      const res = { send: jest.fn() };
      const handler = deleteTenant(
        loggerMock,
        realmServiceMock,
        repositoryMock,
        eventServiceMock,
        auditServiceMock,
        deletionRegistry,
      );

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.delete.mockResolvedValueOnce(true);
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());

      expect(deletionRegistry.recordPurged).toHaveBeenCalledWith(entity, purgeUser, 'api');
    });

    it('does not record in the deletion registry when the purge is partial', async () => {
      const deletionRegistry = { recordPurged: jest.fn() } as unknown as TenantDeletionRegistry;
      const req = { params: { id: 'tenant-a' }, query: { purge: 'true' }, user: purgeUser };
      const res = { send: jest.fn() };
      const handler = deleteTenant(
        loggerMock,
        realmServiceMock,
        repositoryMock,
        eventServiceMock,
        auditServiceMock,
        deletionRegistry,
      );

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      realmServiceMock.deleteRealm.mockResolvedValueOnce(false);
      await handler(req as unknown as Request, res as unknown as Response, jest.fn());

      expect(deletionRegistry.recordPurged).not.toHaveBeenCalled();
    });

    it('can record deletion before the realm and tenant are removed', async () => {
      const req = {
        params: { id: 'tenant-a' },
        query: { purge: 'true' },
        user: purgeUser,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.delete.mockResolvedValueOnce(true);
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      await handler(req as unknown as Request, res as unknown as Response, next);

      const [recordOrder] = auditServiceMock.record.mock.invocationCallOrder;
      expect(recordOrder).toBeLessThan(realmServiceMock.deleteRealm.mock.invocationCallOrder[0]);
      expect(recordOrder).toBeLessThan(repositoryMock.delete.mock.invocationCallOrder[0]);
    });

    it('can record failure for partial deletion', async () => {
      const req = {
        params: { id: 'tenant-a' },
        query: { purge: 'true' },
        user: purgeUser,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.delete.mockResolvedValueOnce(true);
      realmServiceMock.deleteRealm.mockResolvedValueOnce(false);
      await handler(req as unknown as Request, res as unknown as Response, next);

      // The record is kept so the purge can be tried again; deleting it would leave the realm with nothing pointing at it.
      expect(repositoryMock.delete).not.toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith({ deletedRealm: false, deletedTenant: false, success: false });
      expect(loggerMock.error).toHaveBeenCalledWith(
        expect.stringContaining('only partly removed (deletedRealm: false, deletedTenant: false)'),
        { context: 'TenantRouter' },
      );
      expect(auditServiceMock.record).toHaveBeenCalledTimes(2);
      expect(auditServiceMock.record).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'tenant.deleted' }),
        tenantAudit(
          { id: tenantUrn },
          {
            status: 'failure',
            metadata: expect.objectContaining({ deletedRealm: false, deletedTenant: false }),
          },
        ),
      );
    });

    it('can record error and call next when deletion throws', async () => {
      const req = {
        params: { id: 'tenant-a' },
        query: { purge: 'true' },
        user: purgeUser,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      const error = new Error('Keycloak unavailable');
      realmServiceMock.deleteRealm.mockRejectedValueOnce(error);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(res.send).not.toHaveBeenCalled();
      expect(repositoryMock.delete).not.toHaveBeenCalled();
      expect(auditServiceMock.record).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'tenant.deleted' }),
        tenantAudit(
          { id: tenantUrn },
          { status: 'error', metadata: expect.objectContaining({ error: 'Keycloak unavailable' }) },
        ),
      );
      expect(loggerMock.error).toHaveBeenCalledWith("Failed to purge tenant 'tenant-a': Keycloak unavailable", {
        context: 'TenantRouter',
      });
    });

    it('can log that the realm was deleted when the tenant record cannot be deleted', async () => {
      const req = { params: { id: 'tenant-a' }, query: { purge: 'true' }, user: purgeUser };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      const error = new Error('Database unavailable');
      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      repositoryMock.delete.mockRejectedValueOnce(error);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining('(deletedRealm: true)'), {
        context: 'TenantRouter',
      });
    });

    it('can update tenant name', async () => {
      const req = {
        params: { id: 'tenant-a' },
        body: {
          name: 'New mock name',
        },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = updateTenantName(loggerMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, tenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.save.mockResolvedValueOnce({ ...entity, name: 'New mock name' });

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ nameEquals: 'New mock name' }));
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'New mock name' }));
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.updated', captureChangeSet: true }),
        tenantAudit(
          { id: tenantUrn, name: 'New mock name' },
          { changeSet: { before: { name: tenant.name }, after: { name: 'New mock name' } } },
        ),
      );
      expect(eventServiceMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'tenant-name-updated',
          payload: expect.objectContaining({ tenant: expect.objectContaining({ name: 'New mock name' }) }),
        }),
      );
      const event = eventServiceMock.send.mock.calls[eventServiceMock.send.mock.calls.length - 1][0];
      expect(event.payload.tenant).not.toHaveProperty('repository');
      expect(() => JSON.stringify(event)).not.toThrow();
    });

    it('can trim and collapse spaces in the new tenant name', async () => {
      const req = {
        params: { id: 'tenant-a' },
        body: {
          name: '  New   mock  name ',
        },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = updateTenantName(loggerMock, repositoryMock, eventServiceMock, auditServiceMock);

      const entity = new TenantEntity(repositoryMock, tenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.save.mockResolvedValueOnce({ ...entity, name: 'New mock name' });

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).not.toHaveBeenCalled();
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ nameEquals: 'New mock name' }));
      expect(repositoryMock.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'New mock name' }));
    });

    it('can call next with invalid value for a new tenant name of only spaces', async () => {
      const req = {
        params: { id: 'tenant-a' },
        body: {
          name: '   ',
        },
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = updateTenantName(loggerMock, repositoryMock, eventServiceMock, auditServiceMock);

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(InvalidValueError));
      expect(repositoryMock.save).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    it('can call next with not found', async () => {
      const req = {
        params: { id: 'tenant-a' },
        query: {},
        user: { isCore: true },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = deleteTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

      repositoryMock.get.mockResolvedValueOnce(null);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
      expect(res.send).not.toHaveBeenCalled();
      expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining("Failed to archive tenant 'tenant-a'"), {
        context: 'TenantRouter',
      });
      expect(loggerMock.error).not.toHaveBeenCalled();
    });
  });

  describe('getDeletedTenants', () => {
    const record = {
      tenantId: 'test',
      tenantName: 'Test',
      status: 'purged',
      deletedAt: new Date('2026-01-01'),
      deletedBy: { id: 'user-1', name: 'Tester' },
    };

    it('can get deleted tenant records', async () => {
      const deletionRegistry = { list: jest.fn().mockResolvedValueOnce([record]) } as unknown as TenantDeletionRegistry;
      const res = { send: jest.fn() };
      const next = jest.fn();

      await getDeletedTenants(loggerMock, deletionRegistry)({ query: {} } as Request, res as unknown as Response, next);

      expect(deletionRegistry.list).toHaveBeenCalledWith(undefined);
      expect(res.send).toHaveBeenCalledWith({
        results: [{ ...record, tenantId: tenantUrn }],
        page: { size: 1 },
      });
    });

    it('can filter by status', async () => {
      const deletionRegistry = { list: jest.fn().mockResolvedValueOnce([]) } as unknown as TenantDeletionRegistry;

      await getDeletedTenants(loggerMock, deletionRegistry)(
        { query: { status: 'soft-deleted' } } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(deletionRegistry.list).toHaveBeenCalledWith('soft-deleted');
    });

    it('can call next with invalid operation for an unknown status', async () => {
      const deletionRegistry = { list: jest.fn() } as unknown as TenantDeletionRegistry;
      const next = jest.fn();

      await getDeletedTenants(loggerMock, deletionRegistry)(
        { query: { status: 'archived' } } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        next,
      );

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(deletionRegistry.list).not.toHaveBeenCalled();
    });
  });

  describe('deletion registry', () => {
    it('can record an archived tenant', async () => {
      const deletionRegistry = { recordArchived: jest.fn() } as unknown as TenantDeletionRegistry;
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const handler = deleteTenant(
        loggerMock,
        realmServiceMock,
        repositoryMock,
        eventServiceMock,
        auditServiceMock,
        deletionRegistry,
      );

      const entity = new TenantEntity(repositoryMock, { ...tenant, status: 'active' });
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.save.mockImplementationOnce((saved) => Promise.resolve(saved));
      await handler(req as unknown as Request, { send: jest.fn() } as unknown as Response, jest.fn());

      expect(deletionRegistry.recordArchived).toHaveBeenCalledWith(entity, adminUser);
    });

    it('does not record again for a tenant that is already archived', async () => {
      const deletionRegistry = { recordArchived: jest.fn() } as unknown as TenantDeletionRegistry;
      const req = { params: { id: 'tenant-a' }, query: {}, user: adminUser };
      const handler = deleteTenant(
        loggerMock,
        realmServiceMock,
        repositoryMock,
        eventServiceMock,
        auditServiceMock,
        deletionRegistry,
      );

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      await handler(req as unknown as Request, { send: jest.fn() } as unknown as Response, jest.fn());

      expect(deletionRegistry.recordArchived).not.toHaveBeenCalled();
    });

    it('can clear the record of a restored tenant', async () => {
      const deletionRegistry = { recordRestored: jest.fn() } as unknown as TenantDeletionRegistry;
      const req = { params: { id: 'tenant-a' }, user: adminUser };
      const handler = restoreTenant(
        loggerMock,
        realmServiceMock,
        repositoryMock,
        eventServiceMock,
        auditServiceMock,
        deletionRegistry,
      );

      const entity = new TenantEntity(repositoryMock, archivedTenant);
      repositoryMock.get.mockResolvedValueOnce(entity);
      repositoryMock.save.mockImplementationOnce((saved) => Promise.resolve(saved));
      realmServiceMock.enableRealm.mockResolvedValueOnce(true);
      await handler(req as unknown as Request, { send: jest.fn() } as unknown as Response, jest.fn());

      expect(deletionRegistry.recordRestored).toHaveBeenCalledWith(entity);
    });
  });

  describe('restoreTenant', () => {
    const createHandler = () =>
      restoreTenant(loggerMock, realmServiceMock, repositoryMock, eventServiceMock, auditServiceMock);

    it('can restore an archived tenant', async () => {
      const req = { params: { id: 'tenant-a' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      repositoryMock.save.mockImplementationOnce((e) => Promise.resolve(e));
      realmServiceMock.enableRealm.mockResolvedValueOnce(undefined);
      await createHandler()(req as unknown as Request, res as unknown as Response, next);

      expect(next).not.toHaveBeenCalled();
      expect(realmServiceMock.enableRealm).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(repositoryMock.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', deletedAt: null }));
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ id: tenantUrn, status: 'active' }));
      expect(res.send).toHaveBeenCalledWith(expect.not.objectContaining({ deletedAt: expect.anything() }));
      expect(eventServiceMock.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'tenant-restored' }));
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.restored' }),
        tenantAudit({ id: tenantUrn, name: tenant.name }),
      );
    });

    it('can reject restore of a tenant that is not archived', async () => {
      const req = { params: { id: 'tenant-a' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();

      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));
      await createHandler()(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(realmServiceMock.enableRealm).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('can call next with not found', async () => {
      const req = { params: { id: 'tenant-a' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();

      repositoryMock.get.mockResolvedValueOnce(null);
      await createHandler()(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can keep the tenant archived when the realm cannot be enabled', async () => {
      const req = { params: { id: 'tenant-a' }, user: adminUser };
      const res = { send: jest.fn() };
      const next = jest.fn();

      const error = new Error('Keycloak unavailable');
      repositoryMock.get.mockResolvedValueOnce(new TenantEntity(repositoryMock, archivedTenant));
      realmServiceMock.enableRealm.mockRejectedValueOnce(error);
      await createHandler()(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(repositoryMock.save).not.toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
    });
  });

  describe('createTenant', () => {
    it('can create handler', () => {
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);
      expect(handler).toBeTruthy();
    });

    it('can create tenant with new realm', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);

      req.getConfiguration.mockResolvedValueOnce([[], []]);
      repositoryMock.save.mockResolvedValueOnce(
        new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
      );
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(202);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`,
          status: 'provisioning',
        }),
      );
    });

    it('can track provisioning until the realm is created, so shutdown can wait for it', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const provisioning = new ProvisioningTracker();
      const handler = createTenant(
        loggerMock,
        repositoryMock,
        realmServiceMock,
        eventServiceMock,
        auditServiceMock,
        provisioning,
      );

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);
      repositoryMock.save.mockResolvedValueOnce(
        new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
      );
      let finishRealm: () => void;
      realmServiceMock.createRealm.mockReturnValueOnce(new Promise<void>((resolve) => (finishRealm = resolve)));
      repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, { ...tenant, status: 'active' }));

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(202);
      expect(provisioning.count).toBe(1);

      finishRealm();
      await expect(provisioning.drain(1000)).resolves.toBe(true);
      expect(provisioning.count).toBe(0);
    });

    it('can provision tenant realm and mark active', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: {
          isCore: true,
          roles: [],
          email: 'core-user@test.co',
          token: { azp: 'urn:ads:platform:adsp-mcp-server' },
        },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);

      const provisioningEntity = new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' });
      repositoryMock.save.mockResolvedValueOnce(provisioningEntity);
      realmServiceMock.createRealm.mockResolvedValueOnce(undefined);
      repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, { ...tenant, status: 'active' }));

      await handler(req as unknown as Request, res as unknown as Response, next);

      // Flush pending promises so the detached provisionRealm task completes
      await new Promise((resolve) => setImmediate(resolve));

      expect(realmServiceMock.createRealm).toHaveBeenCalled();
      expect(eventServiceMock.send).toHaveBeenCalled();
      expect(auditServiceMock.record).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.created' }),
        tenantAudit(
          { id: tenantUrn },
          {
            metadata: expect.objectContaining({
              realmProvisioning: 'new',
              serviceClientCount: 0,
              clientId: 'urn:ads:platform:adsp-mcp-server',
            }),
          },
        ),
      );
    });

    describe('with a workspace client registrar', () => {
      const registrarMock = { register: jest.fn(), isRegistered: jest.fn() };

      const provisionNewTenant = async () => {
        const req = {
          body: { name: tenant.name },
          user: { isCore: true, roles: [], email: 'core-user@test.co' },
          getConfiguration: jest.fn().mockResolvedValueOnce([[], []]),
        };
        const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.save.mockResolvedValueOnce(
          new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
        );
        realmServiceMock.createRealm.mockResolvedValueOnce(undefined);
        repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, { ...tenant, status: 'active' }));

        const handler = createTenant(
          loggerMock,
          repositoryMock,
          realmServiceMock,
          eventServiceMock,
          auditServiceMock,
          undefined,
          undefined,
          registrarMock,
        );
        await handler(req as unknown as Request, res as unknown as Response, jest.fn());
        await new Promise((resolve) => setImmediate(resolve));
      };

      beforeEach(() => {
        registrarMock.register.mockReset();
      });

      it('can register the workspace client in the new realm once the tenant is active', async () => {
        registrarMock.register.mockResolvedValueOnce(undefined);

        await provisionNewTenant();

        expect(registrarMock.register).toHaveBeenCalledWith(
          expect.objectContaining({
            id: expect.objectContaining({ resource: `/tenants/${tenant.id}` }),
            realm: tenant.realm,
          }),
        );
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('can keep the new tenant when registering the workspace client fails', async () => {
        registrarMock.register.mockRejectedValueOnce(new Error('Token handler unavailable'));

        await provisionNewTenant();

        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
        expect(repositoryMock.delete).not.toHaveBeenCalled();
        expect(loggerMock.warn).toHaveBeenCalledWith(
          expect.stringContaining('Token handler unavailable'),
          expect.anything(),
        );
      });
    });

    describe('with tenant metrics', () => {
      const tenantMetricsMock = {
        provision: jest.fn(),
        dashboardUrl: jest.fn((id: AdspId) => `https://metrics.example/gateway/open?tenant=${id.resource.slice(9)}`),
      };
      const metricsUrl = `https://metrics.example/gateway/open?tenant=${tenant.id}`;

      const createNewTenant = async () => {
        const req = {
          body: { name: tenant.name },
          user: { isCore: true, roles: [], email: 'core-user@test.co' },
          getConfiguration: jest.fn().mockResolvedValueOnce([[], []]),
        };
        const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.save.mockResolvedValueOnce(
          new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
        );
        realmServiceMock.createRealm.mockResolvedValueOnce(undefined);
        repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, { ...tenant, status: 'active' }));

        const handler = createTenant(
          loggerMock,
          repositoryMock,
          realmServiceMock,
          eventServiceMock,
          auditServiceMock,
          undefined,
          undefined,
          undefined,
          tenantMetricsMock,
        );
        await handler(req as unknown as Request, res as unknown as Response, jest.fn());
        await new Promise((resolve) => setImmediate(resolve));
        return res;
      };

      beforeEach(() => {
        tenantMetricsMock.provision.mockReset();
      });

      it("can set up the tenant's team and folder before the tenant is active, and answer with its metrics link", async () => {
        tenantMetricsMock.provision.mockResolvedValueOnce(undefined);

        const res = await createNewTenant();

        expect(res.status).toHaveBeenCalledWith(202);
        expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ status: 'provisioning', metricsUrl }));
        expect(tenantMetricsMock.provision).toHaveBeenCalledWith({
          id: expect.objectContaining({ resource: `/tenants/${tenant.id}` }),
          name: tenant.name,
        });
        // Saved provisioning, then set up, then saved active.
        const [provisioned] = tenantMetricsMock.provision.mock.invocationCallOrder;
        const [, activated] = repositoryMock.save.mock.invocationCallOrder;
        expect(provisioned).toBeLessThan(activated);
        expect(repositoryMock.save).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'active' }));
      });

      it('can make the tenant active when setting up its team and folder fails', async () => {
        tenantMetricsMock.provision.mockRejectedValueOnce(new Error('Request failed with status code 502'));

        await createNewTenant();

        expect(repositoryMock.save).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'active' }));
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
        expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('status code 502'), expect.anything());
      });

      it("can set up an existing realm tenant's team and folder before answering with its metrics link", async () => {
        tenantMetricsMock.provision.mockResolvedValueOnce(undefined);
        const req = {
          body: { name: tenant.name, adminEmail: 'tester@test.co', realm: 'test-realm' },
          user: { isCore: true, roles: [TenantServiceRoles.TenantServiceAdmin] },
          getConfiguration: jest.fn(),
        };
        const res = { send: jest.fn() };
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));

        const handler = createTenant(
          loggerMock,
          repositoryMock,
          realmServiceMock,
          eventServiceMock,
          auditServiceMock,
          undefined,
          undefined,
          undefined,
          tenantMetricsMock,
        );
        await handler(req as unknown as Request, res as unknown as Response, jest.fn());

        expect(tenantMetricsMock.provision).toHaveBeenCalledWith(expect.objectContaining({ name: tenant.name }));
        expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ metricsUrl }));
      });
    });

    it('can record the client of the caller in the audit of a failed provisioning', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: {
          isCore: true,
          roles: [],
          email: 'core-user@test.co',
          token: { azp: 'urn:ads:platform:tenant-admin-app' },
        },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);
      repositoryMock.save.mockResolvedValueOnce(
        new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
      );
      realmServiceMock.createRealm.mockRejectedValueOnce(new Error('Keycloak unavailable'));
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      repositoryMock.delete.mockResolvedValueOnce(true);

      await handler(req as unknown as Request, res as unknown as Response, next);

      // Flush pending promises so the detached provisionRealm task completes
      await new Promise((resolve) => setImmediate(resolve));

      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.created' }),
        tenantAudit(
          { id: tenantUrn },
          { status: 'failure', metadata: expect.objectContaining({ clientId: 'urn:ads:platform:tenant-admin-app' }) },
        ),
      );
    });

    it('can clean up tenant entity on provisioning failure', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);

      const provisioningEntity = new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' });
      repositoryMock.save.mockResolvedValueOnce(provisioningEntity);
      realmServiceMock.createRealm.mockRejectedValueOnce(new Error('Keycloak unavailable'));
      realmServiceMock.deleteRealm.mockResolvedValueOnce(true);
      repositoryMock.delete.mockResolvedValueOnce(true);

      await handler(req as unknown as Request, res as unknown as Response, next);

      // Flush pending promises so the detached provisionRealm task completes
      await new Promise((resolve) => setImmediate(resolve));

      expect(realmServiceMock.deleteRealm).toHaveBeenCalled();
      expect(repositoryMock.delete).toHaveBeenCalled();
      expect(eventServiceMock.send).not.toHaveBeenCalled();
      expect(auditServiceMock.record).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.created' }),
        tenantAudit(
          { id: tenantUrn },
          {
            status: 'failure',
            metadata: expect.objectContaining({
              realmProvisioning: 'new',
              error: 'Keycloak unavailable',
              cleanedUp: true,
            }),
          },
        ),
      );
      expect(auditServiceMock.record.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.delete.mock.invocationCallOrder[0],
      );
    });

    it.each([
      ['fails', () => realmServiceMock.deleteRealm.mockResolvedValueOnce(false)],
      ['throws', () => realmServiceMock.deleteRealm.mockRejectedValueOnce(new Error('Keycloak still unavailable'))],
    ])('can keep a provisioning tenant for the recovery job when its realm clean-up %s', async (_, failCleanUp) => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);
      (loggerMock.error as jest.Mock).mockClear();

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);

      const provisioningEntity = new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' });
      repositoryMock.save.mockResolvedValueOnce(provisioningEntity);
      realmServiceMock.createRealm.mockRejectedValueOnce(new Error('Keycloak unavailable'));
      failCleanUp();

      await handler(req as unknown as Request, res as unknown as Response, next);

      // Flush pending promises so the detached provisionRealm task completes
      await new Promise((resolve) => setImmediate(resolve));

      expect(repositoryMock.delete).not.toHaveBeenCalled();
      expect(repositoryMock.save).toHaveBeenCalledTimes(1);
      expect(provisioningEntity.status).toBe('provisioning');
      expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining(tenant.realm), expect.anything());
      expect(auditServiceMock.record).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.created' }),
        tenantAudit(
          { id: tenantUrn },
          {
            status: 'failure',
            metadata: expect.objectContaining({ realm: tenant.realm, cleanedUp: false }),
          },
        ),
      );
    });

    it('can trim and collapse spaces in the tenant name before checking and saving it', async () => {
      const req = {
        body: {
          name: '  Child   Care  ',
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      req.getConfiguration.mockResolvedValueOnce([[], []]);
      repositoryMock.save.mockResolvedValueOnce(
        new TenantEntity(repositoryMock, { ...tenant, name: 'Child Care', status: 'provisioning' }),
      );

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).not.toHaveBeenCalled();
      expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ nameEquals: 'Child Care' }));
      expect(repositoryMock.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Child Care' }));
      expect(res.status).toHaveBeenCalledWith(202);
    });

    it('can call next with invalid value for a tenant name of only spaces', async () => {
      const req = {
        body: {
          name: '   ',
        },
        user: { isCore: true, roles: [], email: 'core-user@test.co' },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
        status: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(InvalidValueError));
      expect(repositoryMock.save).not.toHaveBeenCalled();
      expect(res.send).not.toHaveBeenCalled();
    });

    it('can call next with bad request for duplicate tenant name', async () => {
      const req = {
        body: {
          name: tenant.name,
        },
        user: { isCore: true, roles: [] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([new TenantEntity(repositoryMock, tenant)]);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toBeCalledWith(expect.any(InvalidValueError));
      expect(loggerMock.warn).toHaveBeenCalledWith(
        expect.stringContaining(`Failed to create tenant '${tenant.name}'`),
        {
          context: 'TenantRouter',
        },
      );
      expect(loggerMock.error).not.toHaveBeenCalled();
    });

    it('can log an unexpected error creating a tenant as an error', async () => {
      const req = { body: { name: tenant.name }, user: { isCore: true, roles: [] }, getConfiguration: jest.fn() };
      const res = { send: jest.fn() };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      const error = new Error('Database unavailable');
      repositoryMock.find.mockRejectedValueOnce(error);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(error);
      expect(loggerMock.error).toHaveBeenCalledWith(`Failed to create tenant '${tenant.name}': Database unavailable`, {
        context: 'TenantRouter',
      });
    });

    describe('creation limit', () => {
      const coreUser = { isCore: true, roles: [], email: 'core-user@test.co' };
      const administered = (count: number) =>
        Array.from({ length: count }, (_, i) => new TenantEntity(repositoryMock, { ...tenant, id: `t${i}` }));

      async function create(user: Record<string, unknown>, limit: number | undefined, administeredCount: number) {
        const req = { body: { name: tenant.name }, user, getConfiguration: jest.fn().mockResolvedValue([[], []]) };
        const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
        const next = jest.fn();
        const handler = createTenant(
          loggerMock,
          repositoryMock,
          realmServiceMock,
          eventServiceMock,
          auditServiceMock,
          undefined,
          limit,
        );
        repositoryMock.find.mockResolvedValueOnce([]);
        repositoryMock.find.mockResolvedValueOnce(administered(administeredCount));
        repositoryMock.save.mockResolvedValueOnce(
          new TenantEntity(repositoryMock, { ...tenant, status: 'provisioning' }),
        );
        await handler(req as unknown as Request, res as unknown as Response, next);
        return { res, next };
      }

      it('creates under the limit', async () => {
        const { res, next } = await create(coreUser, 2, 1);

        expect(res.status).toHaveBeenCalledWith(202);
        expect(next).not.toHaveBeenCalled();
        expect(repositoryMock.find).toHaveBeenCalledWith({ adminEmailEquals: coreUser.email });
      });

      it.each([
        ['at', 2],
        ['over', 3],
      ])('refuses %s the limit with a 429 that names it, and saves nothing', async (_, administeredCount) => {
        const { res, next } = await create(coreUser, 2, administeredCount);

        expect(res.send).not.toHaveBeenCalled();
        expect(repositoryMock.save).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledWith(expect.any(TenantCreationLimitError));
        expect(next.mock.calls[0][0]).toMatchObject({
          message: expect.stringContaining('up to 2 tenants'),
          extra: { statusCode: 429 },
        });
      });

      it('uses the environment limit of three tenants when none is configured', async () => {
        const { res, next } = await create(coreUser, undefined, 3);

        expect(res.send).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledWith(expect.any(TenantCreationLimitError));
      });

      it('exempts tenant-service-admin callers', async () => {
        const { res, next } = await create({ ...coreUser, roles: [TenantServiceRoles.TenantServiceAdmin] }, 1, 3);

        expect(res.status).toHaveBeenCalledWith(202);
        expect(next).not.toHaveBeenCalled();
        expect(repositoryMock.find).not.toHaveBeenCalledWith({ adminEmailEquals: coreUser.email });
      });
    });

    it('can call next with unauthorized for a core user specifying realm', async () => {
      const req = {
        body: {
          name: tenant.name,
          realm: tenant.realm,
        },
        user: { isCore: true, roles: [] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toBeCalledWith(expect.any(UnauthorizedError));
    });

    it('can call next with unauthorized for a core user specifying email', async () => {
      const req = {
        body: {
          name: tenant.name,
          adminEmail: tenant.adminEmail,
        },
        user: { isCore: true, roles: [] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toBeCalledWith(expect.any(UnauthorizedError));
    });

    it('can create tenant with existing realm', async () => {
      const req = {
        body: {
          name: tenant.name,
          adminEmail: 'tester@test.co',
          realm: 'test-realm',
        },
        user: {
          isCore: true,
          roles: [TenantServiceRoles.TenantServiceAdmin],
          token: { azp: 'urn:ads:platform:tenant-admin-app' },
        },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);

      repositoryMock.save.mockResolvedValueOnce(new TenantEntity(repositoryMock, tenant));
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ ...tenant, id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}` }),
      );
      expect(auditServiceMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'tenant.created' }),
        tenantAudit(
          { id: tenantUrn },
          {
            metadata: expect.objectContaining({
              realmProvisioning: 'existing',
              realm: tenant.realm,
              clientId: 'urn:ads:platform:tenant-admin-app',
            }),
          },
        ),
      );
      expect(realmServiceMock.createRealm).not.toHaveBeenCalled();
    });

    it('can call next with invalid operation for existing realm without admin email', async () => {
      const req = {
        body: {
          name: tenant.name,
          realm: 'test-realm',
        },
        user: { isCore: true, roles: [TenantServiceRoles.TenantServiceAdmin] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toBeCalledWith(expect.any(InvalidOperationError));
    });

    it('can create multiple tenants by tenant admin', async () => {
      const req = {
        body: {
          name: tenant.name,
          adminEmail: 'tester@test.co',
          realm: 'test-realm',
        },
        user: { isCore: true, roles: [TenantServiceRoles.TenantServiceAdmin] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();
      const handler = createTenant(loggerMock, repositoryMock, realmServiceMock, eventServiceMock, auditServiceMock);

      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([]);
      repositoryMock.find.mockResolvedValueOnce([new TenantEntity(repositoryMock, tenant)]);

      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
    });
  });

  describe('getCreationLimit', () => {
    async function getLimit(user: Record<string, unknown>, limit: number, administeredCount: number) {
      const req = { user };
      const res = { send: jest.fn() };
      const next = jest.fn();
      repositoryMock.find.mockResolvedValueOnce(
        Array.from(
          { length: administeredCount },
          (_, i) => new TenantEntity(repositoryMock, { ...tenant, id: `t${i}` }),
        ),
      );
      await getCreationLimit(loggerMock, repositoryMock, limit)(
        req as unknown as Request,
        res as unknown as Response,
        next,
      );
      return { res, next };
    }

    it("reports the caller's limit, how many they administer and how many are left", async () => {
      const { res } = await getLimit({ isCore: true, roles: [], email: 'core-user@test.co' }, 2, 1);

      expect(res.send).toHaveBeenCalledWith({ limit: 2, used: 1, remaining: 1 });
      expect(repositoryMock.find).toHaveBeenCalledWith({ adminEmailEquals: 'core-user@test.co' });
    });

    it('reports no limit for a tenant-service-admin', async () => {
      const { res } = await getLimit(
        { isCore: true, roles: [TenantServiceRoles.TenantServiceAdmin], email: 'admin@test.co' },
        1,
        4,
      );

      expect(res.send).toHaveBeenCalledWith({ limit: null, used: 4, remaining: null });
    });

    it('calls next with invalid operation for a caller without an email', async () => {
      const { res, next } = await getLimit({ isCore: true, roles: [] }, 1, 0);

      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
  });
});
