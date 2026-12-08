import { Request, RequestHandler, Response, Router } from 'express';
import { Logger } from 'winston';
import {
  adspId,
  AdspId,
  AuditAction,
  DomainEvent,
  ConfigurationService,
  EventService,
  isAllowedUser,
  ServiceDirectory,
  TenantService,
  TokenProvider,
  UnauthorizedUserError,
  User,
} from '@abgov/adsp-service-sdk';
import { createValidationHandler, InvalidOperationError, NotFoundError, decodeAfter } from '@core-services/core-common';
import { SubscriptionRepository } from '../repository';
import { NotificationTypeEntity, SubscriberEntity, SubscriptionEntity } from '../model';
import { mapSubscriber, mapSubscription, mapType } from './mappers';
import { NotificationConfiguration, NotificationConfigurationWriter } from '../configuration';
import {
  Channel,
  ServiceUserRoles,
  Subscriber,
  SubscriberSort,
  SubscriberSortField,
  SUBSCRIBER_SORT_FIELDS,
  SubscriptionCriteria,
} from '../types';
import {
  SubscriberOperationRequests,
  SUBSCRIBER_CHECK_CODE,
  SUBSCRIBER_SEND_VERIFY_CODE,
  SUBSCRIBER_SEND_VERIFY_CODE_WITH_LINK,
  SUBSCRIBER_VERIFY_CHANNEL,
} from './types';
import { VerifyService } from '../verify';
import { body, checkSchema, oneOf, param, query } from 'express-validator';
import {
  subscriberCreated,
  subscriberDeleted,
  subscriberUpdated,
  subscriptionDeleted,
  subscriptionSet,
} from '../events';
import {
  CONTACT_FIELDS,
  createNotificationType,
  deleteNotificationType,
  getContact,
  getNotificationTypeDefinitions,
  TYPE_DEFINITION_SOURCES,
  updateContact,
  updateNotificationType,
} from './configuration';
import {
  NotificationAuditor,
  SubscriberCreatedAuditAction,
  SubscriberDeletedAuditAction,
  SubscriberUpdatedAuditAction,
  SubscriptionCreatedAuditAction,
  SubscriptionDeletedAuditAction,
  SubscriptionUpdatedAuditAction,
  toSubscriberAuditDetails,
  toSubscriptionAuditDetails,
} from '../audit';

interface SubscriptionRouterProps {
  serviceId: AdspId;
  logger: Logger;
  subscriptionRepository: SubscriptionRepository;
  eventService: EventService;
  auditor: NotificationAuditor;
  verifyService: VerifyService;
  tenantService: TenantService;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  configurationService: ConfigurationService;
}

export const assertHasTenant: RequestHandler = (req, _res, next) => {
  if (!req.tenant) {
    next(new InvalidOperationError('Operation requires a tenant context.'));
  } else {
    next();
  }
};

export const getNotificationTypes: RequestHandler = async (req, res, next) => {
  try {
    const configuration = await req.getConfiguration<NotificationConfiguration, NotificationConfiguration>();

    const types = configuration.getNotificationTypes();
    res.send(types.map((t) => mapType(t)));
  } catch (err) {
    next(err);
  }
};

const TYPE_KEY = 'notificationType';
export const getNotificationType: RequestHandler = async (req, _res, next) => {
  try {
    const { type } = req.params;
    const configuration = await req.getConfiguration<NotificationConfiguration, NotificationConfiguration>();

    const typeEntity = configuration.getNotificationType(type);

    if (!typeEntity) {
      throw new NotFoundError('Notification Type', type);
    }
    req[TYPE_KEY] = typeEntity;
    next();
  } catch (err) {
    next(err);
  }
};

