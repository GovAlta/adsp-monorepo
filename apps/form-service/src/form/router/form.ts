import {
  AdspId,
  AuditAction,
  AuditService,
  DomainEvent,
  EventService,
  hasServiceRole,
  isAllowedTenant,
  isAllowedUser,
  startBenchmark,
  UnauthorizedUserError,
  TokenProvider,
  ServiceDirectory,
  adspId,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import {
  assertAuthenticatedHandler,
  createValidationHandler,
  InvalidOperationError,
  NotFoundError,
} from '@core-services/core-common';
import axios from 'axios';
import { RequestHandler, Router } from 'express';
import { body, checkSchema, param, query } from 'express-validator';
import validator from 'validator';
import { Logger } from 'winston';
import { getRequiredTenantId } from './tenant';
import { FileService } from '../../file';
import { NotificationService } from '../../notification';
import { QueueTaskService } from '../../task';
import { CommentService } from '../comment';
import {
  DATA_UPDATED_AUDIT_WINDOW_MS,
  FormAccessCodeSentAuditAction,
  FormAccessedWithCodeAuditAction,
  FormArchivedAuditAction,
  FormCreatedAuditAction,
  FormDataUpdatedAuditAction,
  FormDeletedAuditAction,
  FormSetToDraftAuditAction,
  FormSubmittedAuditAction,
  FormUnlockedAuditAction,
  SubmissionDeletedAuditAction,
  createAuditThrottle,
  recordFormAudit,
  toFormOperationAuditDetails,
  toSubmissionDeletedAuditDetails,
} from '../audit';
import {
  formArchived,
  formCreated,
  formDeleted,
  formSetToDraft,
  formSubmitted,
  formUnlocked,
  submissionDeleted,
  submissionDispositioned,
  customFormSubmitted,
} from '../events';
import { mapForm, mapFormSubmission, mapFormWithFormSubmission } from '../mapper';
import { FormDefinitionEntity, FormEntity, FormSubmissionEntity } from '../model';
import { FormRepository, FormSubmissionRepository } from '../repository';
import { ExportServiceRoles, FormServiceRoles } from '../roles';
import {
  Form,
  FormCriteria,
  FormStatus,
  FormSubmissionCriteria,
  OUTSTANDING_DRAFT_STATUSES,
  ResultsSort,
} from '../types';
import {
  ARCHIVE_FORM_OPERATION,
  FormOperations,
  SEND_CODE_OPERATION,
  SUBMIT_FORM_OPERATION,
  UNLOCK_FORM_OPERATION,
  SET_TO_DRAFT_FORM_OPERATION,
} from './types';
import { PdfService } from '../pdf';
import { SharePointService } from '../sharepoint';
import { FormMetrics, noopFormMetrics } from '../metrics';
import * as HttpStatusCodes from 'http-status-codes';

const configurationApiId = adspId`urn:ads:platform:configuration-service:v2`;

// Results are sorted by create date descending unless the request specifies a sort column; the
// repository validates the column since only it knows how the results are stored.
function getResultsSort(query: Record<string, unknown>): ResultsSort {
  const { sortBy, sortDirection } = query;
  return sortBy ? { field: sortBy as string, direction: sortDirection === 'asc' ? 'asc' : 'desc' } : null;
}

export function mapFormData(entity: FormEntity): Pick<Form, 'id' | 'data' | 'files'> {
  return {
    id: entity.id,
    data: entity.data,
    files: Object.entries(entity.files || {}).reduce((f, [k, v]) => ({ ...f, [k]: v?.toString() }), {}),
  };
}

const getConfigurationResource = async <T>(
  configurationApiUrl: URL,
  token: string,
  tenantId: string,
  resourcePath: string,
  validateStatus?: (status: number) => boolean,
): Promise<T> => {
  const { data } = await axios.get(new URL(resourcePath, configurationApiUrl).href, {
    headers: { Authorization: `Bearer ${token}` },
    params: { tenantId },
    validateStatus,
  });

  return data;
};

export function mapFormForSubmission(apiId: AdspId, submissionRepository: FormSubmissionRepository): RequestHandler {
  return async (req, res, next) => {
    const form: FormEntity = req[FORM];
    try {
      const user = req.user;
      const { includeData: includeDataValue } = req.query;
      const includeData = includeDataValue === 'true';

      if (includeData) {
        await form.accessByUser(user);
      }

      if (form.status === FormStatus.Submitted && form.submitted !== null) {
        const criteria = {
          tenantIdEquals: req.tenant?.id,
          formIdEquals: form.id,
        };
        const { results } = await submissionRepository.find(100, null, {
          ...criteria,
        });

        if (results.length > 0) {
          res.send(mapFormWithFormSubmission(apiId, form, results.at(0), includeData));
        } else {
          res.send(mapForm(apiId, form, includeData));
        }
      } else {
        res.send(mapForm(apiId, form, includeData));
      }
    } catch (err) {
      next(err);
    }
  };
}

export function findForms(apiId: AdspId, repository: FormRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const tenantId = getRequiredTenantId(req);
      const { top: topValue, after, criteria: criteriaValue, includeData: includeDataValue } = req.query;
      const top = topValue ? parseInt(topValue as string) : 10;
      const includeData = includeDataValue === 'true';
      let criteria: FormCriteria = {};

      try {
        criteria = criteriaValue ? JSON.parse(criteriaValue as string) : {};
      } catch (error) {
        throw new InvalidOperationError('Bad form criteria');
      }

      // Assessors are allowed to find the forms of definitions they assess, so the definition of a
      // search scoped to one is resolved for its assessor roles.
      let definition: FormDefinitionEntity;
      if (criteria.definitionIdEquals) {
        [definition] = await req.getServiceConfiguration(criteria.definitionIdEquals, tenantId);
      }

      const isAdmin = isAllowedUser(user, tenantId, [FormServiceRoles.Admin, ExportServiceRoles.ExportJob], true);
      const isAssessor = isAllowedUser(user, tenantId, definition?.assessorRoles || []);
      if (!isAdmin && !isAssessor) {
        // If user is not a form service admin or an assessor of the definition, then limit search to
        // only forms created by the user.
        criteria.createdByIdEquals = user.id;
        if (includeData) {
          throw new UnauthorizedUserError('find forms include data', user);
        }
      } else if (!isAdmin) {
        // Assessors are only allowed to access submitted forms (FormEntity.accessByUser), so the
        // search is limited to them and every result of the search can also be opened.
        criteria.statusEquals = FormStatus.Submitted;
      }

      // Always scope to the request tenant; for core users (e.g. the export job account) the SDK
      // tenant handler resolves it from the tenantId query parameter.
      criteria.tenantIdEquals = tenantId;

      const { results, page } = await repository.find(top, after as string, criteria, getResultsSort(req.query));

      end();
      res.send({
        results: results.filter((r) => isAdmin || r.canRead(user)).map((r) => mapForm(apiId, r, includeData)),
        page,
      });
    } catch (err) {
      next(err);
    }
  };
}

