import {
  AdspId,
  AuditService,
  hasServiceRole,
  isAllowedTenant,
  UnauthorizedUserError,
  User,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import { assertAuthenticatedHandler, createValidationHandler } from '@core-services/core-common';
import { RequestHandler, Router } from 'express';
import { body, param } from 'express-validator';
import * as HttpStatusCodes from 'http-status-codes';
import { Logger } from 'winston';
import {
  DataRegisterCreatedAuditAction,
  DataRegisterDeletedAuditAction,
  DataRegisterUpdatedAuditAction,
  recordFormAudit,
  toDataRegisterAuditDetails,
} from '../audit';
import { DataRegisterClient } from '../dataRegisterClient';
import { ConfigurationServiceRoles, FormServiceRoles } from '../roles';
import { getRequiredTenantId } from './tenant';
import { DataRegisterCreateRequest, DataRegisterUpdateRequest } from '../types/register';

// 1 to 50 letters, digits, hyphens, underscores and spaces, not starting or ending with a space, so a name can't be
// blank and ' weekdays' can't exist alongside 'weekdays'.
export const REGISTER_NAME_PATTERN = /^[a-zA-Z0-9-_](?:[a-zA-Z0-9-_ ]{0,48}[a-zA-Z0-9-_])?$/;

const assertCanManageRegisters = (user: User, tenantId: AdspId, operation: string): void => {
  if (
    !isAllowedTenant(user, tenantId, true) ||
    !hasServiceRole(user, [FormServiceRoles.Admin, ConfigurationServiceRoles.ConfigurationAdmin])
  ) {
    throw new UnauthorizedUserError(operation, user);
  }
};

const logRegisterAction = (logger: Logger, action: string, name: string, tenantId: AdspId, user: User): void => {
  logger.info(`Data register '${name}' ${action} by ${formatUserForLog(user)}.`, {
    context: 'register-router',
    tenant: tenantId.toString(),
    user: formatUserForLog(user),
  });
};

export function findRegisters(client: DataRegisterClient): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      assertCanManageRegisters(req.user, tenantId, 'find data registers');

      const registers = await client.find(tenantId);
      res.send(registers);
    } catch (err) {
      next(err);
    }
  };
}

export function getRegister(client: DataRegisterClient): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      assertCanManageRegisters(req.user, tenantId, 'get data register');

      const register = await client.get(tenantId, req.params.name);
      res.send(register);
    } catch (err) {
      next(err);
    }
  };
}

export function createRegister(client: DataRegisterClient, logger: Logger, auditService: AuditService): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertCanManageRegisters(user, tenantId, 'create data register');

      const register = await client.create(tenantId, req.body as DataRegisterCreateRequest);
      res.status(HttpStatusCodes.CREATED).send(register);
      logRegisterAction(logger, 'created', register.name, tenantId, user);
      recordFormAudit(auditService, logger, DataRegisterCreatedAuditAction, () =>
        toDataRegisterAuditDetails(user, tenantId, register.name, {
          entryCount: register.entries?.length ?? 0,
          anonymousRead: register.anonymousRead,
        }),
      );
    } catch (err) {
      next(err);
    }
  };
}

export function updateRegister(client: DataRegisterClient, logger: Logger, auditService: AuditService): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertCanManageRegisters(user, tenantId, 'update data register');

      const { name } = req.params;
      const request = req.body as DataRegisterUpdateRequest;
      const register = await client.update(tenantId, name, request);
      res.send(register);
      logRegisterAction(logger, 'updated', name, tenantId, user);
      recordFormAudit(auditService, logger, DataRegisterUpdatedAuditAction, () =>
        toDataRegisterAuditDetails(user, tenantId, name, {
          updatedFields: [
            ...(request.entries !== undefined ? ['entries'] : []),
            ...(request.description !== undefined ? ['description'] : []),
            ...(request.anonymousRead !== undefined ? ['anonymousRead'] : []),
          ],
          entryCount: register.entries?.length ?? 0,
          ...(request.anonymousRead !== undefined && { anonymousRead: register.anonymousRead }),
        }),
      );
    } catch (err) {
      next(err);
    }
  };
}

export function deleteRegister(client: DataRegisterClient, logger: Logger, auditService: AuditService): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = getRequiredTenantId(req);
      const user = req.user;
      assertCanManageRegisters(user, tenantId, 'delete data register');

      const { name } = req.params;
      await client.delete(tenantId, name);
      res.sendStatus(HttpStatusCodes.NO_CONTENT);
      logRegisterAction(logger, 'deleted', name, tenantId, user);
      recordFormAudit(auditService, logger, DataRegisterDeletedAuditAction, () =>
        toDataRegisterAuditDetails(user, tenantId, name),
      );
    } catch (err) {
      next(err);
    }
  };
}

const isEntry = (entry: unknown): boolean =>
  typeof entry === 'string' || (typeof entry === 'object' && entry !== null && !Array.isArray(entry));

const validateEntries = body('entries')
  .optional()
  .isArray()
  .withMessage('entries must be an array')
  .bail()
  .custom((entries: unknown[]) => entries.every(isEntry))
  .withMessage('entries must be strings or objects');

// Stored as a real boolean: configuration-service only allows anonymous reads when anonymousRead === true.
const validateAnonymousRead = body('anonymousRead')
  .optional()
  .isBoolean()
  .withMessage('anonymousRead must be a boolean')
  .toBoolean(true);

interface RegisterRouterProps {
  client: DataRegisterClient;
  logger: Logger;
  auditService: AuditService;
}

export function createRegisterRouter({ client, logger, auditService }: RegisterRouterProps): Router {
  const router = Router();

  const validateNameParam = param('name').isString().matches(REGISTER_NAME_PATTERN);

  router.get('/registers', assertAuthenticatedHandler, findRegisters(client));

  router.get(
    '/registers/:name',
    assertAuthenticatedHandler,
    createValidationHandler(validateNameParam),
    getRegister(client),
  );

  router.post(
    '/registers',
    assertAuthenticatedHandler,
    createValidationHandler(
      body('name').exists().withMessage('name is required').bail().isString().matches(REGISTER_NAME_PATTERN),
      body('description').optional().isString(),
      validateEntries,
      validateAnonymousRead,
    ),
    createRegister(client, logger, auditService),
  );

  router.patch(
    '/registers/:name',
    assertAuthenticatedHandler,
    createValidationHandler(
      validateNameParam,
      body('description').optional().isString(),
      validateEntries,
      validateAnonymousRead,
    ),
    updateRegister(client, logger, auditService),
  );

  router.delete(
    '/registers/:name',
    assertAuthenticatedHandler,
    createValidationHandler(validateNameParam),
    deleteRegister(client, logger, auditService),
  );

  return router;
}
