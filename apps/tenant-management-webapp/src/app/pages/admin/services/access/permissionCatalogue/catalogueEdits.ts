import type { Permission, PermissionCatalogue, PermissionGroup } from '@core-services/permission-catalogue';

export const GROUP_IN_USE_MESSAGE = "Remove or move this group's permissions first.";

const inGroup = (permission: Permission, service: string, id: string) =>
  permission.service === service && permission.group === id;

export function upsertPermission(
  catalogue: PermissionCatalogue,
  permission: Permission,
  originalId?: string,
): PermissionCatalogue {
  const permissions = [...catalogue.permissions];
  const index = originalId === undefined ? -1 : permissions.findIndex(({ id }) => id === originalId);
  if (index >= 0) {
    permissions[index] = permission;
  } else {
    let insertAt = permissions.length;
    permissions.forEach((existing, existingIndex) => {
      if (inGroup(existing, permission.service, permission.group)) {
        insertAt = existingIndex + 1;
      }
    });
    permissions.splice(insertAt, 0, permission);
  }
  return { ...catalogue, permissions };
}

export function removePermission(catalogue: PermissionCatalogue, id: string): PermissionCatalogue {
  return { ...catalogue, permissions: catalogue.permissions.filter((permission) => permission.id !== id) };
}

export function upsertGroup(
  catalogue: PermissionCatalogue,
  group: PermissionGroup,
  original?: { service: string; id: string },
): PermissionCatalogue {
  if (!original) {
    return { ...catalogue, groups: [...catalogue.groups, group] };
  }
  return {
    ...catalogue,
    groups: catalogue.groups.map((existing) =>
      existing.service === original.service && existing.id === original.id ? group : existing,
    ),
    permissions: catalogue.permissions.map((permission) =>
      inGroup(permission, original.service, original.id) ? { ...permission, group: group.id } : permission,
    ),
  };
}

export function canRemoveGroup(catalogue: PermissionCatalogue, service: string, id: string): boolean {
  return !catalogue.permissions.some((permission) => inGroup(permission, service, id));
}

export function removeGroup(catalogue: PermissionCatalogue, service: string, id: string): PermissionCatalogue {
  if (!canRemoveGroup(catalogue, service, id)) {
    throw new Error(GROUP_IN_USE_MESSAGE);
  }
  return { ...catalogue, groups: catalogue.groups.filter((group) => group.service !== service || group.id !== id) };
}
