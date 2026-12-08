import { assertAuthenticatedHandler, createValidationHandler, InvalidOperationError } from '@core-services/core-common';
import { RequestHandler, Router } from 'express';
import { checkSchema } from 'express-validator';
import { Logger } from 'winston';
import { NamespaceEntity } from '../model';
import {
  AdspId,
  isAllowedUser,
  ServiceDirectory,
  startBenchmark,
  TokenProvider,
  UnauthorizedUserError,
  User,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import { DomainEventService } from '../service';
import { classifyRejection, createSubmissionFailureRecorder, EventMetrics } from '../metrics';
import { EventServiceRoles, EventServiceValueRoles } from '../role';
import { countEvents } from '../valueServiceClient';

interface EventRouterProps {
  logger: Logger;
  eventService: DomainEventService;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  metrics: EventMetrics;
}
const assertUserCanReadValue = (user: User, tenantId: AdspId, operation: string) => {
  if (!isAllowedUser(user, tenantId, [EventServiceRoles.reader, EventServiceValueRoles.Reader], true)) {
    throw new UnauthorizedUserError(operation, user);
  }
};

export const assertUserCanSend: RequestHandler = async (req, _res, next) => {
  try {
    const user = req.user;

    if (!user?.roles?.includes(EventServiceRoles.sender)) {
      throw new UnauthorizedUserError('send event', user);
    }

    const { tenantId: tenantIdValue } = req.body;
    if (tenantIdValue !== undefined && tenantIdValue !== null && typeof tenantIdValue !== 'string') {
      throw new InvalidOperationError('tenantId must be a string.');
    }

    // This handler is legacy code that expects tenant information in the request body.
    // However, the service also applies the SDK tenant handler which populates based on query param.
    if (!req.tenant) {
      // Use specified tenantId or the user's tenantId.
      const tenantId = tenantIdValue ? AdspId.parse(tenantIdValue) : user.tenantId;
      if (!tenantId) {
        throw new InvalidOperationError('Cannot send event without tenant context.');
      }

      // If tenant is explicity specified, then either the user must be a core user or it must match user tenant.
      if (!user.isCore && tenantId.toString() !== user.tenantId?.toString()) {
        throw new UnauthorizedUserError('send tenant event.', user);
      }
      req.tenant = { id: tenantId, name: null, realm: null };
    } else if (!user.isCore && tenantIdValue) {
      if (AdspId.parse(tenantIdValue).toString() !== req.tenant.id.toString()) {
        throw new UnauthorizedUserError('send event for another tenant', user);
      }
    }

    next();
  } catch (err) {
    next(err);
  }
};

export const sendEvent =
  (logger: Logger, eventService: DomainEventService, metrics: EventMetrics): RequestHandler =>
  async (req, res, next) => {
    const user = req.user;
    const tenantId = req.tenant.id;
    const { namespace, name, timestamp: timeValue } = req.body;
    let stage: 'validating' | 'sending' | 'sent' = 'validating';

    try {
      const namespaces = await req.getConfiguration<Record<string, NamespaceEntity>, Record<string, NamespaceEntity>>(
        tenantId,
      );

      logger.debug(`Processing sent event: ${namespace}:${name}...`);
      const end = startBenchmark(req, 'operation-handler-time');

      if (!namespace || !name) {
        throw new InvalidOperationError('Event must include namespace and name of the event.');
      }

      if (!timeValue) {
        throw new InvalidOperationError(
          'Event must include a timestamp representing the time when the event occurred.',
        );
      }
      const timestamp = new Date(timeValue);

      // If the namespace or definition doesn't exist, then we treat it as an ad hoc event and skip validation.
      const entity: NamespaceEntity = namespaces[namespace];
      const definition = entity?.definitions[name];

      const event = { ...req.body, timestamp, tenantId };
      if (definition) {
        definition.validate(event);
      }
      stage = 'sending';
      await eventService.send(event);
      stage = 'sent';
      metrics.recordEventIssued(tenantId, definition);

      end();
      res.sendStatus(200);

      logger.info(`Event ${namespace}:${name} sent by ${formatUserForLog(user)}.`, {
        context: 'event-router',
        tenantId: tenantId.toString(),
        user: formatUserForLog(user),
      });
    } catch (err) {
      // An error after the event was sent is not a failed submission; the event is already counted as issued.
      if (stage !== 'sent') {
        metrics.recordSubmissionFailed(tenantId, stage === 'sending' ? 'send_error' : classifyRejection(err));
      }
      logger.warn(
        `Error encountered for event ${namespace}:${name} sent by ${formatUserForLog(user)}. ${err}`,
        {
          context: 'event-router',
          tenantId: tenantId.toString(),
          user: formatUserForLog(user),
        },
      );
      next(err);
    }
  };

export function countEventLogEvents(
  logger: Logger,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): RequestHandler {
  return async (req, res, next) => {
    const user = req.user;
    const tenant = req.tenant;
    const {
      namespace,
      name,
      timestampMin: timestampMinValue,
      timestampMax: timestampMaxValue,
      correlationId,
      context: contextValue,
    } = req.query;

    try {
      if (!tenant) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      // Need to be backwards compatable with Value service reader role as well as the new role
      // if the records already exist.
      assertUserCanReadValue(user, tenant.id, 'count events');

      const end = startBenchmark(req, 'operation-handler-time');

      const count = await countEvents(directory, tokenProvider, tenant.id, {
        ...(namespace ? { namespace: namespace as string } : {}),
        ...(name ? { name: name as string } : {}),
        timestampMin: timestampMinValue ? new Date(timestampMinValue as string) : null,
        timestampMax: timestampMaxValue ? new Date(timestampMaxValue as string) : null,
        correlationId: correlationId as string,
        context: contextValue ? JSON.parse(contextValue as string) : null,
      });

      end();
      res.send({ count });
    } catch (err) {
      next(err);
    }
  };
}

export const createEventRouter = ({
  logger,
  eventService,
  directory,
  tokenProvider,
  metrics,
}: EventRouterProps): Router => {
  const eventRouter = Router();

  eventRouter.get(
    '/events/count',
    assertAuthenticatedHandler,
    createValidationHandler(
      ...checkSchema(
        {
          namespace: {
            optional: true,
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          name: {
            optional: true,
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          timestampMin: {
            optional: true,
            isISO8601: true,
          },
          timestampMax: {
            optional: true,
            isISO8601: true,
          },
          correlationId: {
            optional: true,
            isString: true,
          },
          context: {
            optional: true,
            isString: true,
            custom: {
              options: (value: string) => {
                const parsed = JSON.parse(value);
                if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                  throw new Error('Context must be a JSON object.');
                }
                return true;
              },
            },
          },
        },
        ['query'],
      ),
    ),
    countEventLogEvents(logger, directory, tokenProvider),
  );

  eventRouter.post(
    '/events',
    assertAuthenticatedHandler,
    assertUserCanSend,
    createValidationHandler(
      ...checkSchema(
        {
          namespace: {
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          name: {
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          timestamp: {
            isISO8601: true,
          },
          correlationId: {
            optional: { options: { nullable: true } },
            isString: true,
          },
          context: {
            optional: { options: { nullable: true } },
            isObject: true,
          },
          payload: {
            isObject: true,
          },
        },
        ['body'],
      ),
    ),
    createSubmissionFailureRecorder(metrics),
    sendEvent(logger, eventService, metrics),
  );

  return eventRouter;
};
