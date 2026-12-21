import { AdspId, AuditAction, AuditService, User } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { TenantArchivedAuditAction, TenantDeletedAuditAction, toTenantAuditDetails } from './audit';
import {
  TenantDeletionActor,
  TenantDeletionMethod,
  TenantDeletionRecord,
  TenantDeletionStatus,
} from './models/deletionRecord';
import { TenantEntity } from './models';
import { TenantDeletionRepository } from './repository/deletionRecord';

const LOG_CONTEXT = { context: 'TenantDeletionRegistry' };

const toActor = (user: User): TenantDeletionActor => ({ id: user.id, name: user.name });

export class TenantDeletionRegistry {
  constructor(
    private readonly logger: Logger,
    private readonly repository: TenantDeletionRepository,
    private readonly auditService: AuditService,
    private readonly auditTenantId?: AdspId,
  ) {}

  list(status?: TenantDeletionStatus): Promise<TenantDeletionRecord[]> {
    return this.repository.find({ statusEquals: status });
  }

  async recordArchived(entity: TenantEntity, user: User): Promise<void> {
    try {
      await this.repository.save({
        tenantId: entity.id,
        tenantName: entity.name,
        status: 'soft-deleted',
        deletedAt: entity.deletedAt || new Date(),
        deletedBy: toActor(user),
      });
      await this.recordAuditCopy(TenantArchivedAuditAction, entity, user);
    } catch (err) {
      this.logger.error(`Failed to record archive of tenant '${entity.name}' (${entity.id}): ${err}`, LOG_CONTEXT);
    }
  }

  async recordPurged(entity: TenantEntity, user: User, method: TenantDeletionMethod): Promise<void> {
    try {
      const existing = await this.repository.get(entity.id);
      const purgedAt = new Date();
      await this.repository.save({
        tenantId: entity.id,
        tenantName: entity.name,
        deletedAt: existing?.deletedAt || entity.deletedAt || purgedAt,
        deletedBy: existing?.deletedBy || toActor(user),
        status: 'purged',
        purgedAt,
        purgedBy: toActor(user),
        purgeMethod: method,
      });
      await this.recordAuditCopy(TenantDeletedAuditAction, entity, user, { purgeMethod: method });
    } catch (err) {
      this.logger.error(`Failed to record purge of tenant '${entity.name}' (${entity.id}): ${err}`, LOG_CONTEXT);
    }
  }

  async recordRestored(entity: TenantEntity): Promise<void> {
    try {
      await this.repository.delete(entity.id);
    } catch (err) {
      this.logger.error(
        `Failed to clear deletion record of tenant '${entity.name}' (${entity.id}): ${err}`,
        LOG_CONTEXT,
      );
    }
  }

  private async recordAuditCopy(
    action: AuditAction,
    entity: TenantEntity,
    user: User,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.auditTenantId) {
      return;
    }

    const tenant = {
      id: `urn:ads:platform:tenant-service:v2:/tenants/${entity.id}`,
      name: entity.name,
      realm: entity.realm,
    };
    await this.auditService.record(action, {
      ...toTenantAuditDetails(user, tenant, { metadata }),
      tenantId: this.auditTenantId,
    });
  }
}
