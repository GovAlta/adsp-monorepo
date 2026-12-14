import { Router } from 'express';
import * as https from 'node:https';
import * as fs from 'node:fs';
import { environment } from '../environments/environment';

const PLATFORM_ROLES = [
  'platform:operator',
  'platform:tenant-admin',
  'platform:metrics-reader',
  'platform:audit-reader',
  'platform:feedback-reader',
];

function shellFor(roles: string[]): 'operator' | 'authenticated' | 'public' {
  if (roles.includes('platform:operator') || roles.includes('platform:tenant-admin')) return 'operator';
  return 'authenticated';
}

// Cache OpenShift RoleBinding data for 5 minutes to avoid per-request K8s API calls
interface RbacCache {
  admins: Set<string>;
  operators: Set<string>;
  fetchedAt: number;
}
let rbacCache: RbacCache | null = null;
const RBAC_TTL = 5 * 60 * 1000;

interface K8sRoleBinding {
  roleRef: { name: string };
  subjects?: Array<{ kind: string; name: string }>;
}
interface K8sRoleBindingList {
  items: K8sRoleBinding[];
}

function readSaFile(name: string): string | null {
  try {
    return fs.readFileSync(`/var/run/secrets/kubernetes.io/serviceaccount/${name}`, 'utf8').trim();
  } catch {
    return null;
  }
}

async function fetchRbacFromCluster(): Promise<{ admins: Set<string>; operators: Set<string> }> {
  const token = readSaFile('token');
  const namespace = readSaFile('namespace');
  const ca = readSaFile('ca.crt');
  if (!token || !namespace || !ca) throw new Error('Not running in-cluster');

  const data = await new Promise<K8sRoleBindingList>((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'kubernetes.default.svc',
        path: `/apis/rbac.authorization.k8s.io/v1/namespaces/${namespace}/rolebindings`,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        ca,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => {
          body += chunk.toString();
        });
        res.on('end', () => {
          if (!res.statusCode || res.statusCode >= 400) {
            reject(new Error(`K8s API HTTP ${res.statusCode}`));
          } else {
            try {
              resolve(JSON.parse(body) as K8sRoleBindingList);
            } catch (e) {
              reject(e);
            }
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(5000, () => {
      req.destroy();
      reject(new Error('K8s API timeout'));
    });
    req.end();
  });

  const admins = new Set<string>();
  const operators = new Set<string>();
  for (const rb of data.items ?? []) {
    for (const subject of rb.subjects ?? []) {
      if (subject.kind !== 'User') continue;
      const email = subject.name.toLowerCase();
      if (rb.roleRef.name === 'admin') admins.add(email);
      else if (rb.roleRef.name === 'edit' || rb.roleRef.name === 'view') operators.add(email);
    }
  }
  return { admins, operators };
}

export async function getRbacData(): Promise<{ admins: string[]; operators: string[] }> {
  if (!rbacCache || Date.now() - rbacCache.fetchedAt > RBAC_TTL) {
    try {
      const { admins, operators } = await fetchRbacFromCluster();
      rbacCache = { admins, operators, fetchedAt: Date.now() };
    } catch {
      return { admins: [], operators: [] };
    }
  }
  return {
    admins: Array.from(rbacCache.admins),
    operators: Array.from(rbacCache.operators),
  };
}

export type PlatformRole = 'admin' | 'operator' | 'none';

// Roles on the workspace's own Keycloak client, used where RoleBindings can't be read (local runs and UAT).
const PLATFORM_ADMIN_CLIENT_ROLE = 'platform-admin';
const PLATFORM_OPERATOR_CLIENT_ROLE = 'platform-operator';
// The role is worked out on every request, so a failed RoleBindings read is only retried after a minute.
const RBAC_RETRY_MS = 60 * 1000;
let rbacUnavailableUntil = 0;

function platformRoleFromClientRoles(keycloakRoles: string[]): PlatformRole {
  const clientRole = (role: string) => `${environment.PLATFORM_ROLE_CLIENT_ID}:${role}`;
  if (keycloakRoles.includes(clientRole(PLATFORM_ADMIN_CLIENT_ROLE))) return 'admin';
  if (keycloakRoles.includes(clientRole(PLATFORM_OPERATOR_CLIENT_ROLE))) return 'operator';
  return 'none';
}

export async function getPlatformRole(email: string, keycloakRoles: string[]): Promise<PlatformRole> {
  if (Date.now() < rbacUnavailableUntil) {
    return platformRoleFromClientRoles(keycloakRoles);
  }
  if (!rbacCache || Date.now() - rbacCache.fetchedAt > RBAC_TTL) {
    try {
      const { admins, operators } = await fetchRbacFromCluster();
      rbacCache = { admins, operators, fetchedAt: Date.now() };
    } catch {
      rbacUnavailableUntil = Date.now() + RBAC_RETRY_MS;
      return platformRoleFromClientRoles(keycloakRoles);
    }
  }

  const lc = email.toLowerCase();
  if (rbacCache.admins.has(lc)) return 'admin';
  if (rbacCache.operators.has(lc)) return 'operator';
  return 'none';
}

export function createSessionRouter(): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const user = req.user;
    // Keycloak's own check, the one keycloak-js uses, for whether its cookies reach a frame on this site.
    const cookieCheckUrl = `${environment.KEYCLOAK_ISSUER}/protocol/openid-connect/3p-cookies/step1.html`;
    if (!user) {
      res.json({
        authenticated: false,
        platformRoles: [],
        tenants: [],
        shell: 'public',
        platformRole: 'none',
        cookieCheckUrl,
      });
      return;
    }
    const platformRoles = user.roles.filter((r) => PLATFORM_ROLES.includes(r));
    const platformRole = user.platformRole ?? 'none';
    // Promote to operator shell when RBAC grants platform admin/operator, even without Keycloak role
    const shell = platformRole !== 'none' ? 'operator' : shellFor(platformRoles);
    res.json({
      authenticated: true,
      user: { sub: user.id, email: user.email, name: user.name },
      platformRoles,
      tenants: [],
      shell,
      platformRole,
      cookieCheckUrl,
    });
  });

  return router;
}
