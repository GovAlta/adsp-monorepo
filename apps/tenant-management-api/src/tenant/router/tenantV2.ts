import {
  AdspId,
  adspId,
  AuditService,
  EventService,
  GoAError,
  UnauthorizedUserError,
  User,
} from '@abgov/adsp-service-sdk';
import {
  assertAuthenticatedHandler,
  createValidationHandler,
  InvalidOperationError,
  New,
  NotFoundError,
  UnauthorizedError,
} from '@core-services/core-common';
import { RequestHandler, Router } from 'express';
import { checkSchema } from 'express-validator';
import { v4 as uuidv4 } from 'uuid';
import { Logger } from 'winston';
import { requireCoreUser, requireTenantServiceAdmin } from '../../middleware/authentication';
import {
  TenantArchivedAuditAction,
  TenantCreatedAuditAction,
  TenantDeletedAuditAction,
  TenantRestoredAuditAction,
  TenantUpdatedAuditAction,
  toTenantAuditDetails,
  toTenantCreatedAuditDetails,
} from '../audit';
import { tenantArchived, tenantCreated, tenantDeleted, tenantNameUpdated, tenantRestored } from '../events';
import { TenantDeletionRegistry } from '../deletionRegistry';
import { TenantDeletionStatus } from '../models/deletionRecord';
import { Tenant, TenantEntity, TenantStatus } from '../models';
import { TenantRepository } from '../repository';
import { TenantServiceRoles } from '../roles';
import { RealmService } from '../services/realm';
import { ProvisioningTracker } from '../provisioning';
import {
  MembershipReader,
  ServiceClient,
  TenantCriteria,
  TenantMetricsProvisioner,
  WorkspaceClientRegistrar,
} from '../types';
import { mapDeletionRecord, mapTenant } from './mappers';
import { getMemberships } from './memberships';
import { DEFAULT_CREATION_LIMIT_PER_USER, getCreationAllowance, validateCreationLimit } from './creationLimit';
import { normalizeTenantName, validateName } from './utils';
import { registerWorkspaceClients } from './workspaceRegistrations';
import { rateLimit } from 'express-rate-limit';

interface TenantRouterProps {
  logger: Logger;
  tenantRepository: TenantRepository;
  realmService: RealmService;
  eventService: EventService;
  auditService: AuditService;
  provisioning?: ProvisioningTracker;
  membershipReader?: MembershipReader;
  membershipCacheSkipClients?: string[];
  creationLimitPerUser?: number;
  workspaceRegistrar?: WorkspaceClientRegistrar;
  tenantMetrics?: TenantMetricsProvisioner;
  deletionRegistry?: TenantDeletionRegistry;
}

const LOG_CONTEXT = { context: 'TenantRouter' };

// Rejected requests are expected, so they are logged as warnings to keep real failures visible.
function logFailure(logger: Logger, message: string, err: unknown): void {
  const statusCode = err instanceof GoAError ? err.extra?.statusCode : undefined;
  if (statusCode >= 400 && statusCode < 500) {
    logger.warn(message, LOG_CONTEXT);
  } else {
    logger.error(message, LOG_CONTEXT);
  }
}

const rateLimitHandler = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

const TENANT_STATUSES: TenantStatus[] = ['provisioning', 'active', 'archived'];
const DELETION_STATUSES: TenantDeletionStatus[] = ['soft-deleted', 'purged'];

/**
 * Parses a comma-separated status filter, trimming values and dropping duplicates.
 * A repeated query parameter arrives as an array and is rejected along with empty and unknown values.
 */
export function parseStatusFilter(value: unknown): TenantStatus[] {
  if (typeof value !== 'string') {
    throw new Error('Status must be a single comma-separated list of statuses.');
  }

  const statuses = value.split(',').map((status) => status.trim());
  const invalid = statuses.find((status) => !TENANT_STATUSES.includes(status as TenantStatus));
  if (invalid !== undefined) {
    throw new Error(`Status '${invalid}' is not one of: ${TENANT_STATUSES.join(', ')}.`);
  }

  return [...new Set(statuses as TenantStatus[])];
}