export function getTypeSubscriptions(apiId: AdspId, repository: SubscriptionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant.id;
      const type: NotificationTypeEntity = req[TYPE_KEY];
      const {
        top: topValue,
        after,
        subscriberCriteria: subscriberCriteriaValue,
        subscriptionMatch: subscriptionMatchValue,
      } = req.query;
      const top = topValue ? parseInt(topValue as string, 10) : 10;

      // Service accounts hold subscription-app, which already permits creating and updating
      // subscriptions. Reading back which of them exist for a type is less than that, and services
      // like form service need it to know whether anyone is subscribed before sending an event.
      if (
        !isAllowedUser(user, tenantId, [ServiceUserRoles.SubscriptionAdmin, ServiceUserRoles.SubscriptionApp], true)
      ) {
        throw new UnauthorizedUserError('get subscribers', user);
      }

      const criteria = {
        typeIdEquals: type.id,
        subscriberCriteria: subscriberCriteriaValue ? JSON.parse(subscriberCriteriaValue as string) : null,
        subscriptionMatch: subscriptionMatchValue ? JSON.parse(subscriptionMatchValue as string) : null,
      };

      const configuration = await req.getConfiguration<NotificationConfiguration, NotificationConfiguration>();
      const result = await repository.getSubscriptions(configuration, tenantId, top, after as string, criteria);

      res.send({
        results: result.results.map((r) => mapSubscription(apiId, r)),
        page: result.page,
      });
    } catch (err) {
      next(err);
    }
  };
}

async function addOrUpdateSubscription(
  repository: SubscriptionRepository,
  user: User,
  type: NotificationTypeEntity,
  subscriber: SubscriberEntity,
  criteria: SubscriptionCriteria | SubscriptionCriteria[]
): Promise<{ subscription: SubscriptionEntity; created: boolean }> {
  const existing = await repository.getSubscription(type, subscriber?.id);
  if (existing) {
    // If there is a pre-existing subscription, update the criteria.
    return { subscription: await existing.updateCriteria(user, criteria), created: false };
  }

  if (Array.isArray(criteria)) {
    throw new InvalidOperationError('New subscription cannot be created with an array of criteria.');
  }

  const subscription = await type.subscribe(repository, user, subscriber, {
    description: criteria?.description,
    correlationId: criteria?.correlationId,
    context: criteria?.context,
  });
  return { subscription, created: true };
}

function auditSubscriptionSet(
  auditor: NotificationAuditor,
  tenantId: AdspId,
  user: User,
  type: NotificationTypeEntity,
  subscriber: SubscriberEntity,
  created: boolean
): void {
  auditor(
    created ? SubscriptionCreatedAuditAction : SubscriptionUpdatedAuditAction,
    toSubscriptionAuditDetails(tenantId, user, type.id, subscriber.id)
  );
}

export function createTypeSubscription(
  apiId: AdspId,
  repository: SubscriptionRepository,
  eventService: EventService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = req.tenant.id;
      const user = req.user as User;
      const token = req.user?.token;
      const type: NotificationTypeEntity = req[TYPE_KEY];
      const { criteria, id, userId, addressAs, channels } = req.body;
      const subscriber: Subscriber =
        req.query.userSub === 'true'
          ? {
              tenantId,
              userId: user.id,
              addressAs: user.name,
              channels: [
                {
                  channel: Channel.email,
                  address: user.email,
                  verified: token?.email_verified || false,
                },
              ],
            }
          : {
              id,
              userId,
              addressAs,
              channels,
              tenantId,
            };

      let subscriberEntity: SubscriberEntity = null;
      if (subscriber.userId) {
        // Try to find an existing subscriber associated with the user ID.
        subscriberEntity = await repository.getSubscriber(tenantId, subscriber.userId, true);
      }

      if (subscriber.id) {
        // Try to find an existing subscriber based on existing subscriber ID.
        subscriberEntity = await repository.getSubscriber(tenantId, subscriber.id, false);
      }

      if (!subscriberEntity) {
        const { id: _id, ...newSubscriber } = subscriber;
        subscriberEntity = await SubscriberEntity.create(user, repository, newSubscriber);
        eventService.send(subscriberCreated(subscriberEntity, user));
        auditor(SubscriberCreatedAuditAction, toSubscriberAuditDetails(tenantId, user, subscriberEntity));
      }

      const { subscription, created } = await addOrUpdateSubscription(
        repository,
        user,
        type,
        subscriberEntity,
        criteria
      );
      res.send(mapSubscription(apiId, subscription));
      eventService.send(subscriptionSet(type, subscriberEntity, subscription, user));
      auditSubscriptionSet(auditor, tenantId, user, type, subscriberEntity, created);
    } catch (err) {
      next(err);
    }
  };
}

