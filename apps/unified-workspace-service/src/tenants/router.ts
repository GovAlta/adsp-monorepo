import { Router } from 'express';
import { isPlatformRole } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { getMemberships } from '../adsp/memberships';
import { logger } from '../logger';

interface TenantServiceResult {
  id: string;
  name: string;
  realm: string;
  status?: string;
  adminEmail?: string;
}
interface TenantServiceResponse {
  results: TenantServiceResult[];
  page?: { size: number };
}
async function listArchivedTenants(url: string): Promise<TenantServiceResult[]> {
  try {
    return (await adspGet<TenantServiceResponse>(`${url}?status=archived`, await getServiceToken()))?.results ?? [];
  } catch (err) {
    logger.warn(`Archived tenants unavailable: ${(err as Error).message}`);
    return [];
  }
}

async function listAllTenants(bearer: string | undefined, includeArchived: boolean): Promise<TenantServiceResult[]> {
  const url = `${serviceUrl('tenant-service:v2')}/tenants`;
  const [active, archived] = await Promise.all([
    adspGet<TenantServiceResponse>(url, bearer),
    includeArchived ? listArchivedTenants(url) : [],
  ]);
  return [...active.results, ...archived];
}

function toWorkspaceStatus(status?: string): string {
  const normalized = (status || 'active').toLowerCase().trim();
  return normalized === 'archived' ? 'deleted' : normalized;
}

export function createTenantsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { search, status, page = '1', pageSize = '25' } = req.query;
    const pageNum = parseInt(String(page), 10);
    const size = parseInt(String(pageSize), 10);

    try {
      const memberships = await getMemberships(req.user?.token?.bearer);
      const rolesByRealm = new Map((memberships ?? []).map(({ realm, roles }) => [realm, roles]));

      // Platform users see every tenant; everyone else sees only the tenants they're a member of. Both read with the
      // user's own token, so AUW holds no credential for the full list.
      const listedTenants: TenantServiceResult[] = isPlatformRole(req.user?.platformRole)
        ? await listAllTenants(req.user?.token?.bearer, req.user?.platformRole === 'admin')
        : (memberships ?? []);

      let tenants = listedTenants.map((t) => ({
        id: t.id,
        name: t.name,
        realm: t.realm,
        status: toWorkspaceStatus(t.status),
        // null when the user isn't a member of the tenant.
        roles: rolesByRealm.get(t.realm) ?? null,
        openUrl: `${serviceUrl('tenant-app')}/admin?realm=${t.realm}`,
      }));
      if (search) tenants = tenants.filter((t) => t.name.toLowerCase().includes(String(search).toLowerCase()));
      if (status && status !== 'all') tenants = tenants.filter((t) => t.status === status);
      const start = (pageNum - 1) * size;
      res.set('Cache-Control', 'no-store');
      return res.json({
        tenants: tenants.slice(start, start + size),
        total: tenants.length,
        page: pageNum,
        pageSize: size,
        membershipsAvailable: memberships !== null,
      });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch tenants', detail: (err as Error).message });
    }
  });

  return router;
}