export function findSubmissions(apiId: AdspId, repository: FormSubmissionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const tenantId = getRequiredTenantId(req);

      const { criteria: criteriaValue, top: topValue, after } = req.query;
      const top = topValue ? parseInt(topValue as string) : 100;
      const criteria: FormSubmissionCriteria = criteriaValue ? JSON.parse(criteriaValue as string) : {};

      let definition: FormDefinitionEntity;
      if (criteria.definitionIdEquals) {
        [definition] = await req.getServiceConfiguration(criteria.definitionIdEquals, tenantId);
      }

      if (
        !isAllowedUser(user, tenantId, [FormServiceRoles.Admin, ...(definition?.assessorRoles || [])]) &&
        !isAllowedUser(user, tenantId, ExportServiceRoles.ExportJob, true)
      ) {
        throw new UnauthorizedUserError('find submissions', user);
      }

      const { results, page } = await repository.find(
        top,
        after as string,
        {
          ...criteria,
          tenantIdEquals: tenantId,
        },
        getResultsSort(req.query),
      );

      res.send({
        results: results.map((r) => mapFormSubmission(apiId, r)),
        page,
      });

      end();
    } catch (err) {
      next(err);
    }
  };
}

export function findFormSubmissions(
  apiId: AdspId,
  repository: FormSubmissionRepository,
  formRepository: FormRepository,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const tenantId = getRequiredTenantId(req);
      const { formId } = req.params;

      const { criteria: criteriaValue, top: topValue, after } = req.query;
      const top = topValue ? parseInt(topValue as string) : 100;
      const criteria: FormSubmissionCriteria = criteriaValue ? JSON.parse(criteriaValue as string) : {};

      const formEntity: FormEntity = await formRepository.get(tenantId, formId);
      const definition = formEntity?.definition;

      if (
        !isAllowedUser(user, tenantId, [FormServiceRoles.Admin, ...(definition?.assessorRoles || [])]) &&
        !isAllowedUser(user, tenantId, ExportServiceRoles.ExportJob, true)
      ) {
        throw new UnauthorizedUserError('find form submissions', user);
      }

      const { results, page } = await repository.find(
        top,
        after as string,
        {
          ...criteria,
          tenantIdEquals: tenantId,
          formIdEquals: formId,
        },
        getResultsSort(req.query),
      );

      res.send({
        results: results.map((r) => mapFormSubmission(apiId, r)),
        page,
      });

      end();
    } catch (err) {
      next(err);
    }
  };
}

