import { isEqual } from 'lodash';
import type { PermissionCatalogue, PermissionEndpoint } from './types';

const segments = (path: string) => path.split('/').slice(1);
const isParameter = (segment: string) => segment.startsWith(':');

// Express matches paths case-insensitively and a parameter segment matches any segment, so two endpoints overlap
// when one request path could match both.
export function endpointsOverlap(a: PermissionEndpoint, b: PermissionEndpoint): boolean {
  if (a.method !== b.method) {
    return false;
  }

  const aSegments = segments(a.path);
  const bSegments = segments(b.path);
  return (
    aSegments.length === bSegments.length &&
    aSegments.every(
      (segment, index) =>
        isParameter(segment) ||
        isParameter(bSegments[index]) ||
        segment.toLowerCase() === bSegments[index].toLowerCase(),
    )
  );
}

// Ranks two endpoints that can match the same request. At the first segment where one has a literal and the other a
// parameter, the literal wins, so the proxy picks one endpoint even for crossed shapes such as
// /definitions/:namespace/:name and /:namespace/values/:name. Negative means a wins; 0 means the same shape.
export function compareEndpointSpecificity(a: PermissionEndpoint, b: PermissionEndpoint): number {
  const aSegments = segments(a.path);
  const bSegments = segments(b.path);
  for (let index = 0; index < Math.min(aSegments.length, bSegments.length); index++) {
    const aIsParameter = isParameter(aSegments[index]);
    if (aIsParameter !== isParameter(bSegments[index])) {
      return aIsParameter ? 1 : -1;
    }
  }
  return 0;
}

// Overlapping endpoints conflict only when they have the same shape, because then no rule can pick one of them.
export function endpointsConflict(a: PermissionEndpoint, b: PermissionEndpoint): boolean {
  return endpointsOverlap(a, b) && compareEndpointSpecificity(a, b) === 0;
}

const content = ({ groups, permissions }: PermissionCatalogue) => ({ groups, permissions });

export function isSameCatalogue(a: PermissionCatalogue, b: PermissionCatalogue): boolean {
  return isEqual(content(a), content(b));
}

export function diffPermissionIds(
  before: PermissionCatalogue,
  after: PermissionCatalogue,
): { added: string[]; changed: string[]; removed: string[] } {
  const beforeById = new Map(before.permissions.map((permission) => [permission.id, permission]));
  const afterIds = new Set(after.permissions.map(({ id }) => id));

  return {
    added: after.permissions.filter(({ id }) => !beforeById.has(id)).map(({ id }) => id).sort(),
    changed: after.permissions
      .filter((permission) => beforeById.has(permission.id) && !isEqual(beforeById.get(permission.id), permission))
      .map(({ id }) => id)
      .sort(),
    removed: before.permissions.filter(({ id }) => !afterIds.has(id)).map(({ id }) => id).sort(),
  };
}
