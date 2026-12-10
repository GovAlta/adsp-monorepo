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

// True when every request path that matches specific also matches general.
function covers(general: PermissionEndpoint, specific: PermissionEndpoint): boolean {
  const generalSegments = segments(general.path);
  const specificSegments = segments(specific.path);
  return (
    general.method === specific.method &&
    generalSegments.length === specificSegments.length &&
    generalSegments.every(
      (segment, index) =>
        isParameter(segment) ||
        (!isParameter(specificSegments[index]) && segment.toLowerCase() === specificSegments[index].toLowerCase()),
    )
  );
}

// Overlapping endpoints are allowed when one is more specific, for example /subscribers/my-subscriber and
// /subscribers/:subscriber: the proxy uses the most specific match. They conflict when they have the same shape, or
// when each is more specific in a different segment, because then no single match is the most specific.
export function endpointsConflict(a: PermissionEndpoint, b: PermissionEndpoint): boolean {
  return endpointsOverlap(a, b) && covers(a, b) === covers(b, a);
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