export function pushToSharePoint(
  logger: Logger,
  sharepointService: SharePointService | undefined,
  form: FormEntity,
  submission: FormSubmissionEntity | null,
  dryRun?: boolean,
): void {
  if (!sharepointService || dryRun || !form.definition?.sharepointConfigurationId) {
    return;
  }

  const context = { context: 'FormRouter', tenant: form.tenantId.toString() };
  const target = `form (ID: ${form.id}, submission ID: ${submission?.id ?? 'none'})`;
  sharepointService
    .push(form, submission)
    .then((result) => {
      if (result.success === false) {
        logger.warn(
          `Failed to push ${target} to SharePoint: ${result.errorCode} (retryable: ${result.retryable}).`,
          context,
        );
      }
    })
    .catch((err) => {
      logger.warn(`Failed to push ${target} to SharePoint: ${err?.message ?? 'unknown error'}`, context);
    });
}

export function createForm(
  apiId: AdspId,
  logger: Logger,
  repository: FormRepository,
  submissionRepository: FormSubmissionRepository,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  eventService: EventService,
  commentService: CommentService,
  notificationService: NotificationService,
  fileService: FileService,
  queueTaskService: QueueTaskService,
  pdfService: PdfService,
  auditService: AuditService,
  sharepointService?: SharePointService,
  metrics: FormMetrics = noopFormMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId, applicant: applicantInfo, data, submit, dryRun } = req.body;

      logger.debug(`Creating form of definition '${definitionId}'...`, {
        context: 'FormRouter',
        tenantId: tenantId?.toString,
        user: formatUserForLog(user),
      });

      const [definition] = await req.getServiceConfiguration<FormDefinitionEntity>(definitionId);
      if (!definition) {
        throw new NotFoundError('form definition', definitionId);
      }

      const created = await definition.createForm(user, repository, notificationService, dryRun, applicantInfo);
      let form = created;
      let formSubmission: FormSubmissionEntity = null;
      let event = formCreated(apiId, user, form, dryRun);

      let jobId = null;
      let submittedOnCreate = false;
      // The form is saved once created, so it is counted even if a later step of the request fails.
      try {
        // If data is set, then update the form.
        // File references are resolved from data in the model layer.
        if (data) {
          form = await form.update(user, fileService, data, dryRun);
        }

        // If submit is true, then immediately submit the form.
        if (submit === true) {
          const [submittedForm, submission, pdfJobId] = await form.submit(
            user,
            queueTaskService,
            submissionRepository,
            pdfService,
            dryRun,
          );
          submittedOnCreate = true;
          metrics.recordSubmission(submittedForm);
          jobId = pdfJobId;
          form = submittedForm;
          formSubmission = submission;
          // The create event is replaced with the submitted even.
          // This means that create events won't capture every new form creation.
          event = formSubmitted(apiId, user, form, submission, dryRun);
        }
      } finally {
        metrics.recordFormCreated(created, submittedOnCreate);
      }

      const formWithJobId: FormEntityWithJobId = form;
      formWithJobId.jobId = jobId;

      const result = formSubmission?.id
        ? mapFormWithFormSubmission(apiId, formWithJobId, formSubmission, dryRun)
        : mapForm(apiId, formWithJobId, false);

      res.send(result);

      eventService.send(event);

      // Each step of the create request is recorded in order: created, then data written, then submitted.
      recordFormAudit(auditService, logger, FormCreatedAuditAction, () =>
        toFormOperationAuditDetails(user, form, { status: FormStatus.Draft, hasApplicant: !!form.applicant }),
      );
      if (data) {
        recordFormAudit(auditService, logger, FormDataUpdatedAuditAction, () =>
          toFormOperationAuditDetails(user, form, {
            status: FormStatus.Draft,
            fileCount: Object.keys(form.files || {}).length,
          }),
        );
      }
      if (submit === true) {
        recordFormAudit(auditService, logger, FormSubmittedAuditAction, () =>
          toFormOperationAuditDetails(user, form, { submissionId: formSubmission?.id ?? null }),
        );
        pushToSharePoint(logger, sharepointService, form, formSubmission, dryRun);
      }
      if (submit && form.definition.customSubmissionEvent?.namespace && form.definition.customSubmissionEvent?.name) {
        const customEvent = customFormSubmitted(apiId, user, form, formSubmission, dryRun);
        await sendCustomEvent(directory, tokenProvider, logger, customEvent);
      }

      if (definition.supportTopic) {
        commentService.createSupportTopic(form, result.urn);
      }

      logger.info(`Created form (ID: ${form.id}) of definition '${definitionId}'${submit ? ' and submitted' : ''}.`, {
        context: 'FormRouter',
        tenant: tenantId?.toString,
        user: formatUserForLog(user),
      });

      end();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Helper function to send events with custom namespace directly to event-service API.
 * The SDK's EventService always uses the service's namespace, so for custom events
 * we need to call the API directly.
 */
