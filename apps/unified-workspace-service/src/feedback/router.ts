import { Router } from 'express';
import { FEEDBACK_READER, refuseMissingRole, resolveTenantScope } from '../access';
import { getServiceToken } from '../adsp/client';
import { findTenant } from '../adsp/tenants';
import { failureOf } from '../adsp/tenantReads';
import type { RecordTenantAccess } from '../audit';
import { logger } from '../logger';
import { parseExportRequest } from './exportRequest';
import { parsePagesRequest } from './pagesRequest';
import { readPages, readTenantSites } from './tenantPage';

// Returns each tenant's next page; the app merges them, so the order is decided in one place.
export function createFeedbackRouter(recordAccess: RecordTenantAccess): Router {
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
      logger.warn(`Feedback pages unavailable: ${(err as Error).message}`);
      return res.status(502).json({ error: 'Feedback is unavailable.' });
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
          page: 'feedback',
          status: 'success',
          recordCount: page.feedback.length,
        });
      }
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ pages });
  });

  router.get('/sites', async (req, res) => {
    const { tenantId } = req.query;
    if (typeof tenantId !== 'string' || !tenantId) {
      return res.status(400).json({ error: 'tenantId is required.' });
    }
    try {
      return res.json({ sites: await readTenantSites(await getServiceToken(), tenantId) });
    } catch (err) {
      logger.warn(`Feedback sites for ${tenantId} unavailable: ${failureOf(err)}`);
      return res.status(502).json({ error: 'Feedback sites are unavailable.' });
    }
  });

  return router;
}

export function createFeedbackExportsRouter(recordAccess: RecordTenantAccess): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const parsed = parseExportRequest(req.body);
    if ('error' in parsed) {
      return res.status(400).json({ error: parsed.error });
    }
    const { tenantId, occurredFrom, occurredTo, sites, status, recordCount } = parsed.request;

    try {
      const tenant = await findTenant(tenantId);
      if (!tenant) {
        return res.status(404).json({ error: 'Tenant not found.' });
      }
      const scope = await resolveTenantScope(req.user, FEEDBACK_READER);
      if (!scope.allows(tenant)) {
        return refuseMissingRole(res, FEEDBACK_READER);
      }
      recordAccess(req.user, {
        tenantId: tenant.id,
        page: 'feedback',
        status,
        recordCount,
        export: { occurredFrom, occurredTo, sites },
      });
      return res.status(204).end();
    } catch (err) {
      logger.warn(`Feedback export for ${tenantId} not recorded: ${failureOf(err)}`);
      return res.status(502).json({ error: 'The export could not be recorded.' });
    }
  });

  return router;
}
