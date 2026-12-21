import {
  AdspId,
  AuditService,
  ConfigurationService,
  EventService,
  hasServiceRole,
  isAllowedTenant,
  isAllowedUser,
  TenantService,
  TokenProvider,
  ServiceDirectory,
  UnauthorizedUserError,
  User,
  adspId,
  toKebabCase,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import {
  assertAuthenticatedHandler,
  createValidationHandler,
  InvalidOperationError,
  NotFoundError,
  Results,
} from '@core-services/core-common';
import axios from 'axios';
import * as HttpStatusCodes from 'http-status-codes';
import { Request, RequestHandler, Router } from 'express';
import { body, param, query } from 'express-validator';
import validator from 'validator';
import { Logger } from 'winston';
import { getRequiredTenantId } from './tenant';
import { AccessGroupService } from '../../access';
import { NotificationService } from '../../notification';
import {
  RegistrationReviewedAuditAction,
  RegistrationSubmittedAuditAction,
  recordFormAudit,
  toRegistrationAuditDetails,
} from '../audit';
import { registrationReviewed, registrationSubmitted } from '../events';
import { getFormAdminUrl } from '../formAdminUrl';
import { FormDefinitionEntity, FormRegistrationEntity, normalizeEmail } from '../model';
import { mapAdminFormDefinition, mapFormDefinition, mapRegistration } from '../mapper';
import { FormRegistrationRepository, SubmissionCountRepository } from '../repository';
import { FormServiceRoles } from '../roles';
import { FormDefinition, FormRegistrationCreate, Intake, RegistrationStatus } from '../types';
import { CalendarService } from '../calendar';
import { mapConfigurationError } from '../configurationError';

const configurationApiId = adspId`urn:ads:platform:configuration-service:v2`;

const allowedRoleProperties = ['applicantRoles', 'assessorRoles', 'clerkRoles'];
const allowedSubmissionActionProperties = [
  'createPDF',
  'createSubmissionRecords',
  'event',
  'includeDataInEvent',
  'taskQueue',
  'dispositionStates',
];
const defaultSubmissionPdfTemplate = 'submitted-form';
const DEFINITION_ID_REGEX = /^[a-zA-Z0-9-]+$/;

// The configuration service answers /latest with 200 and an empty object when the definition has
// never been written (see getConfiguration's `configuration.latest?.configuration || {}`), so an
// empty body is the real not-found signal. Without this the handlers went on to PATCH a spread of
// {}, and the caller got the configuration service's schema error as a 400 instead of a 404.
const isDefinitionNotFound = (response: { status: number; data?: unknown }): boolean =>
  response.status === HttpStatusCodes.NOT_FOUND || !response.data || Object.keys(response.data).length === 0;

async function fetchExistingDefinition(
  configurationApiUrl: URL,
  token: string,
  encodedDefinitionId: string,
  tenantId: string,
  definitionId: string,
): Promise<FormDefinition> {
  let response: { status: number; data?: unknown };
  try {
    response = await axios.get(
      new URL(`v2/configuration/form-service/${encodedDefinitionId}/latest`, configurationApiUrl).href,
      {
        headers: { Authorization: `Bearer ${token}` },
        params: { tenantId },
        validateStatus: (status) => status === HttpStatusCodes.OK || status === HttpStatusCodes.NOT_FOUND,
      },
    );
  } catch (err) {
    throw mapConfigurationError(err, { type: 'form definition', id: definitionId });
  }

  if (isDefinitionNotFound(response)) {
    throw new NotFoundError('form definition', definitionId);
  }

  return response.data as FormDefinition;
}

async function patchConfigurationDefinition(
  configurationApiUrl: URL,
  token: string,
  definitionId: string,
  tenantId: string,
  definition: FormDefinition,
): Promise<{ latest: { revision: number; configuration: FormDefinition } }> {
  try {
    const response = await axios.patch<{ latest: { revision: number; configuration: FormDefinition } }>(
      new URL(`v2/configuration/form-service/${encodeURIComponent(definitionId)}`, configurationApiUrl).href,
      { operation: 'REPLACE', configuration: definition },
      {
        headers: { Authorization: `Bearer ${token}` },
        params: { tenantId },
      },
    );
    return response.data;
  } catch (err) {
    throw mapConfigurationError(err, { type: 'form definition', id: definitionId });
  }
}

export function getFormDefinitions(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  submissionCountRepository: SubmissionCountRepository,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { top: topValue, after, name, createDateAfter, createDateBefore } = req.query;

      if (!isAllowedTenant(user, req.tenant?.id, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('access definitions', user);
      }

      const tenantId = getRequiredTenantId(req);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const params: Record<string, string> = {
        includeActive: 'true',
        tenantId: tenantId.toString(),
      };

      if (topValue) {
        params.top = topValue as string;
      }

      if (after) {
        params.after = after as string;
      }

      const criteria: Record<string, string> = {
        ...(name ? { nameContains: name as string } : {}),
        ...(createDateAfter ? { createDateAfter: createDateAfter as string } : {}),
        ...(createDateBefore ? { createDateBefore: createDateBefore as string } : {}),
      };

      const hasCriteria = Object.keys(criteria).length > 0;
      if (hasCriteria) {
        params.criteria = JSON.stringify(criteria);
      }

      const { data } = await axios
        .get<
          Results<{
            latest: { revision: number; configuration: FormDefinition; created?: string };
            active: { revision: number; configuration: FormDefinition; created?: string };
          }>
        >(new URL('v2/configuration/form-service', configurationApiUrl).href, {
          headers: { Authorization: `Bearer ${token}` },
          params,
        })
        .catch((err) => {
          throw mapConfigurationError(err);
        });

      const definitions = data.results.map(({ latest, active }) =>
        active
          ? mapAdminFormDefinition(active.configuration, active.revision, undefined, latest.created as unknown as Date)
          : mapAdminFormDefinition(latest.configuration, latest.revision, undefined, latest.created as unknown as Date),
      );
      const counts = await submissionCountRepository.countSubmittedByDefinition(
        tenantId,
        definitions.map(({ id }) => id),
      );

      res.send({
        ...data,
        results: definitions.map((definition) => ({
          ...definition,
          submissionCount: counts[definition.id] ?? 0,
        })),
      });
    } catch (err) {
      next(err);
    }
  };
}

