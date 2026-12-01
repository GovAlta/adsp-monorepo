import { AdspId, isAllowedUser, UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import {
  assertAuthenticatedHandler,
  ConfigurationClient,
  createValidationHandler,
  InvalidOperationError,
  NotFoundError,
  ValidationService,
} from '@core-services/core-common';
import axios from 'axios';
import { RequestHandler, Router } from 'express';
import * as HttpStatusCodes from 'http-status-codes';
import { body, param } from 'express-validator';
import {
  EventDefinitionAuditRecorder,
  EventDefinitionCreatedAuditAction,
  EventDefinitionDeletedAuditAction,
  EventDefinitionUpdatedAuditAction,
  getChangedFields,
  toUpdateChangeSet,
} from '../audit';
import { EventServiceConfigurationRoles, EventServiceRoles } from '../role';
import type { EventDefinition, Namespace } from '../types';

const NAME_PATTERN = /^[a-zA-Z0-9-_ ]{1,50}$/;
const DEFINITION_REQUEST_PROPERTIES = ['namespace', 'name', 'description', 'payloadSchema'];
// A single key is reused because the schema is only checked for validity, not kept for validating events.
const SCHEMA_CHECK_KEY = 'event-definition-schema-check';

export type EventConfiguration = Record<string, Namespace>;

interface DefinitionResponse extends EventDefinition {
  namespace: string;
  isCore: boolean;
}

const toDefinitionResponse = (namespace: string, definition: EventDefinition, isCore: boolean): DefinitionResponse => ({
  ...definition,
  namespace,
  isCore,
});

const toDefinitions = (configuration: EventConfiguration, isCore: boolean): DefinitionResponse[] =>
  Object.entries(configuration || {}).flatMap(([namespace, ns]) =>
    Object.values(ns?.definitions || {}).map((definition) => toDefinitionResponse(namespace, definition, isCore)),
  );

const getDefinition = (configuration: EventConfiguration, namespace: string, name: string): EventDefinition =>
  configuration[namespace]?.definitions?.[name];

const getRequiredTenantId = (req: Parameters<RequestHandler>[0]): AdspId => {
  if (!req.tenant?.id) {
    throw new InvalidOperationError('Tenant context is required for operation.');
  }
  return req.tenant.id;
};

const updateNamespace = async (
  client: ConfigurationClient<EventConfiguration>,
  tenantId: AdspId,
  namespace: string,
  value: Namespace,
): Promise<EventConfiguration> => {
  try {
    return await client.updateEntry(tenantId, namespace, value);
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === HttpStatusCodes.BAD_REQUEST) {
      throw new InvalidOperationError(
        err.response.data?.errorMessage || `Event definition '${namespace}:${value.name}' was rejected.`,
      );
    }
    throw err;
  }
};

const assertUserCanAdminister = (user: User, tenantId: AdspId, operation: string) => {
  if (!isAllowedUser(user, tenantId, EventServiceRoles.admin, true)) {
    throw new UnauthorizedUserError(operation, user);
  }
};
const assertUserCanRead = (user: User, tenantId: AdspId, operation: string) => {
  if (!isAllowedUser(user, tenantId, [EventServiceConfigurationRoles.Reader, EventServiceRoles.admin], true)) {
    throw new UnauthorizedUserError(operation, user);
  }
};

export const assertValidJsonSchema = (
  validationService: ValidationService,
  namespace: string,
  definition: EventDefinition,
): void => {
  try {
    validationService.setSchema(SCHEMA_CHECK_KEY, definition.payloadSchema || {});
  } catch (err) {
    throw new InvalidOperationError(
      `Event definition '${namespace}:${definition.name}' has an invalid JSON schema: ${err.message}`,
    );
  }
};

// The configuration-service UPDATE operation shallow merges each namespace, so the full definitions map is sent.
export const mergeDefinition = (
  configuration: EventConfiguration,
  namespace: string,
  definition: EventDefinition,
): Namespace => ({
  ...configuration[namespace],
  name: namespace,
  definitions: {
    ...configuration[namespace]?.definitions,
    [definition.name]: definition,
  },
});

