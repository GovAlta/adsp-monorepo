import type { RegistrationIssues, RegistrationRoles } from '@core-services/permission-catalogue';

export function setGroupSelection(
  roles: RegistrationRoles,
  role: string,
  groupIds: string[],
  selected: string[],
): RegistrationRoles {
  const kept = (roles[role] ?? []).filter((id) => !groupIds.includes(id) || selected.includes(id));
  return { ...roles, [role]: [...kept, ...selected.filter((id) => !kept.includes(id))] };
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
