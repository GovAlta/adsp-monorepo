import * as express from 'express';
import * as cors from 'cors';
import * as compression from 'compression';
import * as helmet from 'helmet';
import * as cookieParser from 'cookie-parser';
import * as session from 'express-session';
import { environment } from './environments/environment';
import { createSessionRouter } from './session/router';
import { createTenantsRouter } from './tenants/router';
import { createMetricsRouter } from './metrics/router';
import { createAuditRouter } from './audit/router';
import { createSubscriptionsRouter } from './subscriptions/router';
import { createFeedbackRouter } from './feedback/router';
import { createDiscoveryRouter } from './discovery/router';
import { createAuthRouter } from './auth/router';
import { createAnnouncementsRouter } from './announcements/router';
import { createNotificationsRouter } from './notifications/router';
import { createFormsRouter } from './forms/router';
import { createEventsRouter } from './events/router';
import { createServicesRouter } from './services/router';
import { createAdminRouter } from './admin/router';
import { createReportsRouter } from './reports/router';

const app = express();

app.set('trust proxy', 1);
app.use(cors({ origin: process.env.APP_BASE_URL, credentials: true }));
app.use(compression());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 8 * 60 * 60 * 1000,
    },
  }),
);

app.use('/api/auth', createAuthRouter());
app.use('/api/session', createSessionRouter());
app.use('/api/tenants', createTenantsRouter());
app.use('/api/metrics', createMetricsRouter());
app.use('/api/audit', createAuditRouter());
app.use('/api/subscriptions', createSubscriptionsRouter());
app.use('/api/feedback', createFeedbackRouter());
app.use('/api/discovery', createDiscoveryRouter());
app.use('/api/announcements', createAnnouncementsRouter());
app.use('/api/notifications', createNotificationsRouter());
app.use('/api/forms', createFormsRouter());
app.use('/api/events', createEventsRouter());
app.use('/api/services', createServicesRouter());
app.use('/api/admin', createAdminRouter());
app.use('/api/reports', createReportsRouter());

app.get('/health', (_req, res) => {
  res.json({ status: 'healthy', service: 'unified-workspace-service', timestamp: new Date().toISOString() });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(environment.PORT, () => {
  console.log(`unified-workspace-service listening on port ${environment.PORT}`);
});

export default app;