// The latest revision can hold unpublished changes, so only administrators can read it.
export const assertCanReadLatestDefinition: RequestHandler = (req, _res, next) => {
  if (req.query.version === 'latest' && !isAllowedUser(req.user, req.tenant?.id, FormServiceRoles.Admin, true)) {
    next(new UnauthorizedUserError('access latest definition revision', req.user));
  } else {
    next();
  }
};

// Reads the latest revision directly, bypassing the SDK cache, which only tracks the active revision.
async function getLatestFormDefinition(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  tenantId: AdspId,
  definitionId: string,
): Promise<{ revision: number; configuration: FormDefinition }> {
  const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
  const token = await tokenProvider.getAccessToken();
  const { data } = await axios
    .get<{
      latest?: { revision: number; configuration: FormDefinition };
    }>(new URL(`v2/configuration/form-service/${encodeURIComponent(definitionId)}`, configurationApiUrl).href, { headers: { Authorization: `Bearer ${token}` }, params: { tenantId: tenantId.toString() } })
    .catch((err) => {
      throw mapConfigurationError(err, { type: 'form definition', id: definitionId });
    });

  if (!data?.latest?.configuration) {
    throw new NotFoundError('form definition', definitionId);
  }
  return data.latest;
}

export function getFormDefinition(
  tenantService: TenantService,
  calendarService: CalendarService,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { definitionId } = req.params;

      // This endpoint allows anonymous requests and needs to support resolving tenant context via a query param in that case.
      if (!req.tenant) {
        const { tenantId: tenantIdValue } = req.query;
        const tenantId = tenantIdValue ? AdspId.parse(tenantIdValue as string) : null;
        req.tenant = tenantId ? await tenantService.getTenant(tenantId) : null;
      }

      if (!req.tenant) {
        throw new InvalidOperationError('Cannot determine tenant context of request.');
      }

      const { version } = req.query;

      if (version === 'latest') {
        const latest = await getLatestFormDefinition(directory, tokenProvider, req.tenant.id, definitionId);
        res.send(mapAdminFormDefinition(latest.configuration, latest.revision));
        return;
      }

      let definition: FormDefinitionEntity;

      if (version) {
        [definition] = await req.getServiceConfigurationRevision<FormDefinitionEntity>(
          version as string,
          definitionId,
          req.tenant.id,
        );
      } else {
        [definition] = await req.getServiceConfiguration<FormDefinitionEntity>(definitionId, req.tenant.id);
      }

      if (!definition) {
        throw new NotFoundError('form definition', definitionId);
      }

      if (!definition.canAccessDefinition(user)) {
        throw new UnauthorizedUserError('access definition', user);
      }

      let intake: Intake;
      if (definition.scheduledIntakes) {
        intake = await calendarService.getScheduledIntake(definition);
      }

      const map = isAllowedUser(user, req.tenant.id, FormServiceRoles.Admin, true)
        ? mapAdminFormDefinition
        : mapFormDefinition;
      res.send(map(definition, definition.revision, intake));
    } catch (err) {
      next(err);
    }
  };
}

