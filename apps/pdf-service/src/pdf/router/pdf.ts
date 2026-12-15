import {
  AdspId,
  adspId,
  AuditService,
  EventService,
  hasServiceRole,
  isAllowedTenant,
  ServiceDirectory,
  toAuditActor,
  UnauthorizedUserError,
  TokenProvider,
} from '@abgov/adsp-service-sdk';
import * as HttpStatusCodes from 'http-status-codes';
import axios from 'axios';
import {
  createValidationHandler,
  InvalidOperationError,
  NotFoundError,
  WorkQueueService,
} from '@core-services/core-common';
import { FileResult, FileService, JobRepository, mapJob } from '@core-services/job-common';
import { Request, RequestHandler, Response, Router } from 'express';
import { body, param } from 'express-validator';
import { Logger } from 'winston';
import {
  changedTemplateFields,
  PdfJobCreatedAuditAction,
  PdfTemplateCreatedAuditAction,
  PdfTemplateDeletedAuditAction,
  PdfTemplateUpdatedAuditAction,
  toPdfJobAuditDetails,
  toPdfTemplateAuditDetails,
} from '../audit';
import { pdfGenerationQueued } from '../events';
import { GENERATED_PDF } from '../fileTypes';
import { PdfServiceWorkItem } from '../job';
import { PdfMetrics } from '../metrics';
import { PdfTemplateEntity } from '../model';
import { ServiceRoles } from '../roles';
import { ConfigurationDeleteOperation, ConfigurationUpdateOperation, PdfTemplateConfiguration } from '../types';

export interface RouterProps {
  serviceId: AdspId;
  logger: Logger;
  repository: JobRepository<FileResult>;
  queueService: WorkQueueService<PdfServiceWorkItem>;
  eventService: EventService;
  auditService: AuditService;
  fileService: FileService;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  metrics?: PdfMetrics;
}

function mapPdfTemplate({
  id,
  name,
  description,
  template,
  header,
  footer,
  additionalStyles,
  variables,
}: PdfTemplateEntity) {
  return {
    id,
    name,
    description,
    template,
    header,
    footer,
    additionalStyles,
    variables,
  };
}

export const getTemplates: RequestHandler = async (req, res, next) => {
  try {
    const [configuration] = await req.getConfiguration<Record<string, PdfTemplateEntity>>();
    res.send(Object.values(configuration).map(mapPdfTemplate));
  } catch (err) {
    next(err);
  }
};

const TEMPLATE = 'template';
const PLATFORM_TEMPLATE = 'platformTemplate';
export function getTemplate(templateIn: 'params' | 'body'): RequestHandler {
  return async (req, res, next) => {
    try {
      const { templateId } = req[templateIn];
      const [configuration, coreConfiguration] = await req.getConfiguration<Record<string, PdfTemplateEntity>>();

      const template = configuration[templateId];

      if (!template) {
        throw new NotFoundError('PDF Template', templateId);
      }

      req[TEMPLATE] = template;
      req[PLATFORM_TEMPLATE] = Object.prototype.hasOwnProperty.call(coreConfiguration ?? {}, templateId);

      next();
    } catch (err) {
      next(err);
    }
  };
}

const toTemplateId = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, '-');

// Core users act on the tenant in the tenantId query parameter; template writes need one.
function requireTenantId(tenantId: AdspId | undefined, operation: string): AdspId {
  if (!tenantId) {
    throw new InvalidOperationError(`Tenant context is required to ${operation}; core users must set tenantId.`);
  }
  return tenantId;
}

// clean-code-ignore: 2.3 2.10
const createPdfTemplatePatch = (
  id: string,
  name: string,
  description = '',
  template = '',
  header?: string,
  footer?: string,
  additionalStyles?: string,
  variables?: string,
): ConfigurationUpdateOperation<PdfTemplateConfiguration> => ({
  operation: 'UPDATE',
  update: {
    [id]: {
      id,
      name,
      description,
      template,
      ...(header !== undefined && { header }),
      ...(footer !== undefined && { footer }),
      ...(additionalStyles !== undefined && { additionalStyles }),
      ...(variables !== undefined && { variables }),
    },
  },
});

