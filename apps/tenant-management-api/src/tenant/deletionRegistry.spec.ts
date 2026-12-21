import { adspId, AuditService, User } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { TenantArchivedAuditAction, TenantDeletedAuditAction } from './audit';
import { TenantDeletionRegistry } from './deletionRegistry';
import { TenantEntity } from './models';
import { TenantRepository } from './repository';
import { TenantDeletionRepository } from './repository/deletionRecord';

describe('TenantDeletionRegistry', () => {
  const logger = { error: jest.fn() } as unknown as Logger;
  const repository = {
    save: jest.fn(),
    get: jest.fn(),
    find: jest.fn(),
    delete: jest.fn(),
  };
  const auditService = { record: jest.fn() };
  const auditTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/audit`;
  const user = { id: 'user-1', name: 'Tester', isCore: true, roles: [] } as unknown as User;
  const deletedAt = new Date('2026-01-01');

  const entity = new TenantEntity({} as TenantRepository, {
    id: 'test',
    name: 'Test',
    realm: 'test-realm',
    adminEmail: 'tester@test.co',
    status: 'archived',
    deletedAt,
  });

  const createRegistry = (withAuditTenant = true) =>
    new TenantDeletionRegistry(
      logger,
      repository as unknown as TenantDeletionRepository,
      auditService as unknown as AuditService,
      withAuditTenant ? auditTenantId : undefined,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    auditService.record.mockResolvedValue({ status: 'recorded' });
  });

  describe('recordArchived', () => {
    it('can save a soft-deleted record', async () => {
      await createRegistry().recordArchived(entity, user);

      expect(repository.save).toHaveBeenCalledWith({
        tenantId: 'test',
        tenantName: 'Test',
        status: 'soft-deleted',
        deletedAt,
        deletedBy: { id: 'user-1', name: 'Tester' },
      });
    });

    it('can record the audit event against the configured tenant', async () => {
      await createRegistry().recordArchived(entity, user);

      expect(auditService.record).toHaveBeenCalledWith(
        TenantArchivedAuditAction,
        expect.objectContaining({
          tenantId: auditTenantId,
          resource: expect.objectContaining({
            type: 'tenant',
            id: 'urn:ads:platform:tenant-service:v2:/tenants/test',
            name: 'Test',
          }),
        }),
      );
    });

    it('can skip the audit event without a configured tenant', async () => {
      await createRegistry(false).recordArchived(entity, user);

      expect(repository.save).toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('can log and continue when the record cannot be saved', async () => {
      repository.save.mockRejectedValueOnce(new Error('oh noes'));

      await expect(createRegistry().recordArchived(entity, user)).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('oh noes'), expect.anything());
    });
  });

  describe('recordPurged', () => {
    it('can update the existing record as purged', async () => {
      const archiver = { id: 'user-2', name: 'Archiver' };
      repository.get.mockResolvedValueOnce({
        tenantId: 'test',
        tenantName: 'Test',
        status: 'soft-deleted',
        deletedAt,
        deletedBy: archiver,
      });

      await createRegistry().recordPurged(entity, user, 'api');

      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'test',
          status: 'purged',
          deletedAt,
          deletedBy: archiver,
          purgedAt: expect.any(Date),
          purgedBy: { id: 'user-1', name: 'Tester' },
          purgeMethod: 'api',
        }),
      );
    });

    it('can create the record when the tenant was archived before records were kept', async () => {
      repository.get.mockResolvedValueOnce(null);

      await createRegistry().recordPurged(entity, user, 'automated');

      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'purged',
          deletedAt,
          deletedBy: { id: 'user-1', name: 'Tester' },
          purgeMethod: 'automated',
        }),
      );
    });

    it('can record the audit event with the purge method', async () => {
      repository.get.mockResolvedValueOnce(null);

      await createRegistry().recordPurged(entity, user, 'automated');

      expect(auditService.record).toHaveBeenCalledWith(
        TenantDeletedAuditAction,
        expect.objectContaining({
          tenantId: auditTenantId,
          metadata: expect.objectContaining({ purgeMethod: 'automated', tenantName: 'Test' }),
        }),
      );
    });
  });

  describe('recordRestored', () => {
    it('can delete the record', async () => {
      await createRegistry().recordRestored(entity);

      expect(repository.delete).toHaveBeenCalledWith('test');
    });

    it('can log and continue when the record cannot be deleted', async () => {
      repository.delete.mockRejectedValueOnce(new Error('oh noes'));

      await expect(createRegistry().recordRestored(entity)).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('can list records by status', async () => {
      repository.find.mockResolvedValueOnce([]);

      await createRegistry().list('purged');

      expect(repository.find).toHaveBeenCalledWith({ statusEquals: 'purged' });
    });
  });
});
