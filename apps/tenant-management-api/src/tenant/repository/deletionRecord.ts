import { TenantDeletionRecord, TenantDeletionStatus } from '../models/deletionRecord';

export interface TenantDeletionRepository {
  save(record: TenantDeletionRecord): Promise<TenantDeletionRecord>;
  get(tenantId: string): Promise<TenantDeletionRecord | null>;
  find(criteria?: { statusEquals?: TenantDeletionStatus }): Promise<TenantDeletionRecord[]>;
  delete(tenantId: string): Promise<boolean>;
}
