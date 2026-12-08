import { Application } from 'express';
import { Logger } from 'winston';
import {
  AdspId,
  AuditService,
  ConfigurationService,
  EventService,
  TenantService,
  TokenProvider,
  adspId,
} from '@abgov/adsp-service-sdk';
import { Repositories } from './repository';
import { createFileRouter } from './router';
import { createFileJobs, FileServiceWorkItem } from './job';
import { FileStorageProvider } from './storage';
import { ScanService } from './scan';
import { WorkQueueService } from '@core-services/core-common';
import { FileMetrics } from './metrics';

export * from './audit';
export * from './metrics';
export * from './types';
export * from './repository';
export * from './model';
export * from './events';
export * from './configuration';
export * from './scan';
export * from './storage';
export * from './job';

interface FileMiddlewareProps extends Repositories {
  serviceId: AdspId;
  logger: Logger;
  eventService: EventService;
  auditService: AuditService;
  storageProvider: FileStorageProvider;
  queueService: WorkQueueService<FileServiceWorkItem>;
  tenantService: TenantService;
  configurationService: ConfigurationService;
  tokenProvider: TokenProvider;
  scanService: ScanService;
  metrics?: FileMetrics;
}

export const applyFileMiddleware = (app: Application, props: FileMiddlewareProps): Application => {
  const apiId = adspId`${props.serviceId}:v1`;

  const fileRouter = createFileRouter({ ...props, apiId });
  app.use('/file/v1', fileRouter);

  createFileJobs({ ...props, apiId });

  return app;
};
