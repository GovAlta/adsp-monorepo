let _adminToken: string | null = null;
let _adminTokenExp = 0;

function keycloakBase(): string {
  return (process.env.KEYCLOAK_ISSUER ?? '').replace(/\/realms\/[^/]+\/?$/, '');
}

async function adminToken(): Promise<string | null> {
  if (_adminToken && Date.now() < _adminTokenExp - 30_000) return _adminToken;
  const user = process.env.KEYCLOAK_ADMIN;
  const pass = process.env.KEYCLOAK_ADMIN_PASSWORD;
  if (!user || !pass) return null;
  try {
    const r = await fetch(`${keycloakBase()}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: user, password: pass }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return null;
    const d = (await r.json()) as { access_token: string; expires_in: number };
    _adminToken = d.access_token;
    _adminTokenExp = Date.now() + d.expires_in * 1_000;
    return _adminToken;
  } catch {
    _adminToken = null;
    return null;
  }
}

export interface ParsedRoles {
  platform: Array<{ service: string; role: string }>;
  tenant: Array<{ namespace: string; service: string; role: string }>;
  account: string[];
  realm: string[];
  total: number;
}

const EMPTY_ROLES: ParsedRoles = { platform: [], tenant: [], account: [], realm: [], total: 0 };

export async function getUserRolesInRealm(realm: string, userEmail: string): Promise<ParsedRoles | null> {
  const token = await adminToken();
  if (!token) return null;

  const base = keycloakBase();
  const headers = { Authorization: `Bearer ${token}` };
  const enc = encodeURIComponent;

  try {
    const emailLower = userEmail.toLowerCase();
    let uid: string | undefined;

    const exactR = await fetch(`${base}/admin/realms/${enc(realm)}/users?email=${enc(emailLower)}&exact=true&max=2`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    });
    // 404 = realm doesn't exist; treat as no roles rather than an error
    if (exactR.status === 404) return EMPTY_ROLES;
    if (exactR.ok) {
      const exactUsers = (await exactR.json()) as Array<{ id: string; email?: string }>;
      uid = exactUsers[0]?.id;
    }

    if (!uid) {
      const searchR = await fetch(`${base}/admin/realms/${enc(realm)}/users?search=${enc(emailLower)}&max=20`, {
        headers,
        signal: AbortSignal.timeout(5_000),
      });
      if (searchR.status === 404) return EMPTY_ROLES;
      if (!searchR.ok) return null; // genuine error (401, 5xx) → propagate as unavailable
      const searchUsers = (await searchR.json()) as Array<{ id: string; email?: string }>;
      uid = searchUsers.find((u) => (u.email ?? '').toLowerCase() === emailLower)?.id;
    }

    // User simply doesn't exist in this realm — no roles, not an error
    if (!uid) return EMPTY_ROLES;

    // /role-mappings returns { realmMappings, clientMappings } where clientMappings keys
    // are already the clientId strings — no UUID→clientId lookup needed.
    const rolesR = await fetch(`${base}/admin/realms/${enc(realm)}/users/${uid}/role-mappings`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    });
    if (!rolesR.ok) return rolesR.status === 404 ? EMPTY_ROLES : null;

    const roleMappings = (await rolesR.json()) as {
      realmMappings?: Array<{ name: string }>;
      clientMappings?: Record<string, { mappings: Array<{ name: string }> }>;
    };

    const platform: ParsedRoles['platform'] = [];
    const tenant: ParsedRoles['tenant'] = [];
    const account: string[] = [];
    const realmRoles: string[] = [];

    for (const role of roleMappings.realmMappings ?? []) {
      if (!role.name.startsWith('default-roles-')) {
        realmRoles.push(role.name);
      }
    }

    for (const [clientId, clientData] of Object.entries(roleMappings.clientMappings ?? {})) {
      for (const role of clientData.mappings ?? []) {
        if (clientId === 'account' || clientId.startsWith('account-')) {
          account.push(role.name);
          continue;
        }
        const parts = clientId.split(':');
        if (parts.length >= 4 && parts[0] === 'urn' && parts[1] === 'ads') {
          const ns = parts[2];
          const svc = parts.slice(3).join(':');
          if (ns === 'platform') {
            platform.push({ service: svc, role: role.name });
          } else {
            tenant.push({ namespace: ns, service: svc, role: role.name });
          }
        } else {
          account.push(`${clientId}:${role.name}`);
        }
      }
    }

    const total = platform.length + tenant.length + account.length + realmRoles.length;
    return { platform, tenant, account, realm: realmRoles, total };
  } catch {
    return null;
  }
}
