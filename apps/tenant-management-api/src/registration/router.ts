import {
  AdspId,
  AuditAction,
  AuditChangeSet,
  AuditService,
  hasRequiredRole,
  UnauthorizedUserError,
  User,
} from '@abgov/adsp-service-sdk';
import {
  ConflictError,
  createValidationHandler,
  InvalidOperationError,
  NotFoundError,
} from '@core-services/core-common';
import {
  ApplicationRegistration,
  ApplicationRegistrations,
  CreateRegistrationRequest,
  findRegistrationIssues,
  normalizeRoles,
  PermissionCatalogue,
  RegistrableClient,
  RegistrationRoles,
  RegistrationView,
  TENANT_ADMIN_ROLE,
  TenantCatalogue,
  UpdateRegistrationRequest,
  validateRegistration,
} from '@core-services/permission-catalogue';
import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { body } from 'express-validator';
import { Logger } from 'winston';
import {
  RegistrationCreatedAuditAction,
  RegistrationDeletedAuditAction,
  RegistrationDisabledAuditAction,
  RegistrationEnabledAuditAction,
  RegistrationUpdatedAuditAction,
  toRegistrationAuditDetails,
} from './audit';
import { isRegistrableClient } from './clients';
import { CreateRegistrationKeycloak, KeycloakAccessError, RealmClient, RegistrationKeycloak } from './keycloak';
import type { RegistrationStore } from './store';

export const REGISTRATION_API_PATH = '/api/application-registration/v1';

export interface RegistrationRouterProps {
  logger: Logger;
  store: RegistrationStore;
  getActiveCatalogue: () => Promise<PermissionCatalogue>;
  createKeycloak: CreateRegistrationKeycloak;
  auditService: Pick<AuditService, 'record'>;
  now?: () => Date;
}

interface RegistrationContext {
  tenantId: AdspId;
  user: User;
  keycloak: RegistrationKeycloak;
}

const LOG_CONTEXT = 'application-registration-router';
const contextKey = Symbol('registration-context');
type RegistrationRequest = Request & { [contextKey]: RegistrationContext };

const formatUser = (user: User) => `${user.name} (ID: ${user.id})`;
const hasRegistration = (registrations: ApplicationRegistrations, clientId: string) =>
  Object.prototype.hasOwnProperty.call(registrations, clientId);
const formatRoles = (roles: RegistrationRoles) =>
  Object.entries(roles)
    .map(([role, permissionIds]) => `${role} (${permissionIds.join(', ')})`)
    .join('; ') || 'none';

const resolveContext =
  (createKeycloak: CreateRegistrationKeycloak): RequestHandler =>
  (req, _res, next) => {
    const user = req.user as User;
    const tenant = req.tenant;
    if (user?.isCore || !hasRequiredRole(user, TENANT_ADMIN_ROLE) || !tenant?.realm || !user.token?.bearer) {
      next(new UnauthorizedUserError('manage application registrations', user));
      return;
    }
    (req as RegistrationRequest)[contextKey] = {
      tenantId: tenant.id,
      user,
      keycloak: createKeycloak(tenant.realm, user.token.bearer),
    };
    next();
  };

const handle =
  (handler: (req: Request, res: Response, context: RegistrationContext) => Promise<void>): RequestHandler =>
  async (req, res, next: NextFunction) => {
    const context = (req as RegistrationRequest)[contextKey];
    try {
      await handler(req, res, context);
    } catch (err) {
      next(
        err instanceof KeycloakAccessError
          ? new UnauthorizedUserError('read the clients of the realm', context.user)
          : err,
      );
    }
  };

