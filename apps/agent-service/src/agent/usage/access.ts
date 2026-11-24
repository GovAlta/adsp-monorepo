import { isAllowedUser, type Tenant, type User } from '@abgov/adsp-service-sdk';

/** Tenant administrators hold tenant-admin as a client role of the tenant service, so it is named with the client. */
export const TENANT_ADMIN_ROLE = 'urn:ads:platform:tenant-service:tenant-admin';

/** Reads comma-separated tenant names, compared without case. */
export function parseTenantNames(value: string): Set<string> {
  return new Set(
    value
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * The model key is shared by every tenant, so its usage is for the platform team: core realm users, and tenant
 * administrators of the tenants the team works in.
 */
export function canViewKeyUsage(
  user: User | undefined,
  tenant: Pick<Tenant, 'id' | 'name'> | undefined,
  tenantNames: Set<string>,
): boolean {
  if (!user) {
    return false;
  }
  if (user.isCore) {
    return true;
  }

  return (
    !!tenant?.name && tenantNames.has(tenant.name.toLowerCase()) && isAllowedUser(user, tenant.id, TENANT_ADMIN_ROLE)
  );
}
