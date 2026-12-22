import { AdspId, AuditCategories, AuditSeverities, type AuditAction, type AuditService } from '@abgov/adsp-service-sdk';
import type { Request, RequestHandler } from 'express';
import { requirePlatformAdmin } from './access';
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

export const TenantDataExported: AuditAction = {
  name: 'tenant-data.exported',
  version: 1,
  category: AuditCategories.DataAccess,
  severity: AuditSeverities.Info,
  description: "A user exported the tenant's records from the ADSP Unified Workspace.",
  metadataSchema: {
    type: 'object',
    properties: {
      page: { type: 'string', enum: ['feedback'] },
      format: { type: 'string', enum: ['csv'] },
      occurredFrom: { type: 'string' },
      occurredTo: { type: 'string' },
      sites: { type: 'array', items: { type: 'string' } },
      recordCount: { type: 'integer', minimum: 0 },
    },
    required: ['page', 'format', 'occurredFrom', 'occurredTo'],
    additionalProperties: false,
  },
};

export const WorkspaceAuditActions = [TenantDataViewed, TenantDataExported];

export interface TenantExport {
  occurredFrom: string;
  occurredTo: string;
  sites: string[];
}

export interface TenantAccess {
  tenantId: string;
  page: AuditedPage;
  status: 'success' | 'failure';
  recordCount?: number;
  export?: TenantExport;
}

export type RecordTenantAccess = (user: Express.User, access: TenantAccess) => void;

// Not awaited, and never throws: a read never waits on or fails because of audit-service. The SDK logs dropped entries.
export function createRecordTenantAccess(auditService: AuditService): RecordTenantAccess {
  return (user, { tenantId, page, status, recordCount, export: exported }) => {
    try {
      void auditService.record(exported ? TenantDataExported : TenantDataViewed, {
        tenantId: AdspId.parse(tenantId),
        status,
        actor: { id: user.id, type: 'user', name: user.name, email: user.email },
        metadata: exported ? { page, format: 'csv', ...exported, recordCount } : { page, recordCount },
      });
    } catch (err) {
      logger.warn(`Audit entry for ${page} in ${tenantId} not recorded: ${err}`);
    }
  };
}

type NamedTenant = (req: Request) => string | undefined;

export const firstTenantInBody: NamedTenant = (req) => {
  const tenants = (req.body as { tenants?: unknown } | undefined)?.tenants;
  const id = Array.isArray(tenants) ? tenants[0]?.id : undefined;
  return typeof id === 'string' && id ? id : undefined;
};

// A refused request is recorded once, in the first tenant it names; one that names none only reaches the log.
export function requirePlatformAdminAudited(
  recordAccess: RecordTenantAccess,
  page: AuditedPage,
  namedTenant: NamedTenant,
): RequestHandler {
  return async (req, res, next) => {
    if (req.user && req.user.platformRole !== 'admin') {
      const named = namedTenant(req);
      const tenant = named ? await findTenant(named).catch(() => undefined) : undefined;
      if (tenant) {
        recordAccess(req.user, { tenantId: tenant.id, page, status: 'failure' });
      }
    }
    requirePlatformAdmin(req, res, next);
  };
}