export function addOrUpdateTypeSubscription(
  apiId: AdspId,
  repository: SubscriptionRepository,
  eventService: EventService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant.id;

      const type: NotificationTypeEntity = req[TYPE_KEY];
      const { subscriber } = req.params;
      const { criteria } = req.body;

      if (!criteria) {
        throw new InvalidOperationError('criteria value must be specified.');
      }

      const subscriberEntity = await repository.getSubscriber(tenantId, subscriber, false);
      if (!subscriberEntity) {
        throw new NotFoundError('Subscriber', subscriber);
      }

      const { subscription, created } = await addOrUpdateSubscription(
        repository,
        user,
        type,
        subscriberEntity,
        criteria
      );
      res.send(mapSubscription(apiId, subscription));
      eventService.send(subscriptionSet(type, subscriberEntity, subscription, user));
      auditSubscriptionSet(auditor, tenantId, user, type, subscriberEntity, created);
    } catch (err) {
      next(err);
    }
  };
}

export function getTypeSubscription(apiId: AdspId, repository: SubscriptionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant.id;
      const type: NotificationTypeEntity = req[TYPE_KEY];
      const { subscriber } = req.params;

      if (!type.tenantId) {
        type.tenantId = user.tenantId;
      }

      if (!isAllowedUser(user, tenantId, ServiceUserRoles.SubscriptionAdmin, true)) {
        throw new UnauthorizedUserError('get subscribers', user);
      }

      const subscription = await repository.getSubscription(type, subscriber);
      if (subscription) {
        res.send(mapSubscription(apiId, subscription));
      } else {
        res.send(null);
      }
    } catch (err) {
      next(err);
    }
  };
}

export function deleteTypeSubscription(
  repository: SubscriptionRepository,
  eventService: EventService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = req.tenant.id;
      const type: NotificationTypeEntity = req[TYPE_KEY];
      const user = req.user as User;
      const { subscriber } = req.params;

      const subscriberEntity = await repository.getSubscriber(tenantId, subscriber);

      const result = subscriberEntity ? await type.unsubscribe(repository, user, subscriberEntity) : false;
      res.send({ deleted: result });
      eventService.send(subscriptionDeleted(type, subscriberEntity, user));
      if (result) {
        auditor(SubscriptionDeletedAuditAction, toSubscriptionAuditDetails(tenantId, user, type.id, subscriberEntity.id));
      }
    } catch (err) {
      next(err);
    }
  };
}

export function deleteTypeSubscriptionCriteria(
  repository: SubscriptionRepository,
  eventService: EventService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const type: NotificationTypeEntity = req[TYPE_KEY];
      const user = req.user as User;
      const { subscriber } = req.params;
      const { criteria: criteriaValue } = req.query;
      const criteria: SubscriptionCriteria = criteriaValue ? JSON.parse(criteriaValue as string) : null;

      let result = false,
        deletedSubscription = false;
      const subscription = await repository.getSubscription(type, subscriber);
      if (subscription) {
        [result, deletedSubscription] = await subscription.deleteCriteria(user, criteria);
      }

      res.send({ deleted: result });
      if (result) {
        // If the subscription was deleted (because all criteria are gone), then signal the appropriate event.
        if (deletedSubscription) {
          eventService.send(subscriptionDeleted(type, subscription.subscriber, user));
        } else {
          eventService.send(subscriptionSet(type, subscription.subscriber, subscription, user));
        }
        auditor(
          deletedSubscription ? SubscriptionDeletedAuditAction : SubscriptionUpdatedAuditAction,
          toSubscriptionAuditDetails(subscription.tenantId, user, type.id, subscriber)
        );
      }
    } catch (err) {
      next(err);
    }
  };
}

export function getSubscribers(apiId: AdspId, repository: SubscriptionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenantId = req.tenant.id;
      const user = req.user;
      const { top: topValue, after, email, sms, name, search, sortBy, sortDirection } = req.query;
      const top = topValue ? parseInt(topValue as string, 10) : 10;

      if (!isAllowedUser(user, tenantId, ServiceUserRoles.SubscriptionAdmin, true)) {
        throw new UnauthorizedUserError('get subscribers', user);
      }
      const criteria = {
        tenantIdEquals: tenantId,
        name: name as string | undefined,
        email: email as string | undefined,
        sms: sms as string | undefined,
        search: search as string | undefined,
      };

      const sort: SubscriberSort = sortBy
        ? { field: sortBy as SubscriberSortField, direction: sortDirection === 'desc' ? 'desc' : 'asc' }
        : undefined;

      const result = await repository.findSubscribers(top, after as string, criteria, sort);
      res.send({
        results: result.results.map((r) => mapSubscriber(apiId, r)),
        page: result.page,
      });
    } catch (err) {
      next(err);
    }
  };
}

