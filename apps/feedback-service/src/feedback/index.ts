import { WorkQueueService } from '@core-services/core-common';
import { Application } from 'express';
import { Logger } from 'winston';
import { FeedbackWorkItem, createFeedbackJobs } from './job';
import { FeedbackMetrics } from './metrics';
import { PiiService } from './pii';
import { createFeedbackRouter } from './router';
import { ValueService } from './value';
import { AuditService, TenantService } from '@abgov/adsp-service-sdk';

import { FeedbackSiteService } from './feedbackSiteService';

export * from './audit';
export * from './configuration';
export * from './job';
export * from './metrics';
export * from './pii';
export * from './roles';
export * from './types';
export * from './value';

interface MiddlewareProps {
  logger: Logger;
  piiService: PiiService;
  tenantService: TenantService;
  valueService: ValueService;
  feedbackSiteService: FeedbackSiteService;
  auditService: AuditService;
  queueService: WorkQueueService<FeedbackWorkItem>;
  metrics: FeedbackMetrics;
}

export async function applyFeedbackMiddleware(app: Application, props: MiddlewareProps) {
  createFeedbackJobs(props);

  const feedbackRouter = await createFeedbackRouter(props);
  app.use('/feedback/v1', feedbackRouter);
}