export function createFormDefinition(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  logger: Logger,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('create form definition', user);
      }

      const generatedId = toKebabCase(req.body.name);

      if (!generatedId) {
        throw new InvalidOperationError('Form definition ID could not be generated from the provided name.');
      }

      const definition: FormDefinition = {
        id: generatedId,
        name: req.body.name,
        description: req.body.description ?? '',
        anonymousApply: false,
        applicantRoles: [],
        assessorRoles: [],
        clerkRoles: [],
        dataSchema: {},
        securityClassification: 'protected b',
      };

      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      // Check if definition already exists — return 409 if so.
      let existingFormId = undefined;
      try {
        const [existing] = await req.getServiceConfiguration<FormDefinitionEntity>(definition.id, tenantId);
        existingFormId = existing?.id;
      } catch (err) {
        logger.warn(`Failed to check existing form definition '${definition.id}': ${err}`);
      } finally {
        logger.debug(`Existence check completed for form definition '${definition.id}'.`);
      }

      if (existingFormId) {
        throw new InvalidOperationError(`Form definition with ID '${definition.id}' already exists.`, {
          statusCode: HttpStatusCodes.CONFLICT,
        });
      }

      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definition.id,
        tenantId?.toString(),
        definition,
      );

      res.status(HttpStatusCodes.CREATED).send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

export function updateFormDefinition(directory: ServiceDirectory, tokenProvider: TokenProvider): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('update form definition', user);
      }

      const definition: FormDefinition = { ...req.body, id: definitionId };

      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();
      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        definition,
      );

      res.send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

export function patchFormDefinition(directory: ServiceDirectory, tokenProvider: TokenProvider): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('patch form definition', user);
      }

      const encodedDefinitionId = encodeURIComponent(definitionId);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const existingDefinition = await fetchExistingDefinition(
        configurationApiUrl,
        token,
        encodedDefinitionId,
        tenantId?.toString(),
        definitionId,
      );

      const patchedDefinition: FormDefinition = {
        ...existingDefinition,
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
        ...(req.body.dataSchema !== undefined ? { dataSchema: req.body.dataSchema } : {}),
        ...(req.body.uiSchema !== undefined ? { uiSchema: req.body.uiSchema } : {}),
        // Merged so a patch that omits the write-only accessGroup does not clear it; enabled is required by the
        // configuration schema but absent on definitions created before registration existed.
        ...(req.body.registration !== undefined
          ? { registration: { enabled: false, ...existingDefinition.registration, ...req.body.registration } }
          : {}),
        id: definitionId,
      };

      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        patchedDefinition,
      );

      res.status(HttpStatusCodes.OK).send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

export function deleteFormDefinition(directory: ServiceDirectory, tokenProvider: TokenProvider): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('delete form definition', user);
      }

      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();
      let deleted: boolean;
      try {
        const { data } = await axios.delete<{ deleted: boolean }>(
          new URL(`v2/configuration/form-service/${encodeURIComponent(definitionId)}`, configurationApiUrl).href,
          {
            headers: { Authorization: `Bearer ${token}` },
            params: { tenantId: tenantId?.toString() },
          },
        );
        deleted = data?.deleted;
      } catch (err) {
        throw mapConfigurationError(err, { type: 'form definition', id: definitionId });
      }

      if (!deleted) {
        throw new NotFoundError('form definition', definitionId);
      }

      res.status(HttpStatusCodes.NO_CONTENT).send();
    } catch (err) {
      next(err);
    }
  };
}

export function updateFormDefinitionSchemas(directory: ServiceDirectory, tokenProvider: TokenProvider): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('update form definition schemas', user);
      }

      const encodedDefinitionId = encodeURIComponent(definitionId);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const existingDefinition = await fetchExistingDefinition(
        configurationApiUrl,
        token,
        encodedDefinitionId,
        tenantId?.toString(),
        definitionId,
      );

      const updatedDefinition: FormDefinition = {
        ...existingDefinition,
        dataSchema: req.body['data-schema'] !== undefined ? req.body['data-schema'] : existingDefinition.dataSchema,
        uiSchema: req.body['ui-schema'] !== undefined ? req.body['ui-schema'] : existingDefinition.uiSchema,
        id: definitionId,
      };

      await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        updatedDefinition,
      );

      res.status(HttpStatusCodes.NO_CONTENT).send();
    } catch (err) {
      next(err);
    }
  };
}