export function createSubscriber(
  apiId: AdspId,
  repository: SubscriptionRepository,
  eventService: EventService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const token = req.user?.token;
      const tenantId = req.tenant.id;
      // Omit the id field from the request body.
      const { userId, addressAs, channels } = req.body;

      const subscriber: Subscriber =
        req.query.userSub === 'true'
          ? {
              tenantId,
              userId: user.id,
              addressAs: user.name,
              channels: [
                {
                  channel: Channel.email,
                  address: user.email,
                  verified: token?.email_verified || false,
                },
              ],
            }
          : {
              tenantId,
              userId,
              addressAs,
              channels,
            };

      let event: DomainEvent;
      let auditAction: AuditAction;
      let entity = subscriber.userId ? await repository.getSubscriber(tenantId, subscriber.userId, true) : null;
      if (entity) {
        entity = await entity.update(user, subscriber);
        event = subscriberUpdated(entity, subscriber, user);
        auditAction = SubscriberUpdatedAuditAction;
      } else {
        entity = await SubscriberEntity.create(user, repository, subscriber);
        event = subscriberCreated(entity, user);
        auditAction = SubscriberCreatedAuditAction;
      }

      res.send(mapSubscriber(apiId, entity));
      if (event) {
        eventService.send(event);
      }
      auditor(auditAction, toSubscriberAuditDetails(tenantId, user, entity));
    } catch (err) {
      next(err);
    }
  };
}

const SUBSCRIBER_KEY = 'subscriber';
// additionalRoles lets other roles load the subscriber when the next handler applies its own access check.
export function getSubscriber(
  repository: SubscriptionRepository,
  additionalRoles: ServiceUserRoles[] = []
): RequestHandler {
  return async (req, _res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const { subscriber } = req.params;

      const entity = await repository.getSubscriber(tenantId, subscriber);
      if (!entity) {
        throw new NotFoundError('Subscriber', subscriber);
      }

      const hasAdditionalRole = additionalRoles.length > 0 && isAllowedUser(user, tenantId, additionalRoles, true);
      if (!entity.canUpdate(user) && !hasAdditionalRole) {
        throw new UnauthorizedUserError('access subscriber', user);
      }

      req[SUBSCRIBER_KEY] = entity;

      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getSubscriberByUserId(repository: SubscriptionRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant.id;

      const entity = await repository.getSubscriber(tenantId, user.id, true);
      if (!entity) {
        throw new NotFoundError('Subscriber', user.id);
      }

      if (!entity.canUpdate(user)) {
        throw new UnauthorizedUserError('access subscriber', user);
      }

      req[SUBSCRIBER_KEY] = entity;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getSubscriberForUser(repository: SubscriptionRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant.id;
      const { userId } = req.query as { userId: string };

      const entity = await repository.getSubscriber(tenantId, userId, true);
      if (!entity) {
        throw new NotFoundError('Subscriber', userId);
      }

      if (!entity.canUpdate(user)) {
        throw new UnauthorizedUserError('access subscriber', user);
      }

      req[SUBSCRIBER_KEY] = entity;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function updateSubscriber(apiId: AdspId, eventService: EventService, auditor: NotificationAuditor): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { addressAs, channels } = req.body;
      const subscriber: SubscriberEntity = req[SUBSCRIBER_KEY];

      const updated = await subscriber.update(user, { addressAs, channels });
      res.send(mapSubscriber(apiId, updated));
      eventService.send(subscriberUpdated(subscriber, { addressAs, channels }, user));
      auditor(SubscriberUpdatedAuditAction, toSubscriberAuditDetails(updated.tenantId, user, updated));
    } catch (err) {
      next(err);
    }
  };
}

export function subscriberOperations(
  eventService: EventService,
  verifyService: VerifyService,
  auditor: NotificationAuditor
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const request: SubscriberOperationRequests = req.body;
      const subscriber: SubscriberEntity = req[SUBSCRIBER_KEY];

      let event: DomainEvent;
      let result = null;
      switch (request.operation) {
        case SUBSCRIBER_SEND_VERIFY_CODE:
          await subscriber.sendVerifyCode(verifyService, user, request.channel, request.address, request.reason);
          result = { sent: true };
          break;
        case SUBSCRIBER_SEND_VERIFY_CODE_WITH_LINK:
          await subscriber.sendVerifyCodeWithLink(
            verifyService,
            user,
            request.channel,
            request.address,
            request.reason,
            request.expireIn,
            request.verificationLink
          );
          result = { sent: true };
          break;
        case SUBSCRIBER_CHECK_CODE: {
          const verified = await subscriber.checkVerifyCode(
            verifyService,
            user,
            request.channel,
            request.address,
            request.code
          );

          result = { verified };

          break;
        }
        case SUBSCRIBER_VERIFY_CHANNEL: {
          const verified = await subscriber.checkVerifyCode(
            verifyService,
            user,
            request.channel,
            request.address,
            request.code,
            true
          );

          result = { verified };
          event = subscriberUpdated(subscriber, { channels: subscriber.channels }, user);
          break;
        }
        default:
          throw new InvalidOperationError('Requested subscriber operation not recognized.');
      }

      res.send(result);
      if (event) {
        eventService.send(event);
      }
      if (request.operation === SUBSCRIBER_VERIFY_CHANNEL && result?.verified) {
        auditor(SubscriberUpdatedAuditAction, toSubscriberAuditDetails(subscriber.tenantId, user, subscriber));
      }
    } catch (err) {
      next(err);
    }
  };
}

