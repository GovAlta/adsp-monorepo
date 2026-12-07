const TENANT_ADMIN_ROLE = 'urn:ads:platform:tenant-service:tenant-admin';
const CLIENT_ROLE = /^urn:ads:([^:]+):([^:]+):(.+)$/;

export interface ParsedRoles {
  platform: Array<{ service: string; role: string }>;
  tenant: Array<{ namespace: string; service: string; role: string }>;
  realm: string[];
  total: number;
}

// The plain name shown for a member's access to a tenant; Keycloak role names are shown only in the details.
export function roleLabel(roles: string[]): string {
  return roles.includes(TENANT_ADMIN_ROLE) ? 'Tenant admin' : 'Member';
}

export function parseRoles(roles: string[]): ParsedRoles {
  const parsed: ParsedRoles = { platform: [], tenant: [], realm: [], total: roles.length };
  for (const role of roles) {
    const match = CLIENT_ROLE.exec(role);
    if (!match) {
      parsed.realm.push(role);
    } else if (match[1] === 'platform') {
      parsed.platform.push({ service: match[2], role: match[3] });
    } else {
      parsed.tenant.push({ namespace: match[1], service: match[2], role: match[3] });
    }
  }
  return parsed;
}
