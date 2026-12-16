import * as express from 'express';
import type { RequestHandler } from 'express';
import * as compression from 'compression';
import { rateLimit, type Options as RateLimitOptions } from 'express-rate-limit';
import * as helmet from 'helmet';
import { requirePlatformAdmin, requirePlatformRole, requireSignIn } from './access';
import { requirePlatformAdminAudited, requirePlatformRoleAudited, type RecordTenantAccess } from './audit';
import { createSessionRouter } from './session/router';
import { createTenantsRouter } from './tenants/router';
import { createMetricsRouter } from './metrics/router';
import { createAuditRouter } from './audit/router';
import { createFeedbackRouter } from './feedback/router';
import { createDiscoveryRouter } from './discovery/router';
import { createAnnouncementsRouter } from './announcements/router';
import { createFormsRouter } from './forms/router';
import { createEventsRouter } from './events/router';
import { createServicesRouter } from './services/router';
import { createAdminRouter } from './admin/router';
import { createReportsRouter } from './reports/router';
import { createLinksRouter } from './links/router';
import { createCatalogueRouter } from './catalogue/router';
import { logger } from './logger';

const limitPer5Minutes = (limit: number, options: Partial<RateLimitOptions> = {}) =>
  rateLimit({ windowMs: 5 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, ...options });

// Signed-in users are limited one by one rather than by address, which people behind one proxy share.
const byUser = (req: express.Request) => req.user?.id ?? req.ip ?? '';

// Token Handler signs users in and forwards their core realm token, which `authenticate` turns into `req.user`.
export function createApp(authenticate: RequestHandler, recordAccess: RecordTenantAccess): express.Express {
  const app = express();
  const apiRateLimit = limitPer5Minutes(600, { keyGenerator: byUser });
  // A forced adoption scan calls every service for every tenant; unforced requests are served from the cache.
  const adoptionScanRateLimit = limitPer5Minutes(10, {
    keyGenerator: byUser,
    skip: (req) => req.query.force !== 'true',
  });

  app.set('trust proxy', 1);
  app.use(compression());
  app.use(helmet());
  // The API only returns JSON and redirects, so nothing may load from or frame its responses.
  app.use(helmet.contentSecurityPolicy({ directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', authenticate);
  app.use('/api', apiRateLimit);
  app.use('/api/session', createSessionRouter());

  // Every route mounted below this line needs a signed-in user.
  app.use('/api', requireSignIn);
  app.use('/api/tenants', createTenantsRouter());
  app.use('/api/discovery', createDiscoveryRouter());
  app.use('/api/announcements', createAnnouncementsRouter());
  app.use('/api/links', createLinksRouter());
  app.use('/api/catalogue', createCatalogueRouter());

  // Cross-tenant data stays with platform users until the owning services can scope it per user.
  app.use('/api/metrics', requirePlatformRole, createMetricsRouter());
  app.use('/api/audit', requirePlatformAdminAudited(recordAccess, 'audit-log'), createAuditRouter(recordAccess));
  app.use(
    '/api/feedback',
    requirePlatformRoleAudited(recordAccess, 'feedback', 'tenantRealm'),
    createFeedbackRouter(recordAccess),
  );
  app.use('/api/forms', requirePlatformRole, createFormsRouter());
  app.use(
    '/api/events',
    requirePlatformRoleAudited(recordAccess, 'event-logs', 'tenant'),
    createEventsRouter(recordAccess),
  );
  app.use('/api/services/adoption', adoptionScanRateLimit);
  app.use('/api/services', requirePlatformRole, createServicesRouter());
  app.use('/api/admin', requirePlatformAdmin, createAdminRouter());
  app.use('/api/reports', requirePlatformRole, createReportsRouter());

  app.get('/health', (_req, res) => {
    res.json({ status: 'healthy', service: 'unified-workspace-service', timestamp: new Date().toISOString() });
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error(`Unhandled error in request: ${err}`);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