// clean-code-ignore: 2.10 — follows the same fetch-modify-save handler shape as the sibling
// definition endpoints in this file (updateFormDefinitionSchemas, patchFormDefinitionLifecycle);
// extracting helpers for only this one would make it inconsistent with the established pattern.
export function updateFormDefinitionRoles(directory: ServiceDirectory, tokenProvider: TokenProvider): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('update form definition roles', user);
      }

      const encodedDefinitionId = encodeURIComponent(definitionId);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const existingDefinition = await fetchExistingDefinition(
        configurationApiUrl,
        token,
        encodedDefinitionId,
        tenantId?.toString(),
        definitionId,
      );

      // Roles are replaced entirely; any role array omitted from the request is reset to empty.
      const updatedDefinition: FormDefinition = {
        ...existingDefinition,
        applicantRoles: req.body.applicantRoles ?? [],
        assessorRoles: req.body.assessorRoles ?? [],
        clerkRoles: req.body.clerkRoles ?? [],
        id: definitionId,
      };

      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        updatedDefinition,
      );

      res.status(HttpStatusCodes.OK).send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

export function patchFormDefinitionLifecycle(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('patch form definition lifecycle', user);
      }

      const encodedDefinitionId = encodeURIComponent(definitionId);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const existingDefinition = await fetchExistingDefinition(
        configurationApiUrl,
        token,
        encodedDefinitionId,
        tenantId?.toString(),
        definitionId,
      );

      const updatedDefinition: FormDefinition = {
        ...existingDefinition,
        ...(req.body.allowAnonymousApplication !== undefined
          ? { anonymousApply: req.body.allowAnonymousApplication }
          : {}),
        ...(req.body.allowMultipleFormsPerApplicant !== undefined
          ? { oneFormPerApplicant: !req.body.allowMultipleFormsPerApplicant }
          : {}),
        ...(req.body.createSupportTopic !== undefined ? { supportTopic: req.body.createSupportTopic } : {}),
        ...(req.body.securityClassification !== undefined
          ? { securityClassification: req.body.securityClassification }
          : {}),
        id: definitionId,
      };

      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        updatedDefinition,
      );

      res.send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

// Rewrites the latest revision, like the other definition endpoints. Returns false when update returns null.
async function updateLatestDefinition(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  configurationService: ConfigurationService,
  tenantId: AdspId,
  definitionId: string,
  update: (existing: FormDefinition) => FormDefinition | null,
): Promise<boolean> {
  const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
  const token = await tokenProvider.getAccessToken();

  const existingDefinition = await fetchExistingDefinition(
    configurationApiUrl,
    token,
    encodeURIComponent(definitionId),
    tenantId.toString(),
    definitionId,
  );

  const updatedDefinition = update(existingDefinition);
  if (!updatedDefinition) {
    return false;
  }

  await patchConfigurationDefinition(configurationApiUrl, token, definitionId, tenantId.toString(), {
    ...updatedDefinition,
    id: definitionId,
  });

  // Other instances are invalidated by the configuration update events.
  configurationService.clearCached?.(tenantId, 'form-service', definitionId);
  return true;
}

function parseNamespacedValue(value: string): { namespace: string; name: string } {
  const [namespace, name] = value.split(':');
  return { namespace, name };
}

function parseTaskQueue(value: string): { queueNameSpace: string; queueName: string } {
  const [queueNameSpace, queueName] = value.split(':');
  return { queueNameSpace, queueName };
}

export function updateIntakeSchedule(calendarService: CalendarService): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = getRequiredTenantId(req);
      const { start, end, name, calendarEventId } = req.body;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('update schedule intake', user);
      }

      const [definition] = await req.getServiceConfiguration<FormDefinitionEntity>(definitionId, tenantId);
      if (!definition) {
        throw new NotFoundError('form definition', definitionId);
      }

      // Calendar service doesn't have a PUT method, so we need to use PATCH instead.
      const intake = await calendarService.updateScheduleIntake(tenantId.toString(), {
        definitionId,
        start,
        end,
        calendarEventId,
        name,
      });

      const mapped = mapAdminFormDefinition(definition, definition.revision, intake);

      res.status(HttpStatusCodes.OK).send(mapped);
    } catch (err) {
      next(err);
    }
  };
}

export function patchFormDefinitionSubmissionActions(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { definitionId } = req.params;

      if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, FormServiceRoles.Admin)) {
        throw new UnauthorizedUserError('patch form definition submission actions', user);
      }

      const encodedDefinitionId = encodeURIComponent(definitionId);
      const configurationApiUrl = await directory.getServiceUrl(configurationApiId);
      const token = await tokenProvider.getAccessToken();

      const existingDefinition = await fetchExistingDefinition(
        configurationApiUrl,
        token,
        encodedDefinitionId,
        tenantId?.toString(),
        definitionId,
      );

      const updatedDefinition: FormDefinition = {
        ...existingDefinition,
        ...(req.body.createPDF !== undefined
          ? { submissionPdfTemplate: req.body.createPDF ? defaultSubmissionPdfTemplate : null }
          : {}),
        ...(req.body.createSubmissionRecords !== undefined
          ? { submissionRecords: req.body.createSubmissionRecords }
          : {}),
        ...(req.body.event !== undefined
          ? { customSubmissionEvent: req.body.event ? parseNamespacedValue(req.body.event) : null }
          : {}),
        ...(req.body.includeDataInEvent !== undefined ? { includeDataInSubmission: req.body.includeDataInEvent } : {}),
        ...(req.body.taskQueue !== undefined
          ? { queueTaskToProcess: req.body.taskQueue ? parseTaskQueue(req.body.taskQueue) : null }
          : {}),
        ...(req.body.dispositionStates !== undefined ? { dispositionStates: req.body.dispositionStates } : {}),
        id: definitionId,
      };

      const data = await patchConfigurationDefinition(
        configurationApiUrl,
        token,
        definitionId,
        tenantId?.toString(),
        updatedDefinition,
      );

      res.status(HttpStatusCodes.OK).send(mapAdminFormDefinition(data.latest.configuration, data.latest.revision));
    } catch (err) {
      next(err);
    }
  };
}