export function getTenants(logger: Logger, repository: TenantRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { name, realm, adminEmail, status } = req.query;
      const criteria: TenantCriteria = {};
      if (name) {
        criteria.nameEquals = `${name}`;
      }

      if (realm) {
        criteria.realmEquals = `${realm}`;
      }

      if (adminEmail) {
        criteria.adminEmailEquals = `${adminEmail}`;
      }

      const isServiceAdmin = !!user?.isCore && !!user.roles?.includes(TenantServiceRoles.TenantServiceAdmin);
      if (status !== undefined) {
        if (!isServiceAdmin) {
          throw new UnauthorizedError('tenant-service-admin role needed!');
        }
        criteria.statusIn = parseStatusFilter(status);
      } else if (!isServiceAdmin) {
        // A core tenant-service-admin finds tenants of every status when no status filter is given.
        criteria.activeOnly = true;
      }

      if (user?.tenantId) {
        criteria.idEquals = user.tenantId.resource.replace('/tenants/', '');
      }

      // For anonymous users, the supported operation is a query including name OR realm id criteria.
      if (!user && !criteria.nameEquals && !criteria.nameEquals && !criteria.realmEquals) {
        throw new UnauthorizedError('Request must include realm id or name criteria.');
      }

      // FIXME: accessing a non-injected dependency makes this hard to test
      const tenants = await repository.find(criteria);

      res.send({
        results: tenants.map((tenant) => mapTenant(tenant, !user)),
        page: {
          size: tenants.length,
        },
      });
    } catch (err) {
      logger.error(`Failed to get tenants with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

export function getTenant(logger: Logger, repository: TenantRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { id } = req.params;

      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/${id}`;
      // Respond 404 rather than 403 so tenant users can't confirm that another tenant's ID exists.
      if (!user.isCore && user.tenantId?.toString() !== tenantId.toString()) {
        throw new NotFoundError('tenant', id);
      }

      const tenant = await repository.get(id);
      if (!tenant || (tenant.status === 'archived' && !user.isCore)) {
        throw new NotFoundError('tenant', id);
      }

      res.send(mapTenant(tenant));
    } catch (err) {
      logger.error(`Failed to get tenant with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

export function updateTenantName(
  logger: Logger,
  repository: TenantRepository,
  eventService: EventService,
  auditService: AuditService,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { id } = req.params;
      const name = normalizeTenantName(req.body.name);

      const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/${id}`;
      if (!user.isCore && user.tenantId.toString() !== tenantId.toString()) {
        throw new UnauthorizedUserError('get tenant', user);
      }

      const tenant = await repository.get(id);

      if (!tenant) {
        throw new NotFoundError('tenant', id);
      }
      await validateName(logger, repository, name, tenant.id);

      const previousName = tenant.name;
      tenant.name = name;
      const newTenant = await repository.save(tenant);

      if (newTenant) {
        // Map the entity first: spreading the TenantEntity would copy its repository into the event payload.
        const updated = mapTenant(newTenant);
        eventService.send(tenantNameUpdated(user, { ...updated, id: AdspId.parse(updated.id) }));
        void auditService.record(
          TenantUpdatedAuditAction,
          toTenantAuditDetails(user, mapTenant(tenant), {
            changeSet: { before: { name: previousName }, after: { name } },
          }),
        );
      }

      res.send(mapTenant(tenant));
    } catch (err) {
      logger.error(`Failed to update tenant name with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

export interface TenantRemovalResult {
  deletedRealm: boolean;
  deletedTenant: boolean;
  success: boolean;
}

/**
 * Deletes the tenant realm and record, auditing the deletion.
 *
 * The audit service resolves the tenant of each event, so the deletion is recorded before the tenant is removed;
 * a follow-up failure or error event is recorded if the removal does not fully succeed. The record is kept while
 * the realm remains, so the removal can be tried again; without it, nothing would point at the realm.
 */
export async function removeTenant(
  entity: TenantEntity,
  user: User,
  realmService: RealmService,
  auditService: AuditService,
  logger: Logger,
): Promise<TenantRemovalResult> {
  const tenant = mapTenant(entity);
  await auditService.record(TenantDeletedAuditAction, toTenantAuditDetails(user, tenant));
  logger.info(`Removing tenant '${entity.name}' with realm '${entity.realm}'...`, LOG_CONTEXT);

  let deletedRealm: boolean;
  let deletedTenant: boolean;
  try {
    deletedRealm = await realmService.deleteRealm(entity);
    deletedTenant = deletedRealm ? await entity.delete() : false;
  } catch (err) {
    logger.error(
      `Failed to remove tenant '${entity.name}' with realm '${entity.realm}' (deletedRealm: ${!!deletedRealm}): ${err.message}`,
      LOG_CONTEXT,
    );
    void auditService.record(
      TenantDeletedAuditAction,
      toTenantAuditDetails(user, tenant, {
        status: 'error',
        metadata: { error: err.message },
      }),
    );
    throw err;
  }

  const success = !!(deletedRealm && deletedTenant);
  if (success) {
    logger.info(`Removed tenant '${entity.name}' with realm '${entity.realm}'.`, LOG_CONTEXT);
  } else {
    logger.error(
      `Tenant '${entity.name}' with realm '${entity.realm}' was only partly removed ` +
        `(deletedRealm: ${!!deletedRealm}, deletedTenant: ${!!deletedTenant}); the tenant record is kept.`,
      LOG_CONTEXT,
    );
    void auditService.record(
      TenantDeletedAuditAction,
      toTenantAuditDetails(user, tenant, {
        status: 'failure',
        metadata: { deletedRealm: !!deletedRealm, deletedTenant: !!deletedTenant },
      }),
    );
  }

  return { deletedRealm, deletedTenant, success };
}

/**
 * Archives the tenant by disabling its realm and marking the record.
 * Archiving an archived tenant has no effect.
 */
export async function archiveTenant(
  entity: TenantEntity,
  user: User,
  realmService: RealmService,
  eventService: EventService,
  auditService: AuditService,
  logger: Logger,
  deletionRegistry?: TenantDeletionRegistry,
): Promise<TenantEntity> {
  if (entity.status === 'archived') {
    return entity;
  }

  if (entity.status === 'provisioning') {
    throw new InvalidOperationError('Tenant cannot be archived while it is being provisioned.');
  }

  logger.info(`Archiving tenant '${entity.name}' with realm '${entity.realm}'...`, LOG_CONTEXT);
  try {
    await realmService.disableRealm(entity);
  } catch (err) {
    logger.error(
      `Failed to archive tenant '${entity.name}' at step 'disable realm': ${err.message}. ` +
        `Realm '${entity.realm}' may be disabled while the tenant is not archived.`,
      LOG_CONTEXT,
    );
    throw err;
  }

  entity.archive();
  let archived: TenantEntity;
  try {
    archived = await entity.save();
  } catch (err) {
    logger.error(
      `Failed to archive tenant '${entity.name}' at step 'save tenant': ${err.message}. ` +
        `Realm '${entity.realm}' is disabled while the tenant is not archived.`,
      LOG_CONTEXT,
    );
    throw err;
  }

  const tenant = mapTenant(archived);
  eventService.send(tenantArchived(user, { ...tenant, id: AdspId.parse(tenant.id) }));
  void auditService.record(TenantArchivedAuditAction, toTenantAuditDetails(user, tenant));
  await deletionRegistry?.recordArchived(archived, user);
  logger.info(`Archived tenant '${entity.name}' with realm '${entity.realm}'.`, LOG_CONTEXT);

  return archived;
}

export function deleteTenant(
  logger: Logger,
  realmService: RealmService,
  repository: TenantRepository,
  eventService: EventService,
  auditService: AuditService,
  deletionRegistry?: TenantDeletionRegistry,
): RequestHandler {
  return async (req, res, next) => {
    const { id } = req.params;
    const purge = req.query.purge === 'true';
    try {
      if (purge && !req.user.roles.includes(TenantServiceRoles.TenantPurge)) {
        throw new UnauthorizedUserError('purge tenant', req.user);
      }

      const entity = await repository.get(id);
      if (!entity) {
        throw new NotFoundError('tenant', id);
      }

      if (!purge) {
        const archived = await archiveTenant(
          entity,
          req.user,
          realmService,
          eventService,
          auditService,
          logger,
          deletionRegistry,
        );
        res.send(mapTenant(archived));
        return;
      }

      // Another level of check to ensure the user executing the delete is sure they want to delete permanently.
      // Also archiving enforces adding audits and events to the audit and event services
      // for troubleshooting and auditing purposes.
      if (entity.status !== 'archived') {
        throw new InvalidOperationError('Tenant must be archived before it can be purged.');
      }

      const tenant = mapTenant(entity);
      const { deletedRealm, deletedTenant, success } = await removeTenant(
        entity,
        req.user,
        realmService,
        auditService,
        logger,
      );

      if (deletedTenant) {
        eventService.send(tenantDeleted(req.user, { ...tenant, id: AdspId.parse(tenant.id) }));
        await deletionRegistry?.recordPurged(entity, req.user, 'api');
      }
      res.send({ deletedRealm, deletedTenant, success });
    } catch (err) {
      logFailure(logger, `Failed to ${purge ? 'purge' : 'archive'} tenant '${id}': ${err.message}`, err);
      next(err);
    }
  };
}

export function getDeletedTenants(logger: Logger, deletionRegistry: TenantDeletionRegistry): RequestHandler {
  return async (req, res, next) => {
    try {
      const { status } = req.query;
      if (status !== undefined && !DELETION_STATUSES.includes(status as TenantDeletionStatus)) {
        throw new InvalidOperationError(`Status must be one of: ${DELETION_STATUSES.join(', ')}.`);
      }

      const records = await deletionRegistry.list(status as TenantDeletionStatus | undefined);
      res.send({
        results: records.map(mapDeletionRecord),
        page: { size: records.length },
      });
    } catch (err) {
      logger.error(`Failed to get deleted tenants with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

export function restoreTenant(
  logger: Logger,
  realmService: RealmService,
  repository: TenantRepository,
  eventService: EventService,
  auditService: AuditService,
  deletionRegistry?: TenantDeletionRegistry,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const { id } = req.params;

      const entity = await repository.get(id);
      if (!entity) {
        throw new NotFoundError('tenant', id);
      }

      if (entity.status !== 'archived') {
        throw new InvalidOperationError('Only an archived tenant can be restored.');
      }

      await realmService.enableRealm(entity);
      entity.restore();
      const restored = await entity.save();
      await deletionRegistry?.recordRestored(restored);

      const tenant = mapTenant(restored);
      eventService.send(tenantRestored(req.user, { ...tenant, id: AdspId.parse(tenant.id) }));
      void auditService.record(TenantRestoredAuditAction, toTenantAuditDetails(req.user, tenant));

      res.send(tenant);
    } catch (err) {
      logger.error(`Failed to restore tenant with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

// Best effort: the tenant is usable without the workspace client, and the client can be registered again later.
async function registerWorkspaceClient(
  workspaceRegistrar: WorkspaceClientRegistrar | undefined,
  tenant: { id: AdspId; realm: string },
  logger: Logger,
): Promise<void> {
  if (!workspaceRegistrar) {
    return;
  }
  try {
    await workspaceRegistrar.register(tenant);
    logger.info(`Registered the workspace client in realm '${tenant.realm}'.`, LOG_CONTEXT);
  } catch (err) {
    logger.warn(`Failed to register the workspace client in realm '${tenant.realm}': ${err.message}`, LOG_CONTEXT);
  }
}

// Best effort: the tenant is usable without its team and folder in tenant Grafana, and the tenant metrics gateway's
// reconcile sets them up within minutes.
async function provisionTenantMetrics(
  tenantMetrics: TenantMetricsProvisioner | undefined,
  tenant: { id: AdspId; name: string },
  logger: Logger,
): Promise<void> {
  if (!tenantMetrics) {
    return;
  }
  try {
    await tenantMetrics.provision(tenant);
    logger.info(`Set up tenant metrics for tenant '${tenant.name}'.`, LOG_CONTEXT);
  } catch (err) {
    logger.warn(`Failed to set up tenant metrics for tenant '${tenant.name}': ${err.message}`, LOG_CONTEXT);
  }
}

// The created tenant, with its metrics link when tenant metrics are set up.
function toCreatedTenant<T extends { id: string }>(tenant: T, tenantMetrics: TenantMetricsProvisioner | undefined) {
  return tenantMetrics ? { ...tenant, metricsUrl: tenantMetrics.dashboardUrl(AdspId.parse(tenant.id)) } : tenant;
}

async function provisionRealm(
  entity: TenantEntity,
  clients: ServiceClient[],
  realmService: RealmService,
  eventService: EventService,
  auditService: AuditService,
  user: User,
  logger: Logger,
  workspaceRegistrar?: WorkspaceClientRegistrar,
  tenantMetrics?: TenantMetricsProvisioner,
): Promise<void> {
  try {
    await realmService.createRealm(clients, { realm: entity.realm, adminEmail: entity.adminEmail, name: entity.name });
    // Before the tenant is ready, so its team and folder exist before anyone can sign in.
    await provisionTenantMetrics(tenantMetrics, { id: AdspId.parse(mapTenant(entity).id), name: entity.name }, logger);
    entity.status = 'active';
    await entity.save();
    const tenant = mapTenant(entity);
    eventService.send(tenantCreated(user, { ...tenant, id: AdspId.parse(tenant.id) }));
    logger.info(`Provisioned tenant '${entity.name}' with realm '${entity.realm}'.`, LOG_CONTEXT);

    await auditService.record(
      TenantCreatedAuditAction,
      toTenantCreatedAuditDetails(user, tenant, {
        metadata: { realmProvisioning: 'new', serviceClientCount: clients.length },
      }),
    );
    await registerWorkspaceClient(workspaceRegistrar, { id: AdspId.parse(tenant.id), realm: entity.realm }, logger);
  } catch (err) {
    logger.error(
      `Failed to provision tenant '${entity.name}': ${err.message}${err.responseData ? ` — KC: ${JSON.stringify(err.responseData)}` : ''}`,
      LOG_CONTEXT,
    );
    let cleanedUp = false;
    try {
      cleanedUp = await realmService.deleteRealm(entity);
    } catch (deleteErr) {
      logger.error(`Failed to clean up realm '${entity.realm}' of '${entity.name}': ${deleteErr.message}`, LOG_CONTEXT);
    }
    // Recorded before the tenant record is removed, since the audit service resolves the tenant of each event.
    await auditService.record(
      TenantCreatedAuditAction,
      toTenantCreatedAuditDetails(user, mapTenant(entity), {
        status: 'failure',
        metadata: { realmProvisioning: 'new', error: err.message, cleanedUp },
      }),
    );
    if (cleanedUp) {
      await entity.delete();
    } else {
      // Left provisioning, so the recovery job finds it and tries the removal again.
      logger.error(
        `Realm '${entity.realm}' of '${entity.name}' was not fully removed; the tenant stays provisioning for the recovery job.`,
        LOG_CONTEXT,
      );
    }
  }
}

export function createTenant(
  logger: Logger,
  tenantRepository: TenantRepository,
  realmService: RealmService,
  eventService: EventService,
  auditService: AuditService,
  provisioning = new ProvisioningTracker(),
  creationLimitPerUser = DEFAULT_CREATION_LIMIT_PER_USER,
  workspaceRegistrar?: WorkspaceClientRegistrar,
  tenantMetrics?: TenantMetricsProvisioner,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { name: requestedName, realm: existingRealm, adminEmail }: New<Tenant> = req.body;
      const name = normalizeTenantName(requestedName);

      const email = adminEmail || user.email;

      // Non admins are not permitted to specify realm or admin.
      if ((adminEmail || existingRealm) && !user.roles.includes(TenantServiceRoles.TenantServiceAdmin)) {
        throw new UnauthorizedError('tenant-service-admin role needed!');
      }

      // check for duplicates of name or admin email.
      await validateName(logger, tenantRepository, name);

      if (!user.roles.includes(TenantServiceRoles.TenantServiceAdmin)) {
        await validateCreationLimit(logger, tenantRepository, email, creationLimitPerUser);
      }

      if (existingRealm) {
        if (!adminEmail) {
          throw new InvalidOperationError('Administrator email not specified.');
        }

        const [testRealm] = await tenantRepository.find({ realmEquals: existingRealm });
        if (testRealm) {
          throw new InvalidOperationError(`Realm '${existingRealm}' associated to existing tenant: ${testRealm.name}`);
        }
        logger.info(`Creating tenant '${name}' with existing realm '${existingRealm}'...`, LOG_CONTEXT);

        const entity = await TenantEntity.create(tenantRepository, name, existingRealm, email);
        const tenant = mapTenant(entity);
        await provisionTenantMetrics(tenantMetrics, { id: AdspId.parse(tenant.id), name: entity.name }, logger);
        eventService.send(tenantCreated(user, { ...tenant, id: AdspId.parse(tenant.id) }));
        void auditService.record(
          TenantCreatedAuditAction,
          toTenantCreatedAuditDetails(user, tenant, {
            metadata: { realmProvisioning: 'existing' },
          }),
        );
        logger.info(`Created tenant '${name}' with existing realm '${existingRealm}'.`, LOG_CONTEXT);
        res.send(toCreatedTenant(tenant, tenantMetrics));
      } else {
        logger.info(`Creating tenant '${name}' with new realm...`, LOG_CONTEXT);

        const realm = uuidv4();
        const [_, clients] = await req.getConfiguration<ServiceClient[]>();

        const entity = await TenantEntity.create(tenantRepository, name, realm, email, 'provisioning');
        const tenant = mapTenant(entity);

        // The metrics link opens once the tenant is ready; its team and folder are set up before then.
        res.status(202).send(toCreatedTenant(tenant, tenantMetrics));

        provisioning
          .track(
            provisionRealm(
              entity,
              clients || [],
              realmService,
              eventService,
              auditService,
              user,
              logger,
              workspaceRegistrar,
              tenantMetrics,
            ),
          )
          .catch((err) => {
            logger.error(`Unhandled error during tenant provisioning: ${err.message}`, LOG_CONTEXT);
          });
      }
    } catch (err) {
      logFailure(logger, `Failed to create tenant '${req.body?.name}': ${err.message}`, err);
      next(err);
    }
  };
}

export function getCreationLimit(
  logger: Logger,
  tenantRepository: TenantRepository,
  creationLimitPerUser = DEFAULT_CREATION_LIMIT_PER_USER,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const exempt = user.roles.includes(TenantServiceRoles.TenantServiceAdmin);
      res.send(await getCreationAllowance(tenantRepository, user.email, exempt ? null : creationLimitPerUser));
    } catch (err) {
      logger.error(`Failed to get tenant creation limit with error: ${err.message}`, LOG_CONTEXT);
      next(err);
    }
  };
}

export const createTenantV2Router = ({
  logger,
  realmService,
  tenantRepository,
  eventService,
  auditService,
  provisioning,
  membershipReader,
  membershipCacheSkipClients,
  creationLimitPerUser,
  workspaceRegistrar,
  tenantMetrics,
  deletionRegistry,
}: TenantRouterProps): Router => {
  const router: Router = Router();

  if (membershipReader) {
    router.get(
      '/memberships',
      assertAuthenticatedHandler,
      getMemberships(logger, tenantRepository, membershipReader, membershipCacheSkipClients),
    );
  }

  if (workspaceRegistrar) {
    router.post(
      '/workspace-registrations',
      rateLimitHandler,
      assertAuthenticatedHandler,
      requireTenantServiceAdmin,
      registerWorkspaceClients(logger, tenantRepository, workspaceRegistrar),
    );
  }

  router.get(
    '/tenants',
    createValidationHandler(
      ...checkSchema(
        {
          name: {
            optional: true,
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          realm: {
            optional: true,
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          adminEmail: {
            optional: true,
            isEmail: true,
          },
          status: {
            optional: true,
            custom: {
              options: (value: unknown) => {
                parseStatusFilter(value);
                return true;
              },
            },
          },
        },
        ['query'],
      ),
    ),
    getTenants(logger, tenantRepository),
  );
  router.post(
    '/tenants',
    rateLimitHandler,
    assertAuthenticatedHandler,
    requireCoreUser,
    createValidationHandler(
      ...checkSchema(
        {
          name: {
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
            matches: { options: /^[0-9a-zA-Z _]{1,50}$/ },
          },
          realm: {
            optional: { options: { nullable: true } },
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
          },
          adminEmail: {
            optional: { options: { nullable: true } },
            isEmail: true,
          },
        },
        ['body'],
      ),
    ),
    createTenant(
      logger,
      tenantRepository,
      realmService,
      eventService,
      auditService,
      provisioning,
      creationLimitPerUser,
      workspaceRegistrar,
      tenantMetrics,
    ),
  );
  router.get(
    '/creation-limit',
    rateLimitHandler,
    assertAuthenticatedHandler,
    requireCoreUser,
    getCreationLimit(logger, tenantRepository, creationLimitPerUser),
  );

  router.get('/tenants/:id', assertAuthenticatedHandler, getTenant(logger, tenantRepository));

  if (deletionRegistry) {
    router.get(
      '/deleted-tenants',
      rateLimitHandler,
      assertAuthenticatedHandler,
      requireTenantServiceAdmin,
      getDeletedTenants(logger, deletionRegistry),
    );
  }
  router.delete(
    '/tenants/:id',
    rateLimitHandler,
    assertAuthenticatedHandler,
    requireTenantServiceAdmin,
    createValidationHandler(
      ...checkSchema(
        {
          purge: {
            optional: true,
            isIn: { options: [['true', 'false']] },
          },
        },
        ['query'],
      ),
    ),
    deleteTenant(logger, realmService, tenantRepository, eventService, auditService, deletionRegistry),
  );

  router.post(
    '/tenants/:id/restore',
    rateLimitHandler,
    assertAuthenticatedHandler,
    requireTenantServiceAdmin,
    restoreTenant(logger, realmService, tenantRepository, eventService, auditService, deletionRegistry),
  );

  router.patch(
    '/tenants/:id/name',
    rateLimitHandler,
    assertAuthenticatedHandler,
    requireTenantServiceAdmin,
    createValidationHandler(
      ...checkSchema(
        {
          name: {
            isString: true,
            isLength: { options: { min: 1, max: 50 } },
            matches: { options: /^[0-9a-zA-Z _]{1,50}$/ },
          },
        },
        ['body'],
      ),
    ),
    updateTenantName(logger, tenantRepository, eventService, auditService),
  );

  return router;
};