const sendPlatformTemplateConflict = (res: Response, templateId: string, action: string) =>
  res.status(HttpStatusCodes.CONFLICT).send({
    error: `PDF template '${templateId}' is a platform template and cannot be ${action} by a tenant.`,
  });

const isTemplateIdAlreadyInUse = (configuration: Record<string, PdfTemplateEntity>, name: string): boolean =>
  Boolean(configuration[name]);

async function savePdfTemplate(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  tenantId: string,
  patch: ReturnType<typeof createPdfTemplatePatch>,
): Promise<void> {
  const configurationServiceId = adspId`urn:ads:platform:configuration-service:v2`;
  const configurationApiUrl = await directory.getServiceUrl(configurationServiceId);
  const token = await tokenProvider.getAccessToken();

  await axios.patch(new URL('v2/configuration/platform/pdf-service', configurationApiUrl).href, patch, {
    headers: { Authorization: `Bearer ${token}` },
    params: { tenantId },
  });
}

export function createPdfTemplate(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceRoles.Admin)) {
        // clean-code-ignore: 2.4
        throw new UnauthorizedUserError('create pdf template', user);
      }
      const tenant = requireTenantId(tenantId, 'create pdf template');
      const { name, description = '', template = '', header, footer, additionalStyles, variables } = req.body;
      const id = toTemplateId(name);
      const [configuration] = await req.getConfiguration<Record<string, PdfTemplateEntity>>();

      if (isTemplateIdAlreadyInUse(configuration, id)) {
        const message = `PDF template '${name}' already exists.`;
        return res.status(HttpStatusCodes.CONFLICT).send({ errorMessage: message, error: message });
      }

      const patch = createPdfTemplatePatch(
        id,
        name,
        description,
        template,
        header,
        footer,
        additionalStyles,
        variables,
      );

      await savePdfTemplate(directory, tokenProvider, tenant.toString(), patch);

      void auditService.record(
        PdfTemplateCreatedAuditAction,
        toPdfTemplateAuditDetails(toAuditActor(user), tenant, patch.update[id]),
      );

      res.status(HttpStatusCodes.CREATED).json(patch.update[id]);
    } catch (err) {
      next(err);
    }
  };
}

async function deletePdfTemplateFromConfig(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  tenantId: string,
  templateId: string,
): Promise<void> {
  const configurationServiceId = adspId`urn:ads:platform:configuration-service:v2`;
  const configurationApiUrl = await directory.getServiceUrl(configurationServiceId);
  const token = await tokenProvider.getAccessToken();

  const patch: ConfigurationDeleteOperation = { operation: 'DELETE', property: templateId };
  await axios.patch(new URL('v2/configuration/platform/pdf-service', configurationApiUrl).href, patch, {
    headers: { Authorization: `Bearer ${token}` },
    params: { tenantId },
  });
}

