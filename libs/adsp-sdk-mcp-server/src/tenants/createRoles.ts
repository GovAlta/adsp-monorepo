import { decode } from 'jsonwebtoken';

// Mirrors tenant-service's requireBetaTesterOrAdmin on POST /tenants: both are plain core-realm roles.
const CREATE_ROLES = ['beta-tester', 'tenant-service-admin'];

/** Whether tenant-service would let this token create a tenant. The server verified the token when it stored it. */
export function canCreateTenants(accessToken: string): boolean {
  const claims = decode(accessToken, { json: true }) as { realm_access?: { roles?: unknown } } | null;
  const roles = claims?.realm_access?.roles;
  return Array.isArray(roles) && roles.some((role) => CREATE_ROLES.includes(role));
}
