import { Router } from 'express';
import { getServiceToken } from '../adsp/client';
import type { RecordTenantAccess } from '../audit';
import { logger } from '../logger';
import { readCatalog } from './catalog';
import { parsePagesRequest } from './pagesRequest';
import { readPages } from './tenantPage';

// Returns each tenant's next page; the app merges them, so the order is decided in one place.
export function createAuditRouter(recordAccess: RecordTenantAccess): Router {
  const router = Router();

  router.post('/pages', async (req, res) => {
    const parsed = parsePagesRequest(req.body);
    if ('error' in parsed) {
      return res.status(400).json({ error: parsed.error });
    }
    const { tenants, query, top } = parsed.request;

    let token: string;
    try {
      token = await getServiceToken();
    } catch (err) {
      logger.warn(`Audit pages unavailable: ${(err as Error).message}`);
      return res.status(502).json({ error: 'Audit events are unavailable.' });
    }

    let callerGone = false;
    res.on('close', () => {
      callerGone = !res.writableFinished;
    });
    const pages = await readPages(token, tenants, query, top, () => callerGone);
    for (const page of pages) {
      if (page.status === 'ok') {
        recordAccess(req.user, {
          tenantId: page.tenantId,
          page: 'audit-log',
          status: 'success',
          recordCount: page.events.length,
        });
      }
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ pages });
  });

  router.get('/actions', async (req, res) => {
    const { tenantId } = req.query;
    try {
      const services = await readCatalog(
        await getServiceToken(),
        typeof tenantId === 'string' && tenantId ? tenantId : undefined,
      );
      return res.json({ services });
    } catch (err) {
      logger.warn(`Audit actions unavailable: ${(err as Error).message}`);
      return res.status(502).json({ error: 'Audit actions are unavailable.' });
    }
  });

  return router;
}