// clean-code-ignore: 2.3 2.10
export function updatePdfTemplate(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceRoles.Admin)) {
        // clean-code-ignore: 2.4
        throw new UnauthorizedUserError('update pdf template', user);
      }
      const tenant = requireTenantId(tenantId, 'update pdf template');

      const template: PdfTemplateEntity = req[TEMPLATE];
      if (req[PLATFORM_TEMPLATE]) {
        return sendPlatformTemplateConflict(res, req.params.templateId, 'updated');
      }

      const { name, description, template: templateBody, header, footer, additionalStyles, variables } = req.body;

      const updated: PdfTemplateConfiguration = {
        id: template.id,
        name: name !== undefined ? name : template.name,
        description: description !== undefined ? description : template.description,
        template: templateBody !== undefined ? templateBody : template.template,
        header: header !== undefined ? header : template.header,
        footer: footer !== undefined ? footer : template.footer,
        additionalStyles: additionalStyles !== undefined ? additionalStyles : template.additionalStyles,
        variables: variables !== undefined ? variables : template.variables,
      };

      const patch: ConfigurationUpdateOperation<PdfTemplateConfiguration> = {
        operation: 'UPDATE',
        update: { [template.id]: updated },
      };

      await savePdfTemplate(directory, tokenProvider, tenant.toString(), patch);

      void auditService.record(
        PdfTemplateUpdatedAuditAction,
        toPdfTemplateAuditDetails(toAuditActor(user), tenant, updated, {
          changedFields: changedTemplateFields(template, updated),
        }),
      );

      res.status(HttpStatusCodes.OK).json(updated);
    } catch (err) {
      next(err);
    }
  };
}

// clean-code-ignore: 2.18
export function deletePdfTemplate(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceRoles.Admin)) {
        // clean-code-ignore: 2.4
        throw new UnauthorizedUserError('delete pdf template', user);
      }
      const tenant = requireTenantId(tenantId, 'delete pdf template');

      const { templateId } = req.params;
      const template: PdfTemplateEntity | undefined = req[TEMPLATE];
      if (req[PLATFORM_TEMPLATE]) {
        return sendPlatformTemplateConflict(res, templateId, 'deleted');
      }

      await deletePdfTemplateFromConfig(directory, tokenProvider, tenant.toString(), templateId);

      void auditService.record(
        PdfTemplateDeletedAuditAction,
        toPdfTemplateAuditDetails(toAuditActor(user), tenant, { id: templateId, name: template?.name }),
      );

      res.status(HttpStatusCodes.NO_CONTENT).send();
    } catch (err) {
      next(err);
    }
  };
}

export function generatePdf(
  serviceId: AdspId,
  repository: JobRepository<FileResult>,
  eventService: EventService,
  fileService: FileService,
  queueService: WorkQueueService<PdfServiceWorkItem>,
  logger: Logger,
  auditService: AuditService,
  metrics?: PdfMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const allowCore = true;
      const tenantId = req.tenant?.id || (req.query.tenantId && adspId`${req.query.tenantId}`);
      const { templateId, fileType, filename, recordId, data, context } = req.body;
      const template: PdfTemplateEntity = req[TEMPLATE];
      logger.info(`Start to process the template: ${templateId}`);

      if (
        !isAllowedTenant(user, template.tenantId || tenantId, allowCore) ||
        !hasServiceRole(user, ServiceRoles.PdfGenerator)
      ) {
        throw new UnauthorizedUserError('generate pdf', user);
      }

      if (!tenantId) {
        throw new InvalidOperationError('Tenant context is required to generate a PDF; specify tenantId.');
      }

      if (fileType) {
        const typeExists = await fileService.typeExists(tenantId, fileType);
        if (!typeExists) {
          throw new InvalidOperationError(`Specified target file type '${fileType}' cannot be found.`);
        }
      }

      const job = await repository.create(user, tenantId);
      logger.info(`Successfully created the job ${job.id}.`);

      const targetFileType = fileType || GENERATED_PDF;
      const targetRecordId = recordId || job.id;
      await queueService.enqueue({
        timestamp: new Date(),
        work: 'generate',
        jobId: job.id,
        tenantId: `${tenantId}`,
        fileType: targetFileType,
        templateId,
        filename,
        recordId: targetRecordId,
        context: context || {},
        data: data || {},
        requestedBy: {
          id: user.id,
          name: user.name,
        },
      });
      logger.info(`Successfully sent the job ${job.id} to work queue.`);
      metrics?.recordRequested(`${tenantId}`, templateId);

      eventService.send(pdfGenerationQueued(tenantId, job.id, templateId, context, { id: user.id, name: user.name }));
      logger.info(`Successfully sent the job ${job.id} generation message to the event queue.`);

      void auditService.record(
        PdfJobCreatedAuditAction,
        toPdfJobAuditDetails(toAuditActor(user), {
          tenantId,
          jobId: job.id,
          templateId,
          filename,
          fileType: targetFileType,
          recordId: targetRecordId,
        }),
      );

      res.send(mapJob(serviceId, job));
    } catch (err) {
      next(err);
    }
  };
}