export function createRegistrationRouter({
  logger,
  store,
  getActiveCatalogue,
  createKeycloak,
  auditService,
  now = () => new Date(),
}: RegistrationRouterProps): Router {
  const router = Router();
  router.use(resolveContext(createKeycloak));

  const record = (action: AuditAction, context: RegistrationContext, clientId: string, changeSet?: AuditChangeSet) =>
    void auditService.record(
      action,
      toRegistrationAuditDetails(context.user, { tenantId: context.tenantId, clientId }, { changeSet }),
    );

  const permissionIdsOf = async () => (await getActiveCatalogue()).permissions.map(({ id }) => id);

  const clientRolesOf = async (keycloak: RegistrationKeycloak, client: RealmClient | undefined) =>
    client ? keycloak.listClientRoles(client.id) : null;

  const toView = (
    registration: ApplicationRegistration,
    client: RealmClient | undefined,
    clientRoles: string[] | null,
    permissionIds: string[],
  ): RegistrationView => ({
    ...registration,
    clientName: client?.name,
    clientRoles: clientRoles ?? [],
    issues: findRegistrationIssues(registration, { clientRoles, permissionIds }),
  });

  const loadView = async (
    keycloak: RegistrationKeycloak,
    registration: ApplicationRegistration,
    clients: RealmClient[],
    permissionIds: string[],
  ) => {
    const client = clients.find(({ clientId }) => clientId === registration.clientId);
    return toView(registration, client, await clientRolesOf(keycloak, client), permissionIds);
  };

  const findRegistration = (registrations: ApplicationRegistrations, clientId: string) => {
    if (!hasRegistration(registrations, clientId)) {
      throw new NotFoundError('application registration', clientId);
    }
    return registrations[clientId];
  };

  const findRegistrableClient = (clients: RealmClient[], clientId: string) => {
    const client = clients.find((candidate) => candidate.clientId === clientId);
    if (!client || !isRegistrableClient(client)) {
      throw new InvalidOperationError(`Client '${clientId}' cannot be registered.`);
    }
    return client;
  };

  const rejectInvalid = (res: Response, errors: ReturnType<typeof validateRegistration>) => {
    res.status(400).send({ errorMessage: 'The application registration is not valid.', errors });
  };

  router.get(
    '/catalogue',
    handle(async (_req, res) => {
      const { groups, permissions } = await getActiveCatalogue();
      const catalogue: TenantCatalogue = {
        groups,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        permissions: permissions.map(({ endpoints, ...permission }) => permission),
      };
      res.send(catalogue);
    }),
  );

  router.get(
    '/clients',
    handle(async (_req, res, { tenantId, keycloak }) => {
      const [registrations, clients] = await Promise.all([store.getAll(tenantId), keycloak.listClients()]);
      const registrable = clients
        .filter((client) => isRegistrableClient(client) && !hasRegistration(registrations, client.clientId))
        .sort((a, b) => a.clientId.localeCompare(b.clientId));
      const result: RegistrableClient[] = await Promise.all(
        registrable.map(async ({ id, clientId, name }) => ({
          clientId,
          name,
          roles: await keycloak.listClientRoles(id),
        })),
      );
      res.send({ clients: result });
    }),
  );

  router.get(
    '/registrations',
    handle(async (_req, res, { tenantId, keycloak }) => {
      const [registrations, clients, permissionIds] = await Promise.all([
        store.getAll(tenantId),
        keycloak.listClients(),
        permissionIdsOf(),
      ]);
      const views = await Promise.all(
        Object.values(registrations)
          .sort((a, b) => a.clientId.localeCompare(b.clientId))
          .map((registration) => loadView(keycloak, registration, clients, permissionIds)),
      );
      res.send({ registrations: views });
    }),
  );

  router.get(
    '/registrations/:clientId',
    handle(async (req, res, { tenantId, keycloak }) => {
      const registration = findRegistration(await store.getAll(tenantId), req.params.clientId);
      const [clients, permissionIds] = await Promise.all([keycloak.listClients(), permissionIdsOf()]);
      res.send(await loadView(keycloak, registration, clients, permissionIds));
    }),
  );

  router.post(
    '/registrations',
    createValidationHandler(
      body('clientId').isString().notEmpty(),
      body('roles').isObject(),
      body('roles.*').isArray(),
      body('roles.*.*').isString(),
    ),
    handle(async (req, res, context) => {
      const { tenantId, user, keycloak } = context;
      const { clientId, roles }: CreateRegistrationRequest = req.body;
      const registrations = await store.getAll(tenantId);
      if (hasRegistration(registrations, clientId)) {
        throw new ConflictError(`Client '${clientId}' already has an application registration.`);
      }

      const client = findRegistrableClient(await keycloak.listClients(), clientId);
      const [clientRoles, permissionIds] = await Promise.all([keycloak.listClientRoles(client.id), permissionIdsOf()]);
      const errors = validateRegistration({ enabled: false, roles }, { clientRoles, permissionIds });
      if (errors.length) {
        rejectInvalid(res, errors);
        return;
      }

      const registration: ApplicationRegistration = {
        clientId,
        enabled: false,
        roles: normalizeRoles(roles),
        lastChange: { userId: user.id, userName: user.name, at: now().toISOString() },
      };
      await store.save(tenantId, registration);
      record(RegistrationCreatedAuditAction, context, clientId, {
        before: null,
        after: { enabled: registration.enabled, roles: registration.roles },
      });
      logger.info(
        `Application registration for client ${clientId} created by ${formatUser(user)}. ` +
          `Roles: ${formatRoles(registration.roles)}.`,
        { context: LOG_CONTEXT, tenant: tenantId.toString(), user: formatUser(user) },
      );
      res.status(201).send(toView(registration, client, clientRoles, permissionIds));
    }),
  );

  router.put(
    '/registrations/:clientId',
    createValidationHandler(
      body('enabled').isBoolean(),
      body('roles').isObject(),
      body('roles.*').isArray(),
      body('roles.*.*').isString(),
      body('expectedLastChangeAt').exists(),
      body('expectedLastChangeAt').optional({ nullable: true }).isISO8601(),
    ),
    handle(async (req, res, context) => {
      const { tenantId, user, keycloak } = context;
      const { clientId } = req.params;
      const { enabled, roles, expectedLastChangeAt }: UpdateRegistrationRequest = req.body;
      const stored = findRegistration(await store.getAll(tenantId), clientId);
      if ((stored.lastChange?.at ?? null) !== expectedLastChangeAt) {
        throw new ConflictError(`The application registration of client '${clientId}' changed after it was read.`);
      }

      const client = findRegistrableClient(await keycloak.listClients(), clientId);
      const [clientRoles, permissionIds] = await Promise.all([keycloak.listClientRoles(client.id), permissionIdsOf()]);
      const errors = validateRegistration({ enabled, roles }, { clientRoles, permissionIds });
      if (errors.length) {
        rejectInvalid(res, errors);
        return;
      }

      const registration: ApplicationRegistration = {
        clientId,
        enabled,
        roles: normalizeRoles(roles),
        lastChange: { userId: user.id, userName: user.name, at: now().toISOString() },
      };
      await store.save(tenantId, registration);
      record(RegistrationUpdatedAuditAction, context, clientId, {
        before: { enabled: stored.enabled, roles: stored.roles },
        after: { enabled: registration.enabled, roles: registration.roles },
      });
      if (stored.enabled !== enabled) {
        record(enabled ? RegistrationEnabledAuditAction : RegistrationDisabledAuditAction, context, clientId);
      }
      logger.info(
        `Application registration for client ${clientId} updated by ${formatUser(user)}. ` +
          `On: ${stored.enabled} to ${enabled}. Roles before: ${formatRoles(stored.roles)}. ` +
          `Roles after: ${formatRoles(registration.roles)}.`,
        { context: LOG_CONTEXT, tenant: tenantId.toString(), user: formatUser(user) },
      );
      res.send(toView(registration, client, clientRoles, permissionIds));
    }),
  );

  router.delete(
    '/registrations/:clientId',
    handle(async (req, res, context) => {
      const { tenantId, user } = context;
      const { clientId } = req.params;
      const stored = findRegistration(await store.getAll(tenantId), clientId);
      await store.delete(tenantId, clientId);
      record(RegistrationDeletedAuditAction, context, clientId, {
        before: { enabled: stored.enabled, roles: stored.roles },
        after: null,
      });
      logger.info(
        `Application registration for client ${clientId} deleted by ${formatUser(user)}. ` +
          `Roles: ${formatRoles(stored.roles)}.`,
        { context: LOG_CONTEXT, tenant: tenantId.toString(), user: formatUser(user) },
      );
      res.sendStatus(204);
    }),
  );

  return router;
}
