import { AdspId, AuditCategories, AuditSeverities, type AuditAction, type AuditService } from '@abgov/adsp-service-sdk';
import type { RequestHandler } from 'express';
import { isPlatformRole, requirePlatformAdmin, requirePlatformRole } from './access';
import { findTenant } from './adsp/tenants';
import { logger } from './logger';

export type AuditedPage = 'audit-log' | 'event-logs' | 'feedback';

export const TenantDataViewed: AuditAction = {
  name: 'tenant-data.viewed',
  version: 1,
  category: AuditCategories.DataAccess,
  severity: AuditSeverities.Info,
  description: "A user read the tenant's records in the ADSP Unified Workspace.",
  metadataSchema: {
    type: 'object',
    properties: {
      page: { type: 'string', enum: ['audit-log', 'event-logs', 'feedback'] },
      recordCount: { type: 'integer', minimum: 0 },
    },
    required: ['page'],
    additionalProperties: false,
  },
};

export const WorkspaceAuditActions = [TenantDataViewed];

export interface TenantAccess {
  tenantId: string;
  page: AuditedPage;
  status: 'success' | 'failure';
  recordCount?: number;
}

export type RecordTenantAccess = (user: Express.User, access: TenantAccess) => void;

// Not awaited, and never throws: a read never waits on or fails because of audit-service. The SDK logs dropped entries.
export function createRecordTenantAccess(auditService: AuditService): RecordTenantAccess {
  return (user, { tenantId, page, status, recordCount }) => {
    try {
      void auditService.record(TenantDataViewed, {
        tenantId: AdspId.parse(tenantId),
        status,
        actor: { id: user.id, type: 'user', name: user.name, email: user.email },
        metadata: { page, recordCount },
      });
    } catch (err) {
      logger.warn(`Audit entry for ${page} in ${tenantId} not recorded: ${err}`);
    }
  };
}

// A refused request that names a tenant is recorded in that tenant; one that names none only reaches the log.
export function requirePlatformRoleAudited(
  recordAccess: RecordTenantAccess,
  page: AuditedPage,
  tenantParam: string,
): RequestHandler {
  return async (req, res, next) => {
    const named = req.query[tenantParam];
    if (req.user && !isPlatformRole(req.user.platformRole) && typeof named === 'string' && named) {
      const tenant = await findTenant(named).catch(() => undefined);
      if (tenant) {
        recordAccess(req.user, { tenantId: tenant.id, page, status: 'failure' });
      }
    }
    requirePlatformRole(req, res, next);
  };
}

function firstNamedTenantId(body: unknown): string | undefined {
  const tenants = (body as { tenants?: unknown } | undefined)?.tenants;
  const id = Array.isArray(tenants) ? tenants[0]?.id : undefined;
  return typeof id === 'string' && id ? id : undefined;
}

// As on the single-tenant routes, a refused request is recorded once, in the first tenant it names.
export function requirePlatformAdminAudited(recordAccess: RecordTenantAccess, page: AuditedPage): RequestHandler {
  return async (req, res, next) => {
    const named = firstNamedTenantId(req.body);
    if (req.user && req.user.platformRole !== 'admin' && named) {
      const tenant = await findTenant(named).catch(() => undefined);
      if (tenant) {
        recordAccess(req.user, { tenantId: tenant.id, page, status: 'failure' });
      }
    }
    requirePlatformAdmin(req, res, next);
  };
}
