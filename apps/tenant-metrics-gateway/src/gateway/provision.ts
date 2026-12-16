import { User } from '@abgov/adsp-service-sdk';
import { json, RequestHandler, Router } from 'express';
import { Logger } from 'winston';
import { TenantGrafanaLifecycle } from './lifecycle';

const LOG_CONTEXT = { context: 'TenantProvisioning' };

// Only tenant service sets up a tenant's team and folder, while it creates the tenant (CS-6055).
export const TENANT_SERVICE_CLIENT_ID = 'urn:ads:platform:tenant-service';
// A bare tenant ID, as on the adsp_tenant_id metric label.
const TENANT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_NAME_LENGTH = 200;

// Opens tenant Grafana on the default dashboard with the tenant selected.
export const tenantDashboardUrl = (gatewayUrl: string, tenantId: string): string =>
  `${gatewayUrl.replace(/\/$/, '')}/gateway/open?tenant=${encodeURIComponent(tenantId)}`;

interface TenantProvisionRouterProps {
  logger: Logger;
  lifecycle: Pick<TenantGrafanaLifecycle, 'ensureTenant'>;
  gatewayUrl: string;
  // Authenticates the core realm bearer token of the request and sets req.user.
  authenticate: RequestHandler;
}

/**
 * PUT /:tenantId with { name } sets up the tenant's team and folder in tenant Grafana and returns their links. Tenant
 * service calls it with its own service account token before it marks a new tenant ready; the reconcile still backfills
 * and retries. Setting up a tenant that has them changes nothing.
 */
export function createTenantProvisionRouter({
  logger,
  lifecycle,
  gatewayUrl,
  authenticate,
}: TenantProvisionRouterProps): Router {
  const router = Router();
  router.put('/:tenantId', authenticate, json({ limit: '2kb' }), async (req, res) => {
    const user = req.user as User | undefined;
    if (!user?.isCore || user.token?.azp !== TENANT_SERVICE_CLIENT_ID) {
      logger.warn(`Refused to set up a tenant for client ${user?.token?.azp ?? '(none)'}.`, LOG_CONTEXT);
      res.status(403).json({ errorMessage: 'Only tenant service sets up tenants in tenant metrics.' });
      return;
    }

    const { tenantId } = req.params;
    const name = req.body?.name;
    if (!TENANT_ID.test(tenantId) || typeof name !== 'string' || !name.trim() || name.length > MAX_NAME_LENGTH) {
      res.status(400).json({ errorMessage: 'A bare tenant ID and the tenant name are required.' });
      return;
    }

    try {
      const { folderUrl } = await lifecycle.ensureTenant({ tenantId, name });
      logger.info(`Set up the team and folder of tenant ${name} for tenant service.`, LOG_CONTEXT);
      res.json({ tenantId, folderUrl, dashboardUrl: tenantDashboardUrl(gatewayUrl, tenantId) });
    } catch (err) {
      logger.error(`Failed to set up the team and folder of tenant ${name}: ${err.message}`, LOG_CONTEXT);
      res.status(502).json({ errorMessage: 'Tenant Grafana could not be updated.' });
    }
  });
  return router;
}