const allowedRegistrationProperties = ['firstName', 'lastName', 'email', 'data'];
const registrationRequesterRoles = [FormServiceRoles.RegistrationRequester, FormServiceRoles.Admin];
const registrationReaderRoles = [
  FormServiceRoles.RegistrationReader,
  FormServiceRoles.RegistrationWriter,
  FormServiceRoles.Admin,
];
const registrationWriterRoles = [FormServiceRoles.RegistrationWriter, FormServiceRoles.Admin];
// Longer than the Keycloak calls of an approval can take, so a lock only outlives its review if the service stops.
const REVIEW_LOCK_MS = 60000;

const hasOnlyProperties = (allowed: string[]) => (value: unknown) => {
  const extra = Object.keys((value as Record<string, unknown>) ?? {}).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    throw new Error(`Unsupported properties: ${extra.join(', ')}`);
  }
  return true;
};

const assertAllowed = (user: User, tenantId: AdspId, roles: string | string[], operation: string): void => {
  if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, roles)) {
    throw new UnauthorizedUserError(operation, user);
  }
};

const getRequiredDefinition = async (req: Request, tenantId: AdspId): Promise<FormDefinitionEntity> => {
  const { definitionId } = req.params;
  const [definition] = await req.getServiceConfiguration<FormDefinitionEntity>(definitionId, tenantId);
  if (!definition) {
    throw new NotFoundError('form definition', definitionId);
  }
  return definition;
};

// When the form has an approver group, only its members may read or review the form's access requests, whatever
// their form service roles. The group's name isn't in the error: it is write-only in the form definition.
const assertApprover = async (
  accessGroups: AccessGroupService,
  user: User,
  tenantId: AdspId,
  definition: FormDefinitionEntity,
  operation: string,
): Promise<void> => {
  const approverGroup = definition.registration?.approverGroup;
  if (approverGroup && !(await accessGroups.isMember(tenantId, user, approverGroup))) {
    throw new UnauthorizedUserError(`${operation}; only members of the form's approver group can`, user);
  }
};

export function submitRegistration(
  repository: FormRegistrationRepository,
  eventService: EventService,
  auditService: AuditService,
  logger: Logger,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  configurationService: ConfigurationService,
  tenantService: TenantService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertAllowed(user, tenantId, registrationRequesterRoles, 'submit registration');

      const request = req.body as FormRegistrationCreate;
      // Approval adds the signed-in account to the user group, so the email reviewers see must be that account's.
      if (!user.email || normalizeEmail(user.email) !== normalizeEmail(request.email)) {
        throw new InvalidOperationError('The email address of an access request must be the email of your sign-in.');
      }

      const definition = await getRequiredDefinition(req, tenantId);
      definition.validateRegistrationData(request.data || {});

      if (!definition.isRegistrationEnabled()) {
        await updateLatestDefinition(
          directory,
          tokenProvider,
          configurationService,
          tenantId,
          definition.id,
          (existing) => ({ ...existing, registration: { ...existing.registration, enabled: true } }),
        );
        logger.info(`Registration enabled for form definition '${definition.id}' by first access request.`, {
          context: 'definition-router',
          tenant: tenantId.toString(),
          user: formatUserForLog(user),
        });
      }

      const registration = await repository.create(
        FormRegistrationEntity.create(tenantId, definition.id, user, request),
      );
      res.status(HttpStatusCodes.CREATED).send({
        id: registration.id,
        formDefinitionId: registration.formDefinitionId,
        status: registration.status,
        submittedAt: registration.submittedAt,
      });

      // The form's notification email, when set, is told about the new request, with a link to the form's requests.
      const notificationEmail = definition.registration?.notificationEmail;
      const formAdminUrl = notificationEmail
        ? await getFormAdminUrl(
            { logger, directory, tenantService },
            tenantId,
            `/definitions/${definition.id}/access-requests`,
          )
        : undefined;
      eventService.send(registrationSubmitted(registration, definition, { notificationEmail, formAdminUrl }));
      recordFormAudit(auditService, logger, RegistrationSubmittedAuditAction, () =>
        toRegistrationAuditDetails(user, registration),
      );
    } catch (err) {
      next(err);
    }
  };
}

