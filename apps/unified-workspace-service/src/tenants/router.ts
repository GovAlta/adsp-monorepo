import { Router } from 'express';
import { adspGet } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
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
interface Membership {
  id: string;
  name: string;
  realm: string;
  roles: string[];
}

// Read with the user's own token, so tenant-service returns only that user's memberships (CS-5975).
async function getMemberships(accessToken?: string): Promise<Membership[] | null> {
  if (!accessToken) {
    return null;
  }
  try {
    const { results } = await adspGet<{ results: Membership[] }>(
      `${serviceUrl('tenant-service:v2')}/memberships`,
      accessToken,
    );
    return results;
  } catch (err) {
    logger.warn(`Tenant memberships unavailable: ${(err as Error).message}`);
    return null;
  }
}

export function createTenantsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { search, status, page = '1', pageSize = '25' } = req.query;
    const pageNum = parseInt(String(page), 10);
    const size = parseInt(String(pageSize), 10);

    try {
      const memberships = await getMemberships(req.session.accessToken);
      const rolesByRealm = new Map((memberships ?? []).map(({ realm, roles }) => [realm, roles]));

      // Platform users see every tenant; everyone else sees only the tenants they're a member of. Both read with the
      // user's own token, so AUW holds no credential for the full list.
      const listedTenants: TenantServiceResult[] =
        req.session.user?.platformRole === 'none'
          ? (memberships ?? [])
          : (
              await adspGet<TenantServiceResponse>(
                `${serviceUrl('tenant-service:v2')}/tenants`,
                req.session.accessToken,
              )
            ).results;

      let tenants = listedTenants.map((t) => ({
        id: t.id,
        name: t.name,
        realm: t.realm,
        status: (t.status || 'active').toLowerCase().trim(),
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