export const removeDefinition = (configuration: EventConfiguration, namespace: string, name: string): Namespace => {
  const { [name]: _removed, ...definitions } = configuration[namespace]?.definitions || {};
  return { ...configuration[namespace], name: namespace, definitions };
};

// Returns tenant and core event definitions as a flat array; reading requires only an authenticated user.
export function findDefinitions(client: ConfigurationClient<EventConfiguration>): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = req.tenant?.id;

      assertUserCanRead(req.user, tenantId, 'find event definitions');
      const [tenant, core] = await Promise.all([
        tenantId ? client.getTenantConfiguration(tenantId) : Promise.resolve({} as EventConfiguration),
        client.getCoreConfiguration(),
      ]);

      res.send([...toDefinitions(tenant, false), ...toDefinitions(core, true)]);
    } catch (err) {
      next(err);
    }
  };
}

// Reads a single tenant or core event definition (edit-load convenience over the list endpoint).
export function findDefinition(client: ConfigurationClient<EventConfiguration>): RequestHandler {
  return async (req, res, next) => {
    try {
      const { namespace, name } = req.params;

      const tenantId = req.tenant?.id;

      assertUserCanRead(req.user, tenantId, 'find event definition');
      const tenant = tenantId ? await client.getTenantConfiguration(tenantId) : ({} as EventConfiguration);
      const tenantDefinition = getDefinition(tenant, namespace, name);
      if (tenantDefinition) {
        res.send(toDefinitionResponse(namespace, tenantDefinition, false));
        return;
      }

      const core = await client.getCoreConfiguration();
      const coreDefinition = getDefinition(core, namespace, name);
      if (!coreDefinition) {
        throw new NotFoundError('event definition', `${namespace}:${name}`);
      }

      res.send(toDefinitionResponse(namespace, coreDefinition, true));
    } catch (err) {
      next(err);
    }
  };
}

// Creates a tenant event definition, merging it into its namespace; core definitions are not writable via this endpoint.
export function createDefinition(
  client: ConfigurationClient<EventConfiguration>,
  validationService: ValidationService,
  recordAudit: EventDefinitionAuditRecorder,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      assertUserCanAdminister(req.user, tenantId, 'create event definition');

      const { namespace, ...body } = req.body as Omit<EventDefinition, 'name'> & { namespace: string; name: string };
      const definition: EventDefinition = { ...body };
      assertValidJsonSchema(validationService, namespace, definition);

      const tenant = await client.getTenantConfiguration(tenantId);
      if (getDefinition(tenant, namespace, definition.name)) {
        throw new InvalidOperationError(`Event definition '${namespace}:${definition.name}' already exists.`, {
          statusCode: HttpStatusCodes.CONFLICT,
        });
      }

      const updated = await updateNamespace(
        client,
        tenantId,
        namespace,
        mergeDefinition(tenant, namespace, definition),
      );
      recordAudit(EventDefinitionCreatedAuditAction, req.user, tenantId, namespace, definition.name, {
        metadata: { namespaceCreated: !tenant?.[namespace] },
      });
      res.send(toDefinitionResponse(namespace, getDefinition(updated, namespace, definition.name), false));
    } catch (err) {
      next(err);
    }
  };
}

