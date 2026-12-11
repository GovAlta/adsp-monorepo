import type { RegistrationIssues, RegistrationRoles } from '@core-services/permission-catalogue';

export function togglePermission(roles: RegistrationRoles, role: string, permissionId: string): RegistrationRoles {
  const current = roles[role] ?? [];
  return {
    ...roles,
    [role]: current.includes(permissionId) ? current.filter((id) => id !== permissionId) : [...current, permissionId],
  };
}

export function setGroup(
  roles: RegistrationRoles,
  role: string,
  permissionIds: string[],
  selected: boolean,
): RegistrationRoles {
  const current = roles[role] ?? [];
  return {
    ...roles,
    [role]: selected
      ? [...current, ...permissionIds.filter((id) => !current.includes(id))]
      : current.filter((id) => !permissionIds.includes(id)),
  };
}

export function removeUnknown(roles: RegistrationRoles, issues: RegistrationIssues): RegistrationRoles {
  return Object.entries(roles).reduce<RegistrationRoles>((result, [role, permissionIds]) => {
    if (!issues.unknownRoles.includes(role)) {
      result[role] = permissionIds.filter((id) => !issues.unknownPermissions.includes(id));
    }
    return result;
  }, {});
}