export function getGeneratedFile(serviceId: AdspId, repository: JobRepository<FileResult>): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id || (req.query.tenantId && adspId`${req.query.tenantId}`);
      const { jobId } = req.params;

      if (!tenantId) {
        throw new InvalidOperationError('Tenant context is required to get a PDF job; specify tenantId.');
      }

      const job = await repository.get(jobId);
      if (!job || `${job.tenantId}` !== `${tenantId}`) {
        throw new NotFoundError('Generated PDF', jobId);
      }

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceRoles.PdfGenerator)) {
        throw new UnauthorizedUserError('get generated pdf', user);
      }

      res.send(mapJob(serviceId, job));
    } catch (err) {
      next(err);
    }
  };
}

export function createPdfRouter({
  serviceId,
  repository,
  eventService,
  auditService,
  fileService,
  queueService,
  logger,
  directory,
  tokenProvider,
  metrics,
}: RouterProps): Router {
  const router = Router();

  router.get('/templates', getTemplates);
  router.post(
    '/templates',
    createValidationHandler(
      body('name')
        .exists()
        .withMessage('name is required')
        .bail()
        .isString()
        .withMessage('name must be a string')
        .bail()
        .trim()
        .isLength({ min: 1, max: 50 })
        .withMessage('name must be between 1 and 50 characters')
        .matches(/^[a-zA-Z0-9 -]+$/)
        .withMessage('name can contain only letters, numbers, spaces, and hyphens'),
      body('description').optional().isString(),
      body('template').optional().isString(),
      body('header').optional().isString(),
      body('footer').optional().isString(),
      body('additionalStyles').optional().isString(),
      body('variables').optional().isString(),
    ),
    createPdfTemplate(directory, tokenProvider, auditService),
  );
  router.get(
    '/templates/:templateId',
    createValidationHandler(param('templateId').isString().isLength({ min: 1, max: 50 })),
    getTemplate('params'),
    (req: Request, res: Response) => res.send(mapPdfTemplate(req[TEMPLATE])),
  );
  router.patch(
    '/templates/:templateId',
    createValidationHandler(
      param('templateId').isString().isLength({ min: 1, max: 50 }),
      body('name').optional().isString().isLength({ min: 1, max: 50 }),
      body('description').optional().isString(),
      body('template').optional().isString(),
      body('header').optional().isString(),
      body('footer').optional().isString(),
      body('additionalStyles').optional().isString(),
      body('variables').optional().isString(),
    ),
    getTemplate('params'),
    updatePdfTemplate(directory, tokenProvider, auditService),
  );
  router.delete(
    '/templates/:templateId',
    createValidationHandler(param('templateId').isString().isLength({ min: 1, max: 50 })),
    getTemplate('params'),
    deletePdfTemplate(directory, tokenProvider, auditService),
  );
  router.post(
    '/jobs',
    createValidationHandler(
      body('operation').isIn(['generate']),
      body('templateId').isString().isLength({ min: 1, max: 50 }),
      body('data').optional().isObject(),
      body('filename').isString().isLength({ min: 1, max: 60 }),
      body('fileType').optional().isString().isLength({ min: 1, max: 50 }),
      body('recordId').optional().isString(),
      body('context').optional().isObject(),
    ),
    getTemplate('body'),
    generatePdf(serviceId, repository, eventService, fileService, queueService, logger, auditService, metrics),
  );
  router.get('/jobs/:jobId', createValidationHandler(param('jobId').isUUID()), getGeneratedFile(serviceId, repository));

  return router;
}