async function sendCustomEvent(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  logger: Logger,
  event: DomainEvent & { namespace: string },
): Promise<void> {
  try {
    const eventServiceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:event-service:v1`);
    const sendUrl = new URL('v1/events', eventServiceUrl);
    const token = await tokenProvider.getAccessToken();

    await axios.post(
      sendUrl.href,
      {
        ...event,
        timestamp: event.timestamp.toISOString(),
        tenantId: event.tenantId?.toString(),
      },
      { headers: { Authorization: `Bearer ${token}` } },
    );

    logger.debug(`Sent custom event ${event.namespace}:${event.name}`, {
      context: 'FormRouter',
      tenant: event.tenantId?.toString(),
    });
  } catch (err) {
    logger.error(`Error sending custom event ${event.namespace}:${event.name}: ${err}`, {
      context: 'FormRouter',
      tenant: event.tenantId?.toString(),
    });
  }
}

const FORM = 'form';
export function getForm(repository: FormRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const end = startBenchmark(req, 'get-entity-time');
      const user = req.user;
      const { formId } = req.params;

      const form = await repository.get(getRequiredTenantId(req), formId);
      if (!form) {
        throw new NotFoundError('form', formId);
      }

      if (!form.canRead(user)) {
        throw new UnauthorizedUserError('get form', user);
      }

      req[FORM] = form;

      end();
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getFormSubmission(apiId: AdspId, submissionRepository: FormSubmissionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'get-entity-time');
      const { formId, submissionId } = req.params;
      const user = req.user;

      const formSubmission = await submissionRepository.get(getRequiredTenantId(req), submissionId, formId);
      if (!formSubmission) {
        throw new NotFoundError('Form Submission', submissionId);
      }

      if (!formSubmission.canRead(user)) {
        throw new UnauthorizedUserError('get form submission', user);
      }

      end();
      res.send(mapFormSubmission(apiId, formSubmission));
    } catch (err) {
      next(err);
    }
  };
}

export function deleteFormSubmission(
  apiId: AdspId,
  eventService: EventService,
  submissionRepository: FormSubmissionRepository,
  logger: Logger,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'get-entity-time');
      const { formId, submissionId } = req.params;
      const user = req.user;
      const tenantId = getRequiredTenantId(req);

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('delete form submission', user);
      }

      let deleted = false;
      const formSubmission = await submissionRepository.get(tenantId, submissionId, formId);
      if (formSubmission) {
        deleted = await submissionRepository.delete(formSubmission);
      }

      if (deleted) {
        eventService.send(submissionDeleted(apiId, user, formSubmission));
        recordFormAudit(auditService, logger, SubmissionDeletedAuditAction, () =>
          toSubmissionDeletedAuditDetails(user, formSubmission),
        );
      }

      end();
      res.send({ deleted });
    } catch (err) {
      next(err);
    }
  };
}

export function updateFormSubmissionDisposition(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  submissionRepository: FormSubmissionRepository,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { formId, submissionId } = req.params;
      const { dispositionStatus, dispositionReason } = req.body;

      logger.debug(
        `Updating disposition of form submission with ID: ${submissionId} (form ID: ${formId}) to '${dispositionStatus}'...`,
        {
          context: 'FormRouter',
          tenantId: tenantId?.toString,
          user: formatUserForLog(user),
        },
      );

      const formSubmission = await submissionRepository.get(tenantId, submissionId, formId);
      if (!formSubmission) {
        throw new NotFoundError('Form submission', submissionId);
      }

      const updated = await formSubmission.dispositionSubmission(user, dispositionStatus, dispositionReason);
      end();

      res.send(mapFormSubmission(apiId, updated));
      eventService.send(submissionDispositioned(apiId, user, updated));

      logger.info(
        `Updated disposition of form submission with ID: ${submissionId} (form ID: ${formId}) to '${dispositionStatus}'.`,
        {
          context: 'FormRouter',
          tenantId: tenantId?.toString,
          user: formatUserForLog(user),
        },
      );
    } catch (err) {
      next(err);
    }
  };
}

export function addFormSubmissionNote(
  apiId: AdspId,
  logger: Logger,
  submissionRepository: FormSubmissionRepository,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { formId, submissionId } = req.params;
      const { content } = req.body;

      logger.debug(`Adding note to form submission with ID: ${submissionId} (form ID: ${formId})...`, {
        context: 'FormRouter',
        tenantId: tenantId?.toString,
        user: formatUserForLog(user),
      });

      const formSubmission = await submissionRepository.get(tenantId, submissionId, formId);
      if (!formSubmission) {
        throw new NotFoundError('Form submission', submissionId);
      }

      const updated = await formSubmission.addNote(user, content);
      end();

      res.send(mapFormSubmission(apiId, updated));

      logger.info(`Added note to form submission with ID: ${submissionId} (form ID: ${formId}).`, {
        context: 'FormRouter',
        tenantId: tenantId?.toString,
        user: formatUserForLog(user),
      });
    } catch (err) {
      next(err);
    }
  };
}

export function deleteFormSubmissionNote(
  apiId: AdspId,
  logger: Logger,
  submissionRepository: FormSubmissionRepository,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { formId, submissionId, noteId } = req.params;

      logger.debug(`Deleting note ${noteId} from form submission with ID: ${submissionId} (form ID: ${formId})...`, {
        context: 'FormRouter',
        tenantId: tenantId?.toString,
        user: formatUserForLog(user),
      });

      const formSubmission = await submissionRepository.get(tenantId, submissionId, formId);
      if (!formSubmission) {
        throw new NotFoundError('Form submission', submissionId);
      }

      const updated = await formSubmission.deleteNote(user, noteId);
      end();

      res.send(mapFormSubmission(apiId, updated));

      logger.info(`Deleted note ${noteId} from form submission with ID: ${submissionId} (form ID: ${formId}).`, {
        context: 'FormRouter',
        tenantId: tenantId?.toString,
        user: formatUserForLog(user),
      });
    } catch (err) {
      next(err);
    }
  };
}

export function accessForm(
  logger: Logger,
  notificationService: NotificationService,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const { code } = req.query;
      const form: FormEntity = req[FORM];

      logger.debug(`Accessing form with ID: ${form.id} (definition ID: ${form.definition?.id}) data...`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });

      const result = await (code
        ? form.accessByCode(user, notificationService, code as string)
        : form.accessByUser(user));

      end();
      res.send(mapFormData(result));

      // Reads are not audited, except access by code since the code grants data access to the caller.
      if (code) {
        recordFormAudit(auditService, logger, FormAccessedWithCodeAuditAction, () =>
          toFormOperationAuditDetails(user, result),
        );
      }

      logger.info(`Accessed form with ID: ${form.id} (definition ID: ${form.definition.id}) data.`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });
    } catch (err) {
      next(err);
    }
  };
}

export function updateFormData(
  logger: Logger,
  fileService: FileService,
  auditService: AuditService,
  shouldAuditDataUpdate: (key: string) => boolean = createAuditThrottle(DATA_UPDATED_AUDIT_WINDOW_MS),
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const form: FormEntity = req[FORM];
      const { data } = req.body;

      logger.debug(`Updating form with ID: ${form.id} (definition ID: ${form.definition?.id}) data...`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });

      const result = await form.update(user, fileService, data);

      end();
      res.send(mapFormData(result));

      // Drafts are autosaved as the applicant types, so only the first write per form and caller in the window is recorded.
      if (shouldAuditDataUpdate(`${result.tenantId}:${result.id}:${user.id}`)) {
        recordFormAudit(auditService, logger, FormDataUpdatedAuditAction, () =>
          toFormOperationAuditDetails(user, result, { fileCount: Object.keys(result.files || {}).length }),
        );
      }

      logger.info(`Updated form with ID: ${form.id} (definition ID: ${form.definition.id}) data.`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });
    } catch (err) {
      next(err);
    }
  };
}

export interface FormEntityWithJobId extends FormEntity {
  jobId?: string;
}

export function formOperation(
  apiId: AdspId,
  logger: Logger,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  eventService: EventService,
  notificationService: NotificationService,
  queueTaskService: QueueTaskService,
  submissionRepository: FormSubmissionRepository,
  pdfService: PdfService,
  auditService: AuditService,
  sharepointService?: SharePointService,
  metrics: FormMetrics = noopFormMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const { dryRun } = req.body;

      const user = req.user;

      const form: FormEntity = req[FORM];
      const request: FormOperations = req.body;

      logger.debug(
        `Performing operation ${request.operation} on form with ID: ${form.id} (definition ID: ${form.definition?.id})...`,
        {
          context: 'FormRouter',
          tenantId: form.tenantId.toString,
          user: formatUserForLog(user),
        },
      );

      let result: FormEntityWithJobId = null;
      let formSubmissionResult: FormSubmissionEntity = null;
      let event: DomainEvent = null;
      let auditAction: AuditAction = null;
      // Captured before the operation, since operations update the form in place.
      const auditMetadata: Record<string, unknown> = { previousStatus: form.status };

      switch (request.operation) {
        case SEND_CODE_OPERATION: {
          result = await form.sendCode(user, notificationService);
          // A code is only sent when the form has an applicant.
          if (result.applicant) {
            auditAction = FormAccessCodeSentAuditAction;
            auditMetadata.channels = result.applicant.channels?.map(({ channel }) => channel) ?? [];
          }
          break;
        }
        case UNLOCK_FORM_OPERATION: {
          auditMetadata.locked = form.locked?.toISOString() ?? null;
          result = await form.unlock(user);
          event = formUnlocked(apiId, user, result);
          auditAction = FormUnlockedAuditAction;
          break;
        }
        case SUBMIT_FORM_OPERATION: {
          const [submittedForm, submission, jobId] = await form.submit(
            user,
            queueTaskService,
            submissionRepository,
            pdfService,
            dryRun || false,
          );
          metrics.recordSubmission(submittedForm);
          result = submittedForm;
          result.jobId = jobId;
          if (submission) {
            submission.dryRun = dryRun || false;
          }
          formSubmissionResult = submission;
          event = formSubmitted(apiId, user, result, submission, dryRun);
          auditAction = FormSubmittedAuditAction;
          auditMetadata.submissionId = submission?.id ?? null;
          break;
        }
        case SET_TO_DRAFT_FORM_OPERATION: {
          result = await form.setToDraft(user);
          event = formSetToDraft(apiId, user, result);
          auditAction = FormSetToDraftAuditAction;
          break;
        }
        case ARCHIVE_FORM_OPERATION: {
          result = await form.archive(user, notificationService);
          event = formArchived(apiId, user, result);
          auditAction = FormArchivedAuditAction;
          break;
        }
        default:
          throw new InvalidOperationError(`Form operation '${req.body.operation}' not recognized.`);
      }

      end();

      const mappedResult = formSubmissionResult
        ? mapFormWithFormSubmission(apiId, result, formSubmissionResult)
        : mapForm(apiId, result);

      res.send(mappedResult);

      if (auditAction) {
        recordFormAudit(auditService, logger, auditAction, () =>
          toFormOperationAuditDetails(user, result, auditMetadata),
        );
      }

      if (request.operation === SUBMIT_FORM_OPERATION) {
        pushToSharePoint(logger, sharepointService, result, formSubmissionResult, dryRun);
      }

      if (event) {
        eventService.send(event);

        if (
          request.operation === SUBMIT_FORM_OPERATION &&
          result.definition.customSubmissionEvent?.namespace &&
          result.definition.customSubmissionEvent?.name
        ) {
          const customEvent = customFormSubmitted(apiId, user, result, formSubmissionResult, dryRun);
          await sendCustomEvent(directory, tokenProvider, logger, customEvent);
        }
      }

      logger.info(
        `Performed operation ${request.operation} on form with ID: ${form.id} (definition ID: ${form.definition.id}).`,
        {
          context: 'FormRouter',
          tenantId: form.tenantId.toString,
          user: formatUserForLog(user),
        },
      );
    } catch (err) {
      next(err);
    }
  };
}

export function deleteForm(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  fileService: FileService,
  notificationService: NotificationService,
  auditService: AuditService,
  metrics: FormMetrics = noopFormMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const form: FormEntity = req[FORM];

      logger.debug(`Deleting form with ID: ${form.id} (definition ID: ${form.definition?.id})...`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });

      // Admins can also delete submitted and archived forms; only draft and locked forms count as deleted drafts.
      const isDraft = OUTSTANDING_DRAFT_STATUSES.includes(form.status);
      const deleted = await form.delete(user, fileService, notificationService);
      if (deleted && isDraft) {
        metrics.recordDraftDeleted(form, 'user');
      }

      end();
      res.send({ deleted });
      eventService.send(formDeleted(apiId, user, form));
      if (deleted) {
        recordFormAudit(auditService, logger, FormDeletedAuditAction, () => toFormOperationAuditDetails(user, form));
      }

      logger.info(`Deleted form with ID: ${form.id} (definition ID: ${form.definition?.id}).`, {
        context: 'FormRouter',
        tenantId: form.tenantId.toString,
        user: formatUserForLog(user),
      });
    } catch (err) {
      next(err);
    }
  };
}

export const validateCriteria = (value: string) => {
  const criteria = JSON.parse(value);
  if (criteria?.createDateBefore !== undefined) {
    if (!validator.isISO8601(criteria?.createDateBefore)) {
      throw new InvalidOperationError('createDateBefore requires ISO-8061 date string.');
    }
  }
  if (criteria?.createDateAfter !== undefined) {
    if (!validator.isISO8601(criteria?.createDateAfter)) {
      throw new InvalidOperationError('createDateAfter requires ISO-8061 date string.');
    }
  }
  if (criteria?.dispositionDateBefore !== undefined) {
    if (!validator.isISO8601(criteria?.dispositionDateBefore)) {
      throw new InvalidOperationError('dispositionDateBefore requires ISO-8061 date string.');
    }
  }
  if (criteria?.dispositionDateAfter !== undefined) {
    if (!validator.isISO8601(criteria?.dispositionDateAfter)) {
      throw new InvalidOperationError('dispositionDateAfter requires ISO-8061 date string.');
    }
  }
};

// Note: async so that the validation passes on the resolved promise unless validateCriteria throws;
// a sync custom validator would fail on the undefined return value.
export const validateCriteriaValue = async (value: string) => {
  validateCriteria(value);
};

interface FormRouterProps {
  apiId: AdspId;
  logger: Logger;
  repository: FormRepository;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  eventService: EventService;
  auditService: AuditService;
  notificationService: NotificationService;
  queueTaskService: QueueTaskService;
  fileService: FileService;
  commentService: CommentService;
  submissionRepository: FormSubmissionRepository;
  pdfService: PdfService;
  sharepointService?: SharePointService;
  metrics?: FormMetrics;
}

export function createFormRouter({
  apiId,
  logger,
  repository,
  directory,
  tokenProvider,
  eventService,
  auditService,
  notificationService,
  queueTaskService,
  fileService,
  commentService,
  submissionRepository,
  pdfService,
  sharepointService,
  metrics,
}: FormRouterProps): Router {
  const router = Router();

  router.get(
    '/forms',
    assertAuthenticatedHandler,
    createValidationHandler(
      ...checkSchema(
        {
          top: { optional: true, isInt: { options: { min: 1, max: 5000 } } },
          after: { optional: true, isString: true },
          criteria: { optional: true, isJSON: true },
          includeData: { optional: true, isBoolean: true },
          sortBy: { optional: true, isString: true, isLength: { options: { min: 1, max: 100 } } },
          sortDirection: { optional: true, isIn: { options: [['asc', 'desc']] } },
        },
        ['query'],
      ),
      query('criteria').optional().custom(validateCriteriaValue),
    ),
    findForms(apiId, repository),
  );
  router.post(
    '/forms',
    assertAuthenticatedHandler,
    createValidationHandler(
      body('definitionId').isString().isLength({ min: 1, max: 50 }),
      body('applicant.id').optional().isString(),
      body('applicant.userId').optional().isString(),
      body('applicant.channels').optional().isArray(),
      body('data').optional().isObject(),
      body('files').optional().isObject(),
      body('submit').optional().isBoolean(),
    ),
    createForm(
      apiId,
      logger,
      repository,
      submissionRepository,
      directory,
      tokenProvider,
      eventService,
      commentService,
      notificationService,
      fileService,
      queueTaskService,
      pdfService,
      auditService,
      sharepointService,
      metrics,
    ),
  );

  router.get(
    '/forms/:formId',
    assertAuthenticatedHandler,
    createValidationHandler(param('formId').isUUID(), query('includeData').optional().isBoolean()),
    getForm(repository),
    mapFormForSubmission(apiId, submissionRepository),
  );
  router.post(
    '/forms/:formId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('formId').isUUID(),
      body('operation').isIn([
        SEND_CODE_OPERATION,
        UNLOCK_FORM_OPERATION,
        SUBMIT_FORM_OPERATION,
        ARCHIVE_FORM_OPERATION,
        SET_TO_DRAFT_FORM_OPERATION,
      ]),
    ),
    getForm(repository),
    formOperation(
      apiId,
      logger,
      directory,
      tokenProvider,
      eventService,
      notificationService,
      queueTaskService,
      submissionRepository,
      pdfService,
      auditService,
      sharepointService,
      metrics,
    ),
  );
  router.delete(
    '/forms/:formId',
    assertAuthenticatedHandler,
    createValidationHandler(param('formId').isUUID()),
    getForm(repository),
    deleteForm(apiId, logger, eventService, fileService, notificationService, auditService, metrics),
  );

  router.get(
    '/forms/:formId/data',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('formId').isUUID(),
      query('code').optional().isString().isLength({ min: 1, max: 10 }),
    ),
    getForm(repository),
    accessForm(logger, notificationService, auditService),
  );
  router.put(
    '/forms/:formId/data',
    assertAuthenticatedHandler,
    createValidationHandler(param('formId').isUUID(), body('data').exists().isObject()),
    getForm(repository),
    updateFormData(logger, fileService, auditService),
  );

  router.get(
    '/submissions',
    assertAuthenticatedHandler,
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after').optional().isString(),
      query('criteria').optional().custom(validateCriteriaValue),
      query('sortBy').optional().isString().isLength({ min: 1, max: 100 }),
      query('sortDirection').optional().isIn(['asc', 'desc']),
    ),
    findSubmissions(apiId, submissionRepository),
  );

  router.get(
    '/submissions/:submissionId',
    assertAuthenticatedHandler,
    createValidationHandler(param('submissionId').isUUID()),
    getFormSubmission(apiId, submissionRepository),
  );

  router.delete(
    '/submissions/:submissionId',
    assertAuthenticatedHandler,
    createValidationHandler(param('submissionId').isUUID()),
    deleteFormSubmission(apiId, eventService, submissionRepository, logger, auditService),
  );

  router.get(
    '/forms/:formId/submissions',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('formId').isUUID(),
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after').optional().isString(),
      query('criteria').optional().custom(validateCriteriaValue),
      query('sortBy').optional().isString().isLength({ min: 1, max: 100 }),
      query('sortDirection').optional().isIn(['asc', 'desc']),
    ),
    findFormSubmissions(apiId, submissionRepository, repository),
  );

  router.get(
    '/forms/:formId/submissions/:submissionId',
    assertAuthenticatedHandler,
    createValidationHandler(param('formId').isUUID(), param('submissionId').isUUID()),
    getFormSubmission(apiId, submissionRepository),
  );
  router.post(
    '/forms/:formId/submissions/:submissionId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('formId').isUUID(),
      param('submissionId').isUUID(),
      body('dispositionStatus').isString().isLength({ min: 1 }),
      body('dispositionReason').isString().isLength({ min: 1 }),
    ),
    updateFormSubmissionDisposition(apiId, logger, eventService, submissionRepository),
  );

  router.post(
    '/forms/:formId/submissions/:submissionId/notes',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('formId').isUUID(),
      param('submissionId').isUUID(),
      body('content').isString().isLength({ min: 1, max: 5000 }),
    ),
    addFormSubmissionNote(apiId, logger, submissionRepository),
  );
  router.delete(
    '/forms/:formId/submissions/:submissionId/notes/:noteId',
    assertAuthenticatedHandler,
    createValidationHandler(param('formId').isUUID(), param('submissionId').isUUID(), param('noteId').isUUID()),
    deleteFormSubmissionNote(apiId, logger, submissionRepository),
  );

  return router;
}