// Updates a tenant event definition, merging it into its namespace; core definitions are not writable via this endpoint.
export function updateDefinition(
  client: ConfigurationClient<EventConfiguration>,
  validationService: ValidationService,
  recordAudit: EventDefinitionAuditRecorder,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const { namespace, name } = req.params;
      assertUserCanAdminister(req.user, tenantId, 'update event definition');

      const tenant = await client.getTenantConfiguration(tenantId);
      const existing = getDefinition(tenant, namespace, name);
      if (!existing) {
        throw new NotFoundError('event definition', `${namespace}:${name}`);
      }

      const { description, payloadSchema } = req.body as Omit<EventDefinition, 'name'>;
      const definition: EventDefinition = { name, description, payloadSchema };
      assertValidJsonSchema(validationService, namespace, definition);

      const updated = await updateNamespace(
        client,
        tenantId,
        namespace,
        mergeDefinition(tenant, namespace, definition),
      );
      const changedFields = getChangedFields(existing, definition);
      recordAudit(EventDefinitionUpdatedAuditAction, req.user, tenantId, namespace, name, {
        metadata: { changedFields },
        changeSet: toUpdateChangeSet(existing, definition, changedFields),
      });
      res.send(toDefinitionResponse(namespace, getDefinition(updated, namespace, name), false));
    } catch (err) {
      next(err);
    }
  };
}

export function deleteDefinition(
  client: ConfigurationClient<EventConfiguration>,
  recordAudit: EventDefinitionAuditRecorder,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const { namespace, name } = req.params;
      assertUserCanAdminister(req.user, tenantId, 'delete event definition');

      const tenant = await client.getTenantConfiguration(tenantId);
      const existing = getDefinition(tenant, namespace, name);
      if (!existing) {
        throw new NotFoundError('event definition', `${namespace}:${name}`);
      }

      const remaining = removeDefinition(tenant, namespace, name);
      const namespaceDeleted = Object.keys(remaining.definitions).length === 0;
      if (namespaceDeleted) {
        await client.deleteEntry(tenantId, namespace);
      } else {
        await client.updateEntry(tenantId, namespace, remaining);
      }

      recordAudit(EventDefinitionDeletedAuditAction, req.user, tenantId, namespace, name, {
        metadata: { namespaceDeleted },
        changeSet: { before: { ...existing }, after: null },
      });
      res.send({ deleted: true });
    } catch (err) {
      next(err);
    }
  };
}

interface DefinitionRouterProps {
  client: ConfigurationClient<EventConfiguration>;
  validationService: ValidationService;
  recordAudit: EventDefinitionAuditRecorder;
}

const validateDefinitionBody = () => [
  body().custom((value) => {
    const unsupported = Object.keys(value || {}).filter((key) => !DEFINITION_REQUEST_PROPERTIES.includes(key));
    if (unsupported.length > 0) {
      throw new Error(`Unsupported properties: ${unsupported.join(', ')}`);
    }
    return true;
  }),
  body('description')
    .custom((value) => value === null || typeof value === 'string')
    .withMessage('description must be a string or null'),
  body('payloadSchema').isObject(),

  //log and interval objects should not be allowed to be part of tenant event definition
  //it is only used by value or file service
];

const validateCreateDefinitionBody = () => [
  body('namespace').isString().matches(NAME_PATTERN),
  body('name').isString().matches(NAME_PATTERN),
  ...validateDefinitionBody(),
];

export const createDefinitionRouter = ({ client, validationService, recordAudit }: DefinitionRouterProps): Router => {
  const router = Router();

  const validateNamespaceNameParams = createValidationHandler(
    param('namespace').isString().matches(NAME_PATTERN),
    param('name').isString().matches(NAME_PATTERN),
  );

  router.get('/definitions', assertAuthenticatedHandler, findDefinitions(client));
  router.get(
    '/definitions/:namespace/:name',
    assertAuthenticatedHandler,
    validateNamespaceNameParams,
    findDefinition(client),
  );
  router.post(
    '/definitions',
    assertAuthenticatedHandler,
    createValidationHandler(...validateCreateDefinitionBody()),
    createDefinition(client, validationService, recordAudit),
  );
  router.patch(
    '/definitions/:namespace/:name',
    assertAuthenticatedHandler,
    validateNamespaceNameParams,
    createValidationHandler(...validateDefinitionBody()),
    updateDefinition(client, validationService, recordAudit),
  );
  router.delete(
    '/definitions/:namespace/:name',
    assertAuthenticatedHandler,
    validateNamespaceNameParams,
    deleteDefinition(client, recordAudit),
  );

  return router;
};