// Users who can't access a restricted form still need its questions to request access, so only the questions are
// returned; the groups and notification email of the registration settings stay private.
export function getRegistrationForm(): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      assertAllowed(req.user, tenantId, registrationRequesterRoles, 'get registration form');

      const definition = await getRequiredDefinition(req, tenantId);
      if (!definition.isRegistrationEnabled()) {
        throw new NotFoundError('registration form', definition.id);
      }

      const { dataSchema, uiSchema } = definition.registration;
      res.send({ definitionId: definition.id, name: definition.name, dataSchema, uiSchema });
    } catch (err) {
      next(err);
    }
  };
}

export function deleteAccessRequests(
  repository: FormRegistrationRepository,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
  configurationService: ConfigurationService,
  logger: Logger,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertAllowed(user, tenantId, FormServiceRoles.Admin, 'delete registration');

      const { definitionId } = req.params;
      const removed = await updateLatestDefinition(
        directory,
        tokenProvider,
        configurationService,
        tenantId,
        definitionId,
        ({ registration, ...existing }) => (registration ? existing : null),
      );

      const deletedCount = await repository.deleteAll(tenantId, definitionId);

      if (removed || deletedCount > 0) {
        logger.info(
          `Deleted ${deletedCount} access request(s) of form definition '${definitionId}'` +
            (removed ? ' and removed its registration settings.' : '.'),
          {
            context: 'definition-router',
            tenant: tenantId.toString(),
            user: formatUserForLog(user),
          },
        );
      }
      res.status(HttpStatusCodes.NO_CONTENT).send();
    } catch (err) {
      next(err);
    }
  };
}

export function getRegistrations(
  repository: FormRegistrationRepository,
  accessGroups: AccessGroupService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      assertAllowed(req.user, tenantId, registrationReaderRoles, 'get registrations');

      const definition = await getRequiredDefinition(req, tenantId);
      await assertApprover(accessGroups, req.user, tenantId, definition, 'get registrations');
      const { top: topValue, after, status } = req.query;
      const top = topValue ? parseInt(topValue as string) : 10;

      const { results, page } = await repository.find(top, after as string, {
        tenantIdEquals: tenantId,
        definitionIdEquals: definition.id,
        statusEquals: status as RegistrationStatus,
      });
      res.send({ results: results.map(mapRegistration), page });
    } catch (err) {
      next(err);
    }
  };
}

// The ID is either a request ID, for reviewers, or an email address, for the latest request of that address. Users
// can read their own latest request. They see the review comment only of a rejection, so they know what to fix before
// asking again, and only if the reviewer was told the applicant would see it; other comments are kept for reviewers.
export function getRegistration(
  repository: FormRegistrationRepository,
  accessGroups: AccessGroupService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      const { id } = req.params;
      const email = validator.isUUID(id) ? null : normalizeEmail(id);
      const isOwnRegistration = !!email && !!user?.email && normalizeEmail(user.email) === email;
      if (!isOwnRegistration) {
        assertAllowed(user, tenantId, registrationReaderRoles, 'get registration');
      }

      const definition = await getRequiredDefinition(req, tenantId);
      if (!isOwnRegistration) {
        await assertApprover(accessGroups, user, tenantId, definition, 'get registration');
      }

      const registration = email
        ? await repository.getLatestByEmail(tenantId, definition.id, email)
        : await repository.get(tenantId, definition.id, id);
      if (!registration) {
        throw new NotFoundError('registration', id);
      }

      const { reviewComment, ...mapped } = mapRegistration(registration);
      if (!isOwnRegistration) {
        res.send({ ...mapped, reviewComment });
      } else {
        const applicantComment = registration.applicantComment;
        res.send(applicantComment ? { ...mapped, reviewComment: applicantComment } : mapped);
      }
    } catch (err) {
      next(err);
    }
  };
}

