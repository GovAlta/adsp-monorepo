export type TenantDeletionStatus = 'soft-deleted' | 'purged';

export type TenantDeletionMethod = 'api' | 'automated';

export interface TenantDeletionActor {
  id: string;
  name: string;
}

export interface TenantDeletionRecord {
  tenantId: string;
  tenantName: string;
  status: TenantDeletionStatus;
  deletedAt: Date;
  deletedBy: TenantDeletionActor;
  purgedAt?: Date;
  purgedBy?: TenantDeletionActor;
  purgeMethod?: TenantDeletionMethod;
}
