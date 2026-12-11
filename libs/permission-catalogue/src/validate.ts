import { endpointsConflict } from './compare';
import type { CatalogueError, HttpMethod, Permission, PermissionCatalogue, PermissionEndpoint } from './types';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const SERVICE_LEVEL_PATHS = ['/', '/health', '/swagger/docs/v1'];
const PERMISSION_ID = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;
const PATH = /^(\/([A-Za-z0-9._~-]+|:[A-Za-z][A-Za-z0-9]*))+$/;

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

function requireFields(record: object, fields: string[], path: string, errors: CatalogueError[]): void {
  for (const field of fields) {
    const value = record?.[field];
    if (typeof value !== 'string' || !value.trim()) {
      errors.push({ path: `${path}.${field}`, message: `'${field}' is required.` });
    }
  }
}

function validateEndpoint(endpoint: PermissionEndpoint, path: string, errors: CatalogueError[]): boolean {
  const before = errors.length;
  requireFields(endpoint, ['method', 'path'], path, errors);
  if (errors.length > before) {
    return false;
  }

  if (!METHODS.includes(endpoint.method)) {
    errors.push({ path: `${path}.method`, message: `Method '${endpoint.method}' is not allowed.` });
  } else if (endpoint.method === 'GET' && SERVICE_LEVEL_PATHS.includes(endpoint.path)) {
    errors.push({
      path,
      message: `GET ${endpoint.path} is a service-level endpoint and cannot be in the catalogue.`,
    });
  } else if (!PATH.test(endpoint.path)) {
    errors.push({
      path: `${path}.path`,
      message: `Path '${endpoint.path}' must start with / and contain only literal segments or :name parameters.`,
    });
  }
  return errors.length === before;
}

export function validateCatalogue(catalogue: PermissionCatalogue): CatalogueError[] {
  const errors: CatalogueError[] = [];
  const { groups, permissions } = catalogue || ({} as PermissionCatalogue);
  if (!isList(groups)) {
    errors.push({ path: 'groups', message: "'groups' must be a list." });
  }
  if (!isList(permissions)) {
    errors.push({ path: 'permissions', message: "'permissions' must be a list." });
  }
  if (errors.length) {
    return errors;
  }

  const groupKeys = new Set<string>();
  groups.forEach((group, index) => {
    const path = `groups[${index}]`;
    requireFields(group, ['id', 'service', 'name'], path, errors);
    const key = `${group?.service} ${group?.id}`;
    if (groupKeys.has(key)) {
      errors.push({
        path: `${path}.id`,
        message: `Group ID '${group.id}' is used more than once for service ${group.service}.`,
      });
    }
    groupKeys.add(key);
  });

  const permissionIds = new Set<string>();
  const checkedEndpoints: { permission: Permission; endpoint: PermissionEndpoint }[] = [];
  permissions.forEach((permission, index) => {
    const path = `permissions[${index}]`;
    requireFields(permission, ['id', 'name', 'description', 'service', 'group'], path, errors);

    if (typeof permission?.id === 'string') {
      if (permissionIds.has(permission.id)) {
        errors.push({ path: `${path}.id`, message: `Permission ID '${permission.id}' is used more than once.` });
      } else if (!PERMISSION_ID.test(permission.id)) {
        errors.push({
          path: `${path}.id`,
          message: `Permission ID '${permission.id}' must have the form resource.operation in camelCase.`,
        });
      }
      permissionIds.add(permission.id);
    }

    if (permission?.group && !groupKeys.has(`${permission.service} ${permission.group}`)) {
      errors.push({
        path: `${path}.group`,
        message: `Group '${permission.group}' does not exist for service ${permission.service}.`,
      });
    }

    if (!isList(permission?.endpoints) || permission.endpoints.length === 0) {
      errors.push({
        path: `${path}.endpoints`,
        message: `Permission '${permission?.id}' must have at least one endpoint.`,
      });
      return;
    }

    permission.endpoints.forEach((endpoint, endpointIndex) => {
      const endpointPath = `${path}.endpoints[${endpointIndex}]`;
      if (!validateEndpoint(endpoint, endpointPath, errors)) {
        return;
      }

      const other = checkedEndpoints.find(
        (checked) =>
          checked.permission !== permission &&
          checked.permission.service === permission.service &&
          endpointsConflict(checked.endpoint, endpoint),
      );
      if (other) {
        errors.push({
          path: endpointPath,
          message: `${endpoint.method} ${endpoint.path} on ${permission.service} is in both '${other.permission.id}' and '${permission.id}'.`,
        });
      }
      checkedEndpoints.push({ permission, endpoint });
    });
  });

  return errors;
}
