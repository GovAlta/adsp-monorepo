import { TenantEntity } from '../models';
import { TenantDeletionRecord } from '../models/deletionRecord';
import { TenantStatus } from '../models/types';

interface TenantResponse {
  id: string;
  realm: string;
  name: string;
  status: TenantStatus;
  adminEmail?: string;
  deletedAt?: Date;
}

export function mapDeletionRecord(record: TenantDeletionRecord) {
  return {
    ...record,
    tenantId: `urn:ads:platform:tenant-service:v2:/tenants/${record.tenantId}`,
  };
}

export function mapTenant(tenant: TenantEntity, anonymous = false): TenantResponse {
  return anonymous
    ? {
        id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`,
        realm: tenant.realm,
        name: tenant.name,
        status: tenant.status,
      }
    : {
        id: `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`,
        realm: tenant.realm,
        name: tenant.name,
        status: tenant.status,
        adminEmail: tenant.adminEmail,
        ...(tenant.deletedAt ? { deletedAt: tenant.deletedAt } : {}),
      };
}
