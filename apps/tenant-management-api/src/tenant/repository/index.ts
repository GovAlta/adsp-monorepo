import { TenantDeletionRepository } from './deletionRecord';
import { TenantRepository } from './tenant';

export * from './deletionRecord';
export * from './tenant';

export interface Repositories {
  isConnected: () => boolean;
  tenantRepository: TenantRepository;
  tenantDeletionRepository: TenantDeletionRepository;
}
