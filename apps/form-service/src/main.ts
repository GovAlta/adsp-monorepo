import * as express from 'express';
import { readFile } from 'fs';
import { promisify } from 'util';
import * as passport from 'passport';
import { Strategy as AnonymousStrategy } from 'passport-anonymous';
import * as compression from 'compression';
import * as cors from 'cors';
import * as helmet from 'helmet';
import {
  AdspId,
  ServiceMetricsValueDefinition,
  adspId,
  createDiagnosticsLoggerProvider,
  initializePlatform,
  instrumentAxios,
} from '@abgov/adsp-service-sdk';
import { logs } from '@opentelemetry/api-logs';
import type { User } from '@abgov/adsp-service-sdk';
// clean-code-ignore: RULE-19 — service bootstrap; the routers, jobs and types it wires are covered by their own specs.
import {
  createLogger,
  createErrorHandler,
  AjvValidationService,
  createAmqpEventService,
  createShutdownHandler,
} from '@core-services/core-common';
import { environment } from './environments/environment';
import {
  applyFormMiddleware,
  configurationSchema,
  FormCreatedDefinition,
  FormDefinition,
  FormDefinitionEntity,
  FormDeletedDefinition,
  FormServiceRoles,
  FormStatusArchivedDefinition,
  FormStatusLockedDefinition,
  FormStatusNotificationType,
  FormStatusSubmittedDefinition,
  FormStatusUnlockedDefinition,
  FormStatusSetToDraftDefinition,
  SubmissionDispositionedDefinition,
  FormSupportingDocFileType,
  SUBMITTED_FORM,
  SubmittedFormPdfTemplate,
  SubmittedFormPdfUpdatesStream,
  INTAKE_CALENDAR_NAME,
  SUPPORT_COMMENT_TOPIC_TYPE_ID,
  FormExportFileType,
  FormQuestionUpdatesStream,
  SubmissionDeletedDefinition,
  FormMessageToApplicantDefinition,
  FormMessageToReviewerDefinition,
  FormMessageForwardedDefinition,
  FormMessageNotificationType,
  FormMessageReviewerNotificationType,
  FormAccessRequestNotificationType,
  FormAccessRequestReviewerNotificationType,
  createMessageNotificationJob,
  FormAuditActions,
  RegistrationSubmittedDefinition,
  RegistrationReviewedDefinition,
  SharePointPushFailedDefinition,
  SharePointPushRetriedDefinition,
  createSharePointRetryService,
  createSubmissionPdfJob,
  parseRetryDelays,
  createFormMetrics,
  createOutstandingDraftsGauge,
} from './form';
import { closeRepositories, createRepositories } from './mongo';
import { createNotificationService } from './notification';
import { createAccessGroupService } from './access';
import { createFileService } from './file';
import { createQueueTaskService } from './task';
import { createCommentService } from './comment';
import { isFormDefinition } from './utils';
import { createPdfService } from './pdf';
import { createSharePointService } from './sharepoint';
import { createCalendarService } from './calendar';

const logger = createLogger('form-service', environment.LOG_LEVEL);

