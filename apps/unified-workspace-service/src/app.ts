import * as express from 'express';
import type { RequestHandler } from 'express';
import * as cors from 'cors';
import * as compression from 'compression';
import { rateLimit, type Options as RateLimitOptions } from 'express-rate-limit';
import * as helmet from 'helmet';
import * as cookieParser from 'cookie-parser';
import * as session from 'express-session';
import { requirePlatformRole, requireSignIn } from './access';
import { createSessionRouter } from './session/router';
import { createTenantsRouter } from './tenants/router';
import { createMetricsRouter } from './metrics/router';
import { createAuditRouter } from './audit/router';
import { createSubscriptionsRouter } from './subscriptions/router';
import { createFeedbackRouter } from './feedback/router';
import { createDiscoveryRouter } from './discovery/router';
import { createAuthRouter } from './auth/router';
import { refreshAccessToken } from './auth/refresh';
import { createAnnouncementsRouter } from './announcements/router';
import { createNotificationsRouter } from './notifications/router';
import { createFormsRouter } from './forms/router';
import { createEventsRouter } from './events/router';
import { createServicesRouter } from './services/router';
import { createAdminRouter } from './admin/router';
import { createReportsRouter } from './reports/router';
import { createLinksRouter } from './links/router';
import { createCatalogueRouter } from './catalogue/router';
import { environment } from './environments/environment';
import { logger } from './logger';

const defaultSession = session({
  secret: environment.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000,
  },
});

const limitPer5Minutes = (limit: number, options: Partial<RateLimitOptions> = {}) =>
  rateLimit({ windowMs: 5 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, ...options });

// Signed-in users are limited one by one rather than by address, which people behind one proxy share.
const byUser = (req: express.Request) => req.session?.user?.sub ?? req.ip ?? '';

export function createApp(sessionMiddleware: RequestHandler = defaultSession): express.Express {
  const app = express();
  // Same limit as the token handler's sign-in routes: 100 requests per 5 minutes per client.
  const signInRateLimit = limitPer5Minutes(100);
  const apiRateLimit = limitPer5Minutes(600, { keyGenerator: byUser });
  // A forced adoption scan calls every service for every tenant; unforced requests are served from the cache.
  const adoptionScanRateLimit = limitPer5Minutes(10, {
    keyGenerator: byUser,
    skip: (req) => req.query.force !== 'true',
  });

  app.set('trust proxy', 1);
  app.use(cors({ origin: process.env.APP_BASE_URL, credentials: true }));
  app.use(compression());
  app.use(helmet());
  // The API only returns JSON and redirects, so nothing may load from or frame its responses.
  app.use(helmet.contentSecurityPolicy({ directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware);

  app.use('/api', apiRateLimit);
  app.use('/api/auth', signInRateLimit, createAuthRouter());
  // After the sign-in routes: they don't use the access token, and a refused refresh ends the session they work on.
  app.use('/api', refreshAccessToken);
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
  app.use('/api/audit', requirePlatformRole, createAuditRouter());
  app.use('/api/subscriptions', requirePlatformRole, createSubscriptionsRouter());
  app.use('/api/feedback', requirePlatformRole, createFeedbackRouter());
  app.use('/api/notifications', requirePlatformRole, createNotificationsRouter());
  app.use('/api/forms', requirePlatformRole, createFormsRouter());
  app.use('/api/events', requirePlatformRole, createEventsRouter());
  app.use('/api/services/adoption', adoptionScanRateLimit);
  app.use('/api/services', requirePlatformRole, createServicesRouter());
  app.use('/api/admin', requirePlatformRole, createAdminRouter());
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
