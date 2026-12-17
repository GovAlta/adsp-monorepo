import type { CatalogueChange, CatalogueError, Permission, PermissionGroup } from './types';

export const APPLICATION_REGISTRY_NAMESPACE = 'platform';
export const APPLICATION_REGISTRY_NAME = 'application-registry';
export const CORE_REGISTERING_TENANT = 'core';
export const TENANT_ADMIN_ROLE = 'urn:ads:platform:tenant-service:tenant-admin';

export type RegistrationRoles = Record<string, string[]>;

export type TenantScope = { type: 'selected'; tenantIds: string[] } | { type: 'all' };

export interface ApplicationRegistration {
  registeringTenantId: string;
  tenantScope: TenantScope;
  clientId: string;
  enabled: boolean;
  roles: RegistrationRoles;
  lastChange?: CatalogueChange;
}

export interface ApplicationRegistry {
  registrations: ApplicationRegistration[];
}

export interface RegistrationIssues {
  clientMissing: boolean;
  unknownRoles: string[];
  unknownPermissions: string[];
}

export interface RegistrationView extends ApplicationRegistration {
  clientName?: string;
  clientRoles: string[];
  issues: RegistrationIssues;
}

export interface RegistrableClient {
  clientId: string;
  name?: string;
  roles: string[];
}

export interface CreateRegistrationRequest {
  clientId: string;
  roles: RegistrationRoles;
  tenantScope?: TenantScope;
}

export interface UpdateRegistrationRequest {
  enabled: boolean;
  roles: RegistrationRoles;
  expectedLastChangeAt: string | null;
  tenantScope?: TenantScope;
}

export interface TenantCatalogue {
  groups: PermissionGroup[];
  permissions: Permission[];
}

const registrationProperties = {
  clientId: { type: 'string', minLength: 1 },
  enabled: { type: 'boolean' },
  roles: {
    type: 'object',
    additionalProperties: {
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: { type: 'string', minLength: 1 },
    },
  },
  lastChange: {
    type: 'object',
    required: ['userId', 'userName', 'at'],
    properties: {
      userId: { type: 'string' },
      userName: { type: 'string' },
      at: { type: 'string' },
    },
  },
};

export const applicationRegistrySchema: Record<string, unknown> = {
  type: 'object',
  required: ['registrations'],
  additionalProperties: false,
  properties: {
    registrations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['registeringTenantId', 'tenantScope', 'clientId', 'enabled', 'roles'],
        additionalProperties: false,
        properties: {
          registeringTenantId: { type: 'string', minLength: 1 },
          tenantScope: {
            oneOf: [
              {
                type: 'object',
                required: ['type'],
                additionalProperties: false,
                properties: { type: { const: 'all' } },
              },
              {
                type: 'object',
                required: ['type', 'tenantIds'],
                additionalProperties: false,
                properties: {
                  type: { const: 'selected' },
                  tenantIds: { type: 'array', uniqueItems: true, items: { type: 'string', minLength: 1 } },
                },
              },
            ],
          },
          ...registrationProperties,
        },
      },
    },
  },
};

export function isTenantScope(value: unknown): value is TenantScope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const { type, tenantIds, ...others } = value as Record<string, unknown>;
  if (Object.keys(others).length) {
    return false;
  }
  if (type === 'all') {
    return tenantIds === undefined;
  }
  return (
    type === 'selected' &&
    Array.isArray(tenantIds) &&
    tenantIds.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(tenantIds).size === tenantIds.length
  );
}

/**
 * Finds a registration of another registering tenant for the same client whose scope shares a tenant with the
 * candidate's scope. The proxy cannot choose between two such registrations for a token of that tenant.
 */
export function findOverlap(
  candidate: ApplicationRegistration,
  registrations: ApplicationRegistration[],
): { registration: ApplicationRegistration; tenantId: string } | undefined {
  const tenantsOf = (scope: TenantScope) => (scope.type === 'all' ? null : scope.tenantIds);
  const sharedTenant = (a: TenantScope, b: TenantScope) => {
    const [tenantsA, tenantsB] = [tenantsOf(a), tenantsOf(b)];
    if (!tenantsA && !tenantsB) {
      return 'all';
    }
    if (!tenantsA || !tenantsB) {
      return (tenantsA ?? tenantsB)[0];
    }
    return tenantsA.find((tenantId) => tenantsB.includes(tenantId));
  };

  for (const registration of registrations) {
    if (
      registration.clientId === candidate.clientId &&
      registration.registeringTenantId !== candidate.registeringTenantId
    ) {
      const tenantId = sharedTenant(candidate.tenantScope, registration.tenantScope);
      if (tenantId) {
        return { registration, tenantId };
      }
    }
  }
  return undefined;
}

export interface PermissionGrant {
  permissionId: string;
  registeringTenantId: string;
  clientId: string;
}

/** Finds the registrations that map an application role to each permission, whether the registration is on or off. */
export function findGrants(registrations: ApplicationRegistration[], permissionIds: string[]): PermissionGrant[] {
  return permissionIds.flatMap((permissionId) =>
    registrations
      .filter(({ roles }) => Object.values(roles).some((granted) => granted.includes(permissionId)))
      .map(({ registeringTenantId, clientId }) => ({ permissionId, registeringTenantId, clientId })),
  );
}

export function normalizeRoles(roles: RegistrationRoles): RegistrationRoles {
  return Object.entries(roles).reduce<RegistrationRoles>((normalized, [role, permissionIds]) => {
    const unique = [...new Set(permissionIds)];
    if (unique.length) {
      normalized[role] = unique;
    }
    return normalized;
  }, {});
}

export function validateRegistration(
  input: { enabled: boolean; roles: RegistrationRoles },
  { clientRoles, permissionIds }: { clientRoles: string[]; permissionIds: string[] },
): CatalogueError[] {
  const roles = normalizeRoles(input.roles);
  const errors: CatalogueError[] = [];

  for (const [role, rolePermissionIds] of Object.entries(roles)) {
    if (!clientRoles.includes(role)) {
      errors.push({ path: `roles.${role}`, message: `Role '${role}' is not a role of the client.` });
    }
    rolePermissionIds.forEach((permissionId, index) => {
      if (!permissionIds.includes(permissionId)) {
        errors.push({
          path: `roles.${role}[${index}]`,
          message: `Permission '${permissionId}' is not in the permission catalogue.`,
        });
      }
    });
  }

  if (input.enabled && !Object.keys(roles).length) {
    errors.push({
      path: 'enabled',
      message: 'A registration can be turned on only when at least one role has a permission.',
    });
  }

  return errors;
}

export function findRegistrationIssues(
  registration: Pick<ApplicationRegistration, 'roles'>,
  { clientRoles, permissionIds }: { clientRoles: string[] | null; permissionIds: string[] },
): RegistrationIssues {
  const roles = Object.keys(registration.roles);
  const mappedPermissionIds = new Set(Object.values(registration.roles).flat());

  return {
    clientMissing: clientRoles === null,
    unknownRoles: clientRoles === null ? [] : roles.filter((role) => !clientRoles.includes(role)).sort(),
    unknownPermissions: [...mappedPermissionIds].filter((id) => !permissionIds.includes(id)).sort(),
  };
}