export function deleteSubscriber(eventService: EventService, auditor: NotificationAuditor): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const subscriber: SubscriberEntity = req[SUBSCRIBER_KEY];

      const deleted = await subscriber.delete(user);
      res.send({ deleted });
      eventService.send(subscriberDeleted(subscriber, user));
      if (deleted) {
        auditor(SubscriberDeletedAuditAction, toSubscriberAuditDetails(subscriber.tenantId, user, subscriber));
      }
    } catch (err) {
      next(err);
    }
  };
}

export function getSubscriberSubscriptions(apiId: AdspId, repository: SubscriptionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const tenantId = req.tenant?.id;
      const subscriber: SubscriberEntity = req[SUBSCRIBER_KEY];
      const { top: topValue, after } = req.query;
      const top = topValue ? parseInt(topValue as string, 10) : 10;

      if (!subscriber.canUpdate(user)) {
        throw new UnauthorizedUserError('access subscribers subscriptions', user);
      }

      const configuration = await req.getConfiguration<NotificationConfiguration, NotificationConfiguration>();
      const result = await repository.getSubscriptions(configuration, tenantId, top, after as string, {
        subscriberIdEquals: subscriber.id,
      });

      res.send({
        results: result.results.map((r) => {
          const { subscriber: _subscriber, ...subscription } = mapSubscription(apiId, r, true);

          return subscription;
        }),
        page: result.page,
      });
    } catch (err) {
      next(err);
    }
  };
}

export function getSubscriberDetails(apiId: AdspId, repository: SubscriptionRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const subscriber: SubscriberEntity = req[SUBSCRIBER_KEY];
      const tenantId = req.tenant?.id || subscriber.tenantId;
      const { includeSubscriptions } = req.query;

      let subscriberDetails = mapSubscriber(apiId, subscriber);
      if (includeSubscriptions === 'true') {
        // Note that explicit tenantId is necessary here because there is sometimes no request tenant context
        // and we're using the subscriber tenant Id.
        const configuration = await req.getConfiguration<NotificationConfiguration, NotificationConfiguration>(tenantId);
        const { results } = await repository.getSubscriptions(configuration, tenantId, 0, undefined, {
          subscriberIdEquals: subscriber.id,
        });

        const subscriberSubscriptions = results.map((r) => {
          const { subscriber: _subscriber, ...subscription } = mapSubscription(apiId, r, true);

          return subscription;
        });

        subscriberDetails = {
          ...subscriberDetails,
          subscriptions: subscriberSubscriptions,
        };
      }

      res.send(subscriberDetails);
    } catch (err) {
      next(err);
    }
  };
}

