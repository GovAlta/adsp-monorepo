import type { CreationLimit } from './tenantService';

export const tenantCount = (count: number) => `${count} ${count === 1 ? 'tenant' : 'tenants'}`;

/** False when the limit is unknown or there is none: tenant-service still refuses a create over the limit. */
export const hasNoTenantsLeft = (limit: CreationLimit | undefined): boolean => limit?.remaining === 0;