export function updateRegistration(
  repository: FormRegistrationRepository,
  eventService: EventService,
  auditService: AuditService,
  logger: Logger,
  accessGroups: AccessGroupService,
  notificationService: NotificationService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertAllowed(user, tenantId, registrationWriterRoles, 'update registration');

      const definition = await getRequiredDefinition(req, tenantId);
      await assertApprover(accessGroups, user, tenantId, definition, 'update registration');

      const { requestId } = req.params;
      const registration = await repository.get(tenantId, definition.id, requestId);
      if (!registration) {
        throw new NotFoundError('registration', requestId);
      }

      const { status, comment } = req.body as { status: RegistrationStatus; comment?: string };
      registration.review(user, status, comment);

      // The applicant is added to the user group before the request is marked approved, so a failure leaves it
      // pending. Adding an existing member changes nothing, so retrying an approval is safe. The request is locked
      // meanwhile, so a review at the same time can't record another decision for an applicant who was given access.
      let lockId: string;
      if (status === RegistrationStatus.Approved) {
        const accessGroup = definition.registration?.accessGroup;
        if (!accessGroup) {
          throw new InvalidOperationError(
            "The form has no user group to add the applicant to. Set the user group in the form's access request " +
              'settings first.',
          );
        }
        if (!registration.userId) {
          throw new InvalidOperationError(
            "The request doesn't record the applicant's account, so access can't be granted. Reject it and ask the " +
              'applicant to submit a new request.',
          );
        }
        lockId = await repository.lockForReview(registration, new Date(Date.now() + REVIEW_LOCK_MS));
        if (!lockId) {
          throw new InvalidOperationError('Registration has already been reviewed, or is being reviewed.', {
            statusCode: HttpStatusCodes.CONFLICT,
          });
        }
        try {
          await accessGroups.addMember(tenantId, user, registration.userId, accessGroup);
        } catch (err) {
          await repository.releaseReviewLock(registration, lockId);
          throw err;
        }
        logger.info(
          `Added applicant (User ID: ${registration.userId}) of access request ${registration.id} to the user ` +
            `group of form definition '${definition.id}'.`,
          {
            context: 'definition-router',
            tenant: tenantId.toString(),
            user: formatUserForLog(user),
          },
        );
      }

      const updated = await repository.updateIfPending(registration, lockId);
      if (!updated) {
        throw new InvalidOperationError('Registration has already been reviewed, or is being reviewed.', {
          statusCode: HttpStatusCodes.CONFLICT,
        });
      }
      res.send(mapRegistration(updated));

      // The applicant is subscribed when the decision is made, not when they submit, so that requests submitted before
      // notification service knew the notification type are also notified. The decision stands if this fails.
      await notificationService.subscribeToAccessRequest(tenantId, updated, definition.name).catch(() => undefined);
      eventService.send(registrationReviewed(updated, definition));
      recordFormAudit(auditService, logger, RegistrationReviewedAuditAction, () =>
        toRegistrationAuditDetails(user, updated),
      );
    } catch (err) {
      next(err);
    }
  };
}

interface FormDefinitionRouterProps {
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  configurationService: ConfigurationService;
  tenantService: TenantService;
  calendarService: CalendarService;
  logger: Logger;
  registrationRepository: FormRegistrationRepository;
  submissionCountRepository: SubmissionCountRepository;
  eventService: EventService;
  auditService: AuditService;
  notificationService: NotificationService;
  accessGroupService: AccessGroupService;
}

