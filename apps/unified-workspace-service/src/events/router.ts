import { Router } from 'express';
import { getServiceToken } from '../adsp/client';
import type { RecordTenantAccess } from '../audit';
import { logger } from '../logger';
import { parsePagesRequest } from './pagesRequest';
import { readPages } from './tenantPage';

// Returns each tenant's next page; the app merges them, so the order is decided in one place.
export function createEventsRouter(recordAccess: RecordTenantAccess): Router {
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
      logger.warn(`Event pages unavailable: ${(err as Error).message}`);
      return res.status(502).json({ error: 'Events are unavailable.' });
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
          page: 'event-logs',
          status: 'success',
          recordCount: page.events.length,
        });
      }
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ pages });
  });

  return router;
}