const initializeApp = async () => {
  const app = express();

  app.use(compression());
  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));
  app.use(cors());

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  instrumentAxios(logger);

  const validationService = new AjvValidationService(logger);

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const accessServiceUrl = new URL(environment.KEYCLOAK_ROOT_URL);
  const {
    tenantStrategy,
    tenantHandler,
    eventService,
    auditService,
    directory,
    tenantService,
    tokenProvider,
    configurationService,
    configurationHandler,
    coreStrategy,
    metricsHandler,
    healthCheck,
    traceHandler,
    meterProvider,
    shutdownTelemetry,
  } = await initializePlatform(
    {
      serviceId,
      displayName: 'Form service',
      description: 'Service that provides a model for intake forms completed by applicants and processed by assessors.',
      tracing: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      metrics: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      roles: [
        {
          role: FormServiceRoles.Admin,
          description: 'Administrator role for form service.',
        },
        {
          role: FormServiceRoles.IntakeApp,
          description: 'Intake application role for form service.',
        },
        {
          role: FormServiceRoles.FormService,
          description: 'Form service role used to permit deletion of orphaned form support document files.',
        },
        {
          role: FormServiceRoles.Applicant,
          description: 'Applicant role for form service that allows a user to apply from the form app.',
        },
        {
          role: FormServiceRoles.Support,
          description: 'Support role for viewing and responding to form question topics.',
        },
        {
          role: FormServiceRoles.FileReader,
          description: 'File reader role that allows assessors and clerks to review uploaded supporting documents.',
        },
        {
          role: FormServiceRoles.FileUploader,
          description: 'File uploader role that allows applicants to upload supporting documents for the form.',
        },
        {
          role: FormServiceRoles.Tester,
          description: 'Tester role for form service that allows access to forms without open intakes.',
        },
        {
          role: FormServiceRoles.RegistrationRequester,
          description:
            'Registration requester role that allows submitting a registration for access to a restricted form.',
        },
        {
          role: FormServiceRoles.RegistrationReader,
          description: 'Registration reader role that allows reading registrations for access to restricted forms.',
        },
        {
          role: FormServiceRoles.RegistrationWriter,
          description: 'Registration writer role that allows approving or denying registrations for restricted forms.',
        },
      ],
      fileTypes: [FormSupportingDocFileType, FormExportFileType],
      events: [
        FormCreatedDefinition,
        FormDeletedDefinition,
        FormStatusLockedDefinition,
        FormStatusUnlockedDefinition,
        FormStatusSubmittedDefinition,
        FormStatusArchivedDefinition,
        FormStatusSetToDraftDefinition,
        SubmissionDispositionedDefinition,
        SubmissionDeletedDefinition,
        FormMessageToApplicantDefinition,
        FormMessageToReviewerDefinition,
        FormMessageForwardedDefinition,
        RegistrationSubmittedDefinition,
        RegistrationReviewedDefinition,
        SharePointPushFailedDefinition,
        SharePointPushRetriedDefinition,
      ],
      eventStreams: [SubmittedFormPdfUpdatesStream, FormQuestionUpdatesStream],
      auditActions: FormAuditActions,
      // Draft data is saved as applicants type, so audit events are sent in batches; flushed on shutdown.
      audit: { batchSize: 100, enabled: environment.FORM_AUDIT_ENABLED },
      notifications: [
        FormStatusNotificationType,
        FormMessageNotificationType,
        FormMessageReviewerNotificationType,
        FormAccessRequestNotificationType,
        FormAccessRequestReviewerNotificationType,
      ],
      values: [ServiceMetricsValueDefinition],
      serviceConfigurations: [
        // Register comment service form support comment topic.
        {
          serviceId: adspId`urn:ads:platform:comment-service`,
          configuration: {
            [SUPPORT_COMMENT_TOPIC_TYPE_ID]: {
              id: SUPPORT_COMMENT_TOPIC_TYPE_ID,
              name: 'Form questions',
              adminRoles: [`${serviceId}:${FormServiceRoles.Admin}`],
              readerRoles: [],
              commenterRoles: [`${serviceId}:${FormServiceRoles.Support}`],
              securityClassification: 'protected b',
            },
          },
        },
        // Register PDF service submitted form PDF template.
        {
          serviceId: adspId`urn:ads:platform:pdf-service`,
          configuration: {
            [SUBMITTED_FORM]: SubmittedFormPdfTemplate,
          },
        },
        // Register calendar service scheduled form intake calendar.
        {
          serviceId: adspId`urn:ads:platform:calendar-service`,
          configuration: {
            [INTAKE_CALENDAR_NAME]: {
              name: INTAKE_CALENDAR_NAME,
              displayName: 'Form intake',
              description: 'Calendar of scheduled form intakes.',
              readRoles: [`urn:ads:platform:tenant-service:platform-service`],
              updateRoles: [`${serviceId}:${FormServiceRoles.Admin}`],
            },
          },
        },
        // Register export service form and submission export source.
        {
          serviceId: adspId`urn:ads:platform:export-service`,
          configuration: {
            sources: {
              [`${serviceId}`]: {
                exporterRoles: [`${serviceId}:${FormServiceRoles.Admin}`],
              },
            },
          },
        },
        // Register directory service resource types for forms and submissions.
        {
          serviceId: adspId`urn:ads:platform:directory-service`,
          configuration: {
            [`${serviceId}:v1`]: {
              resourceTypes: [
                {
                  type: 'form',
                  matcher: '^\\/forms\\/[\\w]{8}(-[\\w]{4}){3}-[\\w]{12}$',
                  deleteEvent: {
                    namespace: serviceId.service,
                    name: FormDeletedDefinition.name,
                    resourceIdPath: 'urn',
                  },
                },
                {
                  type: 'submission',
                  matcher: '^\\/submissions\\/[\\w]{8}(-[\\w]{4}){3}-[\\w]{12}$',
                  deleteEvent: {
                    namespace: serviceId.service,
                    name: SubmissionDeletedDefinition.name,
                    resourceIdPath: 'urn',
                  },
                },
              ],
            },
          },
        },
      ],
      configuration: {
        description: 'Definitions of forms with configuration of roles allowed to submit and assess.',
        schema: configurationSchema,
        useNamespace: true,
      },
      configurationConverter: (config: Record<string, FormDefinition> | FormDefinition, tenantId, revision) => {
        if (isFormDefinition(config)) {
          return new FormDefinitionEntity(validationService, calendarService, tenantId, config, revision);
        } else {
          // For backwards compatibility, handle conversion of form definitions configured in a single document.
          return Object.entries(config).reduce(
            (defs, [id, def]) => ({
              ...defs,
              [id]: new FormDefinitionEntity(validationService, calendarService, tenantId, def),
            }),
            {} as Record<string, FormDefinitionEntity>,
          );
        }
      },
      enableConfigurationInvalidation: true,
      useLongConfigurationCacheTTL: true,
      // Register data management (router/register.ts) accepts the configuration-service configuration-admin role,
      // which tenant admins hold via the tenant-admin composite. Their tokens have no form-service audience unless
      // they separately hold a form-service role, so audience is not checked here, same as configuration-service.
      ignoreServiceAud: true,
      clientSecret: environment.CLIENT_SECRET,
      accessServiceUrl,
      directoryUrl: new URL(environment.DIRECTORY_URL),
    },
    { logger },
  );

  passport.use('core', coreStrategy);
  passport.use('tenant', tenantStrategy);
  passport.use('anonymous', new AnonymousStrategy());

  passport.serializeUser(function (user, done) {
    done(null, user);
  });

  passport.deserializeUser(function (user, done) {
    done(null, user as User);
  });

  app.use(passport.initialize());
  app.use(traceHandler);

  app.use(
    '/form',
    metricsHandler,
    passport.authenticate(['core', 'tenant', 'anonymous'], { session: false }),
    tenantHandler,
    configurationHandler,
  );

  const notificationService = createNotificationService(adspId`${serviceId}:v1`, logger, directory, tokenProvider);
  const accessGroupService = createAccessGroupService(accessServiceUrl, tenantService, logger);
  const fileService = createFileService(logger, directory, tokenProvider);
  const commentService = await createCommentService(logger, directory, tokenProvider, SUPPORT_COMMENT_TOPIC_TYPE_ID);
  const queueTaskService = createQueueTaskService(serviceId, logger, directory, tokenProvider);
  // CS-5541 POC: diagnostic entries for tenants go through the standard OTel logs API, one exporter per tenant.
  const diagnosticsLogs = createDiagnosticsLoggerProvider({ serviceName: serviceId.service });
  if (diagnosticsLogs) {
    logs.setGlobalLoggerProvider(diagnosticsLogs);
  }
  const pdfService = createPdfService(logger, directory, tokenProvider);
  const sharepointClient = createSharePointService(logger, directory, tokenProvider);
  const calendarService = await createCalendarService(logger, directory, tokenProvider, INTAKE_CALENDAR_NAME);

  const repositories = await createRepositories({
    ...environment,
    logger,
    configurationService,
    notificationService,
  });

  const meter = meterProvider?.getMeter('form-service');
  const metrics = createFormMetrics(meter);
  const outstandingDraftsGauge = createOutstandingDraftsGauge(meter, repositories.outstandingDraftRepository, logger);

  const sharepointService = createSharePointRetryService({
    apiId: adspId`${serviceId}:v1`,
    logger,
    client: sharepointClient,
    repository: repositories.sharepointPushRepository,
    formRepository: repositories.formRepository,
    submissionRepository: repositories.formSubmissionRepository,
    eventService,
    auditService,
    retryDelaysSeconds: parseRetryDelays(environment.SHAREPOINT_RETRY_DELAYS),
  });

  // Messages are posted straight to the comment service, so form message notifications are driven
  // off the resulting domain event rather than from the request path.
  const eventSubscriber = await createAmqpEventService({
    ...environment,
    queue: 'form-message-notification',
    logger,
  });

  const messageNotificationJob = createMessageNotificationJob({
    apiId: adspId`${serviceId}:v1`,
    logger,
    directory,
    tenantService,
    repository: repositories.formRepository,
    commentService,
    notificationService,
    eventService,
  });

  eventSubscriber.getItems().subscribe(({ item, done }) => {
    messageNotificationJob(item).finally(() => done());
  });

  // The submission PDF is generated after submit, so it is pushed to SharePoint when PDF Service reports it.
  const pdfEventSubscriber = await createAmqpEventService({
    ...environment,
    queue: 'form-sharepoint-submission-pdf',
    bindingKey: 'pdf-service.#',
    logger,
  });

  const submissionPdfJob = createSubmissionPdfJob({
    apiId: adspId`${serviceId}:v1`,
    logger,
    repository: repositories.formRepository,
    submissionRepository: repositories.formSubmissionRepository,
    sharepointService,
    eventService,
    auditService,
  });

  pdfEventSubscriber.getItems().subscribe(({ item, done }) => {
    submissionPdfJob(item).finally(() => done());
  });

  applyFormMiddleware(app, {
    ...repositories,
    serviceId,
    logger,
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
    pdfService,
    sharepointService,
    calendarService,
    metrics,
  });

  const swagger = JSON.parse(await promisify(readFile)(`${__dirname}/swagger.json`, 'utf8'));
  app.use('/swagger/docs/v1', (_req, res) => {
    res.json(swagger);
  });

  app.get('/health', async (_req, res) => {
    const platform = await healthCheck();
    const db = repositories.isConnected();
    res.json({ ...platform, db });
  });

  app.get('/', async (req, res) => {
    const rootUrl = new URL(`${req.protocol}://${req.get('host')}`);
    res.json({
      name: 'Form service',
      description: 'Service that provides a model for intake forms completed by applicants and processed by assessors.',
      _links: {
        self: { href: new URL(req.originalUrl, rootUrl).href },
        health: { href: new URL('/health', rootUrl).href },
        api: { href: new URL('/form/v1', rootUrl).href },
        docs: { href: new URL('/swagger/docs/v1', rootUrl).href },
      },
    });
  });

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  return { app, auditService, shutdownTelemetry, outstandingDraftsGauge };
};

initializeApp().then(({ app, auditService, shutdownTelemetry, outstandingDraftsGauge }) => {
  const port = environment.PORT || 3343;

  const server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}`);
  });
  server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));

  const shutdown = createShutdownHandler({
    serviceName: 'Form service',
    server,
    auditService,
    shutdownTelemetry,
    closeDatabase: async () => {
      outstandingDraftsGauge.stop();
      await closeRepositories();
    },
    logger,
  });
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
});
