import type { Permission, PermissionCatalogue, PermissionGroup } from '@core-services/permission-catalogue';

export interface ServiceSection {
  service: string;
  groups: { group: PermissionGroup; permissions: Permission[] }[];
}

export function filterPermissions(catalogue: PermissionCatalogue, search: string, service: string | null): Permission[] {
  const term = search.trim().toLowerCase();
  return catalogue.permissions.filter(
    (permission) =>
      (!service || permission.service === service) &&
      (!term ||
        [permission.id, permission.name, permission.description, ...permission.endpoints.map(({ path }) => path)].some(
          (value) => value?.toLowerCase().includes(term),
        )),
  );
}

export function groupByServiceAndGroup(
  catalogue: PermissionCatalogue,
  permissions: Permission[],
  { includeEmpty = false }: { includeEmpty?: boolean } = {},
): ServiceSection[] {
  const sections: ServiceSection[] = [];
  for (const group of catalogue.groups) {
    const groupPermissions = permissions.filter(
      (permission) => permission.service === group.service && permission.group === group.id,
    );
    if (!groupPermissions.length && !includeEmpty) {
      continue;
    }
    let section = sections.find(({ service }) => service === group.service);
    if (!section) {
      section = { service: group.service, groups: [] };
      sections.push(section);
    }
    section.groups.push({ group, permissions: groupPermissions });
  }
  return sections;
}

export function catalogueServices(catalogue: PermissionCatalogue): string[] {
  return [...new Set(catalogue.groups.map(({ service }) => service))];
}
