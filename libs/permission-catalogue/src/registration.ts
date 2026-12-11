import type { CatalogueChange, CatalogueError, Permission, PermissionGroup } from './types';

export const APPLICATION_REGISTRATIONS_NAMESPACE = 'platform';
export const APPLICATION_REGISTRATIONS_NAME = 'application-registrations';
export const TENANT_ADMIN_ROLE = 'urn:ads:platform:tenant-service:tenant-admin';

export type RegistrationRoles = Record<string, string[]>;

export interface ApplicationRegistration {
  clientId: string;
  enabled: boolean;
  roles: RegistrationRoles;
  lastChange?: CatalogueChange;
}

export type ApplicationRegistrations = Record<string, ApplicationRegistration>;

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
}

export interface UpdateRegistrationRequest {
  enabled: boolean;
  roles: RegistrationRoles;
  expectedLastChangeAt: string | null;
}

export type CataloguePermissionSummary = Omit<Permission, 'endpoints'>;

export interface TenantCatalogue {
  groups: PermissionGroup[];
  permissions: CataloguePermissionSummary[];
}

export const applicationRegistrationsSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: {
    type: 'object',
    required: ['clientId', 'enabled', 'roles'],
    additionalProperties: false,
    properties: {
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
    },
  },
};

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
  registration: ApplicationRegistration,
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
