// clean-code-ignore: RULE-19 — barrel and middleware wiring; the routers and jobs it assembles are covered by their own specs.
import {
  AdspId,
  AuditService,
  ConfigurationService,
  EventService,
  ServiceDirectory,
  TenantService,
  TokenProvider,
  adspId,
} from '@abgov/adsp-service-sdk';
import { Application } from 'express';
import { Logger } from 'winston';
import { FileService } from '../file';
import { NotificationService } from '../notification';
import { AccessGroupService } from '../access';
import { DataRegisterClient } from './dataRegisterClient';
import { scheduleFormJobs } from './jobs';
import { FormSubmissionRepository, Repositories } from './repository';
import { createFormRouter, createFormDefinitionRouter, createRegisterRouter } from './router';
import { QueueTaskService } from '../task';
import { CommentService } from './comment';
import { PdfService } from './pdf';
import { SharePointRetryService } from './sharepoint';
import { CalendarService } from './calendar';
import { FormMetrics } from './metrics';

export * from './roles';
export * from './audit';
export * from './comment';
export * from './configuration';
export * from './metrics';
export * from './model';
export * from './types';
export * from './repository';
export * from './events';
export * from './notifications';
export * from './pdf';
export * from './sharepoint';
export * from './sharepointRetry';
export * from './calendar';
export * from './jobs/messageNotification';
export * from './jobs/submissionPdf';

interface FormMiddlewareProps extends Repositories {
  serviceId: AdspId;
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  configurationService: ConfigurationService;
  eventService: EventService;
  auditService: AuditService;
  tenantService: TenantService;
  notificationService: NotificationService;
  accessGroupService: AccessGroupService;
  fileService: FileService;
  commentService: CommentService;
  queueTaskService: QueueTaskService;
  formSubmissionRepository: FormSubmissionRepository;
  pdfService: PdfService;
  sharepointService?: SharePointRetryService;
  calendarService: CalendarService;
  metrics: FormMetrics;
}

export const applyFormMiddleware = (
  app: Application,
  {
    serviceId,
    logger,
    formRepository: repository,
    directory,
    tokenProvider,
    configurationService,
    eventService,
    auditService,
    tenantService,
    notificationService,
    accessGroupService,
    fileService,
    commentService,
    queueTaskService,
    formSubmissionRepository: submissionRepository,
    formRegistrationRepository,
    submissionCountRepository,
    pdfService,
    sharepointService,
    calendarService,
    metrics,
  }: FormMiddlewareProps,
): Application => {
  const apiId = adspId`${serviceId}:v1`;
  scheduleFormJobs({
    apiId,
    logger,
    repository,
    eventService,
    auditService,
    fileService,
    notificationService,
    sharepointService,
    metrics,
  });

  const definitionRouter = createFormDefinitionRouter({
    directory,
    tokenProvider,
    configurationService,
    tenantService,
    calendarService,
    logger,
    registrationRepository: formRegistrationRepository,
    submissionCountRepository,
    eventService,
    auditService,
    notificationService,
    accessGroupService,
  });
  app.use('/form/v1', definitionRouter);

  const router = createFormRouter({
    apiId,
    logger,
    repository,
    directory,
    tokenProvider,
    eventService,
    auditService,
    queueTaskService,
    notificationService,
    fileService,
    commentService,
    submissionRepository,
    pdfService,
    sharepointService,
    metrics,
  });
  app.use('/form/v1', router);

  const registerRouter = createRegisterRouter({
    client: new DataRegisterClient(directory, tokenProvider),
    logger,
    auditService,
  });
  app.use('/form/v1', registerRouter);

  return app;
};