export const getSubscriptionChannels = (repository: SubscriptionRepository): RequestHandler => {
  return async (req, res, next) => {
    try {
      const { subscriber } = req.params;
      const notification = req[TYPE_KEY] as NotificationTypeEntity;
      const subscription = await repository.getSubscription(notification, subscriber);
      if (!subscription) {
        throw new NotFoundError('Subscription', `${notification.id}:${subscriber}`);
      }
      const channels = await subscription.getSubscriberChannels(notification);
      res.json(channels);
    } catch (err) {
      next(err);
    }
  };
};

export const createSubscriptionRouter = ({
  serviceId,
  subscriptionRepository,
  eventService,
  auditor,
  verifyService,
  directory,
  tokenProvider,
  configurationService,
}: SubscriptionRouterProps): Router => {
  const apiId = adspId`${serviceId}:v1`;
  const subscriptionRouter = Router();
  const configurationWriter = new NotificationConfigurationWriter(
    serviceId,
    directory,
    tokenProvider,
    configurationService,
  );

  const validateTypeHandler = createValidationHandler(param('type').isString().isLength({ min: 1, max: 50 }));
  const validateSubscriberHandler = createValidationHandler(param('subscriber').isMongoId());
  const validateTypeAndSubscriberHandler = createValidationHandler(
    param('type').isString().isLength({ min: 1, max: 50 }),
    param('subscriber').isMongoId()
  );

  subscriptionRouter.get(
    '/types',
    createValidationHandler(query('source').optional().isIn(TYPE_DEFINITION_SOURCES)),
    getNotificationTypeDefinitions,
    getNotificationTypes
  );
  subscriptionRouter.post(
    '/types',
    assertHasTenant,
    createValidationHandler(body('id').isString()),
    createNotificationType(configurationWriter, auditor)
  );
  subscriptionRouter.get(
    '/types/:type',
    validateTypeHandler,
    getNotificationType,
    async (req: Request, res: Response) => res.send(mapType(req[TYPE_KEY]))
  );
  subscriptionRouter.patch(
    '/types/:type',
    assertHasTenant,
    validateTypeHandler,
    updateNotificationType(configurationWriter, auditor)
  );
  subscriptionRouter.delete(
    '/types/:type',
    assertHasTenant,
    validateTypeHandler,
    deleteNotificationType(configurationWriter, auditor)
  );

  subscriptionRouter.get('/contact', assertHasTenant, getContact);
  subscriptionRouter.patch(
    '/contact',
    assertHasTenant,
    createValidationHandler(
      ...CONTACT_FIELDS.map((field) => body(field).optional().isString()),
      body('contactEmail').optional({ checkFalsy: true }).isEmail(),
      body('fromEmail').optional().isString(),
      body('fromEmail').optional({ checkFalsy: true }).isEmail()
    ),
    updateContact(configurationWriter)
  );

  subscriptionRouter.get(
    '/types/:type/subscriptions',
    assertHasTenant,
    validateTypeHandler,
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        }),
      query('subscriberCriteria').optional().isJSON(),
      query('subscriptionMatch').optional().isJSON()
    ),
    getNotificationType,
    getTypeSubscriptions(apiId, subscriptionRepository)
  );
  subscriptionRouter.post(
    '/types/:type/subscriptions',
    assertHasTenant,
    validateTypeHandler,
    createValidationHandler(
      query('userSub').optional().isBoolean(),
      ...checkSchema(
        {
          id: { optional: true, isMongoId: true },
          userId: { optional: true, isString: true },
          addressAs: { optional: true, isString: true },
          channels: { optional: true, isArray: true },
          criteria: { optional: true, isObject: true },
        },
        ['body']
      )
    ),
    getNotificationType,
    createTypeSubscription(apiId, subscriptionRepository, eventService, auditor)
  );

  subscriptionRouter.post(
    '/types/:type/subscriptions/:subscriber',
    assertHasTenant,
    validateTypeAndSubscriberHandler,
    createValidationHandler(
      oneOf([
        [
          body('criteria').isArray({ min: 1, max: 200 }),
          body('criteria.*.description').optional().isString(),
          body('criteria.*.correlationId').optional().isString(),
          body('criteria.*.context').optional().isObject(),
        ],
        [
          body('criteria').isObject(),
          body('criteria.description').optional().isString(),
          body('criteria.correlationId').optional().isString(),
          body('criteria.context').optional().isObject(),
        ],
      ])
    ),
    getNotificationType,
    addOrUpdateTypeSubscription(apiId, subscriptionRepository, eventService, auditor)
  );

  subscriptionRouter.delete(
    '/types/:type/subscriptions/:subscriber/criteria',
    assertHasTenant,
    validateTypeAndSubscriberHandler,
    getNotificationType,
    deleteTypeSubscriptionCriteria(subscriptionRepository, eventService, auditor)
  );

  subscriptionRouter.get(
    '/types/:type/subscriptions/:subscriber',
    assertHasTenant,
    validateTypeAndSubscriberHandler,
    getNotificationType,
    getTypeSubscription(apiId, subscriptionRepository)
  );

  subscriptionRouter.delete(
    '/types/:type/subscriptions/:subscriber',
    assertHasTenant,
    validateTypeAndSubscriberHandler,
    getNotificationType,
    deleteTypeSubscription(subscriptionRepository, eventService, auditor)
  );

  subscriptionRouter.get(
    '/subscribers',
    assertHasTenant,
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        }),
      query('search').optional().isString(),
      query('sortBy').optional().isIn(SUBSCRIBER_SORT_FIELDS),
      query('sortDirection').optional().isIn(['asc', 'desc'])
    ),
    getSubscribers(apiId, subscriptionRepository)
  );
  subscriptionRouter.post('/subscribers', assertHasTenant, createSubscriber(apiId, subscriptionRepository, eventService, auditor));

  subscriptionRouter.get(
    '/subscribers/my-subscriber',
    assertHasTenant,
    getSubscriberByUserId(subscriptionRepository),
    getSubscriberDetails(apiId, subscriptionRepository)
  );

  subscriptionRouter.get(
    '/subscribers/for-user',
    assertHasTenant,
    createValidationHandler(query('userId').isString()),
    getSubscriberForUser(subscriptionRepository),
    getSubscriberDetails(apiId, subscriptionRepository)
  );

  subscriptionRouter.get(
    '/subscribers/:subscriber',
    validateSubscriberHandler,
    getSubscriber(subscriptionRepository),
    getSubscriberDetails(apiId, subscriptionRepository)
  );

  subscriptionRouter.patch(
    '/subscribers/:subscriber',
    validateSubscriberHandler,
    createValidationHandler(
      ...checkSchema(
        {
          addressAs: { optional: true, isString: true },
          channels: { optional: true, isArray: true },
        },
        ['body']
      )
    ),
    getSubscriber(subscriptionRepository),
    updateSubscriber(apiId, eventService, auditor)
  );
  subscriptionRouter.post(
    '/subscribers/:subscriber',
    validateSubscriberHandler,
    createValidationHandler(
      ...checkSchema(
        {
          operation: { isString: true },
          channel: { optional: true, isString: true },
          address: { optional: true, isString: true },
          code: { optional: true, isString: true },
          reason: { optional: true, isString: true },
          verificationLink: { optional: true, isString: true },
        },
        ['body']
      )
    ),
    getSubscriber(subscriptionRepository, [ServiceUserRoles.CodeSender]),
    subscriberOperations(eventService, verifyService, auditor)
  );
  subscriptionRouter.delete(
    '/subscribers/:subscriber',
    validateSubscriberHandler,
    getSubscriber(subscriptionRepository),
    deleteSubscriber(eventService, auditor)
  );

  subscriptionRouter.get(
    '/subscribers/:subscriber/subscriptions',
    validateSubscriberHandler,
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        })
    ),
    getSubscriber(subscriptionRepository),
    getSubscriberSubscriptions(apiId, subscriptionRepository)
  );

  subscriptionRouter.get(
    '/subscribers/:subscriber/types/:type/channels',
    validateSubscriberHandler,
    validateTypeHandler,
    getSubscriber(subscriptionRepository),
    getNotificationType,
    getSubscriptionChannels(subscriptionRepository)
  );

  return subscriptionRouter;
};