export function createFormDefinitionRouter({
  directory,
  tokenProvider,
  configurationService,
  tenantService,
  calendarService,
  logger,
  registrationRepository,
  submissionCountRepository,
  eventService,
  auditService,
  notificationService,
  accessGroupService,
}: FormDefinitionRouterProps): Router {
  const router = Router();

  router.get(
    '/definitions',
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 1000 }),
      query('createDateAfter').optional().isISO8601(),
      query('createDateBefore').optional().isISO8601(),
    ),
    getFormDefinitions(directory, tokenProvider, submissionCountRepository),
  );
  router.post(
    '/definitions',
    assertAuthenticatedHandler,
    createValidationHandler(body('name').isString().isLength({ min: 1 }), body('description').optional().isString()),
    createFormDefinition(directory, tokenProvider, logger),
  );
  router.get(
    '/definitions/:definitionId',
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      query('version')
        .optional()
        .matches(/^(latest|\d+)$/),
    ),
    assertCanReadLatestDefinition,
    getFormDefinition(tenantService, calendarService, directory, tokenProvider),
  );
  router.put(
    '/definitions/:definitionId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('formDraftUrlTemplate')
        .optional()
        .isString()
        .isLength({ min: 6, max: 500 })
        .isURL({ protocols: ['http', 'https'], require_protocol: true }),
    ),
    updateFormDefinition(directory, tokenProvider),
  );

  router.patch(
    '/definitions/:definitionId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('name').optional().isString().isLength({ min: 1 }),
      body('description').optional().isString(),
      body('dataSchema').optional().isObject(),
      body('uiSchema').optional().isObject(),
      body('registration').optional().isObject(),
      body('formDraftUrlTemplate')
        .optional()
        .isString()
        .isLength({ min: 6, max: 500 })
        .isURL({ protocols: ['http', 'https'], require_protocol: true }),
    ),
    patchFormDefinition(directory, tokenProvider),
  );

  router.delete(
    '/definitions/:definitionId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
    ),
    deleteFormDefinition(directory, tokenProvider),
  );

  router.put(
    '/definitions/:definitionId/schemas',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('data-schema').optional().isObject(),
      body('ui-schema').optional().isObject(),
    ),
    updateFormDefinitionSchemas(directory, tokenProvider),
  );

  router.put(
    '/definitions/:definitionId/roles',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      ...allowedRoleProperties.flatMap((field) => [body(field).optional().isArray(), body(`${field}.*`).isString()]),
      body().custom((value) => {
        const extra = Object.keys(value ?? {}).filter((key) => !allowedRoleProperties.includes(key));
        if (extra.length > 0) {
          throw new Error(`Unsupported properties: ${extra.join(', ')}`);
        }
        return true;
      }),
    ),
    updateFormDefinitionRoles(directory, tokenProvider),
  );

  router.patch(
    '/definitions/:definitionId/lifecycle',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('allowAnonymousApplication').optional().isBoolean(),
      body('allowMultipleFormsPerApplicant').optional().isBoolean(),
      body('createSupportTopic').optional().isBoolean(),
      body('securityClassification')
        .optional()
        .isString()
        .isIn(['protected a', 'protected b', 'protected c', 'public']),
    ),
    patchFormDefinitionLifecycle(directory, tokenProvider),
  );

  router.patch(
    '/definitions/:definitionId/submission-actions',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('createPDF').optional().isBoolean(),
      body('createSubmissionRecords').optional().isBoolean(),
      body('event')
        .optional({ nullable: true })
        .isString()
        .matches(/^[^:]+:[^:]+$/),
      body('includeDataInEvent').optional().isBoolean(),
      body('taskQueue')
        .optional({ nullable: true })
        .isString()
        .matches(/^[^:]+:[^:]+$/),
      body('dispositionStates').optional().isArray(),
      body('dispositionStates.*.id').optional().isString(),
      body('dispositionStates.*.name').exists().isString(),
      body('dispositionStates.*.description').optional().isString(),
      body().custom((value) => {
        const extra = Object.keys(value ?? {}).filter((key) => !allowedSubmissionActionProperties.includes(key));
        if (extra.length > 0) {
          throw new Error(`Unsupported properties: ${extra.join(', ')}`);
        }
        return true;
      }),
    ),
    patchFormDefinitionSubmissionActions(directory, tokenProvider),
  );

  router.put(
    '/definitions/:definitionId/schedule',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body('name').isString().withMessage('name is required'),
      body('calendarEventId').isInt().withMessage('calendarEventId'),
      body('start').isISO8601().withMessage('start date is required'),
      body('end').isISO8601().withMessage('end date is required'),
    ),
    updateIntakeSchedule(calendarService),
  );

  const registrationStatuses = Object.values(RegistrationStatus);

  router.get(
    '/definitions/:definitionId/registration',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
    ),
    getRegistrationForm(),
  );

  router.post(
    '/definitions/:definitionId/access-requests',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      body().custom(hasOnlyProperties(allowedRegistrationProperties)),
      body('firstName').isString().trim().isLength({ min: 1, max: 100 }),
      body('lastName').isString().trim().isLength({ min: 1, max: 100 }),
      body('email').isString().trim().isEmail().isLength({ max: 254 }),
      body('data').optional().isObject(),
    ),
    submitRegistration(
      registrationRepository,
      eventService,
      auditService,
      logger,
      directory,
      tokenProvider,
      configurationService,
      tenantService,
    ),
  );

  router.delete(
    '/definitions/:definitionId/access-requests',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
    ),
    deleteAccessRequests(registrationRepository, directory, tokenProvider, configurationService, logger),
  );

  router.get(
    '/definitions/:definitionId/access-requests',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after').optional().isString(),
      query('status').optional().isIn(registrationStatuses),
    ),
    getRegistrations(registrationRepository, accessGroupService),
  );

  router.get(
    '/definitions/:definitionId/access-requests/:id',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      param('id').custom((value: string) => validator.isUUID(value) || validator.isEmail(value)),
    ),
    getRegistration(registrationRepository, accessGroupService),
  );

  router.patch(
    '/definitions/:definitionId/access-requests/:requestId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('definitionId').isString().isLength({ min: 1, max: 50 }).matches(DEFINITION_ID_REGEX),
      param('requestId').isUUID(),
      body().custom(hasOnlyProperties(['status', 'comment'])),
      body('status').isIn([RegistrationStatus.Approved, RegistrationStatus.Denied]),
      body('comment').optional({ nullable: true }).isString().isLength({ max: 1000 }),
    ),
    updateRegistration(
      registrationRepository,
      eventService,
      auditService,
      logger,
      accessGroupService,
      notificationService,
    ),
  );
  return router;
}
