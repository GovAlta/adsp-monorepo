import { Router } from 'express';
import { getServiceToken } from '../adsp/client';
import { failureOf } from '../adsp/tenantReads';
import { logger } from '../logger';
import { readCatalog } from './catalog';
import { parsePagesRequest } from './pagesRequest';
import { readAcrossTenants } from './tenantPage';

// One page across the named tenants, merged by audit-service. audit-service records the read in each tenant whose
// events it returns, so the workspace adds no entry of its own.
export function createAuditRouter(): Router {
  const router = Router();

  router.post('/pages', async (req, res) => {
    const parsed = parsePagesRequest(req.body);
    if ('error' in parsed) {
      return res.status(400).json({ error: parsed.error });
    }
    const { tenantIds, query, top, after } = parsed.request;
    try {
      const page = await readAcrossTenants(await getServiceToken(), tenantIds, query, top, after);
      res.set('Cache-Control', 'no-store');
      return res.json(page);
    } catch (err) {
      logger.warn(`Audit events unavailable: ${failureOf(err)}`);
      return res.status(502).json({ error: 'Audit events are unavailable.' });
    }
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
