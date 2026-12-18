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
  ADSP_ADMIN_ROLE,
  ApplicationRegistration,
  CORE_REGISTERING_TENANT,
  CreateClientRequest,
  CreateClientRoleRequest,
  CreateRegistrationRequest,
  findOverlap,
  findRegistrationIssues,
  isTenantScope,
  normalizeRoles,
  PermissionCatalogue,
  RegistrableClient,
  RegistrationRoles,
  RegistrationView,
  TENANT_ADMIN_ROLE,
  TenantCatalogue,
  TenantScope,
  UpdateRegistrationRequest,
  validateClientRoleName,
  validateCreateClientRequest,
  validateRegistration,
} from '@core-services/permission-catalogue';
import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { body } from 'express-validator';
import { Logger } from 'winston';
import {
  ClientCreatedAuditAction,
  ClientRoleCreatedAuditAction,
  RegistrationCreatedAuditAction,
  RegistrationDeletedAuditAction,
  RegistrationDisabledAuditAction,
  RegistrationEnabledAuditAction,
  RegistrationUpdatedAuditAction,
  toRegistrationAuditDetails,
} from './audit';
import { isRegistrableClient, toApplicationClientRepresentation } from './clients';
import {
  CreateRegistrationKeycloak,
  KeycloakAccessError,
  KeycloakConflictError,
  RealmClient,
  RegistrationKeycloak,
  toRealmClient,
} from './keycloak';
import type { RegistrationStore } from './store';

export const REGISTRATION_API_PATH = '/api/application-registration/v1';

const CORE_REALM = 'core';

export interface RegistrationRouterProps {
  logger: Logger;
  store: RegistrationStore;
  getActiveCatalogue: () => Promise<PermissionCatalogue>;
  tenantExists: (tenantId: string) => Promise<boolean>;
  createKeycloak: CreateRegistrationKeycloak;
  auditService: Pick<AuditService, 'record'>;
  now?: () => Date;
}

interface RegistrationContext {
  // The tenant whose registrations the caller manages: the tenant ID string, or 'core' for a core admin.
  registeringTenantId: string;
  // Set only for a tenant admin.
  tenantId?: AdspId;
  user: User;
  keycloak: RegistrationKeycloak;
}

const LOG_CONTEXT = 'application-registration-router';
const contextKey = Symbol('registration-context');
type RegistrationRequest = Request & { [contextKey]: RegistrationContext };

const formatUser = (user: User) => `${user.name} (ID: ${user.id})`;
const formatRoles = (roles: RegistrationRoles) =>
  Object.entries(roles)
    .map(([role, permissionIds]) => `${role} (${permissionIds.join(', ')})`)
    .join('; ') || 'none';
const isCoreContext = ({ registeringTenantId }: RegistrationContext) => registeringTenantId === CORE_REGISTERING_TENANT;
const formatScope = (scope: TenantScope) =>
  scope.type === 'all' ? 'all tenants' : scope.tenantIds.length ? scope.tenantIds.join(', ') : 'no tenants';
const auditedOf = ({ enabled, roles, tenantScope }: ApplicationRegistration) => ({ enabled, roles, tenantScope });

const resolveContext =
  (createKeycloak: CreateRegistrationKeycloak): RequestHandler =>
  (req, _res, next) => {
    const user = req.user as User;
    const tenant = req.tenant;
    const bearer = user?.token?.bearer;
    let context: RegistrationContext;
    if (user?.isCore && user.roles?.includes(ADSP_ADMIN_ROLE) && bearer) {
      context = { registeringTenantId: CORE_REGISTERING_TENANT, user, keycloak: createKeycloak(CORE_REALM, bearer) };
    } else if (user && !user.isCore && hasRequiredRole(user, TENANT_ADMIN_ROLE) && tenant?.realm && bearer) {
      context = {
        registeringTenantId: tenant.id.toString(),
        tenantId: tenant.id,
        user,
        keycloak: createKeycloak(tenant.realm, bearer),
      };
    }
    if (!context) {
      next(new UnauthorizedUserError('manage application registrations', user));
      return;
    }
    (req as RegistrationRequest)[contextKey] = context;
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
          ? new UnauthorizedUserError(
              err.operation === 'read'
                ? 'read the clients of the realm'
                : 'create clients and client roles in the realm',
              context.user,
            )
          : err,
      );
    }
  };

export function createRegistrationRouter({
  logger,
  store,
  getActiveCatalogue,
  tenantExists,
  createKeycloak,
  auditService,
  now = () => new Date(),
}: RegistrationRouterProps): Router {
  const router = Router();
  router.use(resolveContext(createKeycloak));

  // The audit service keeps each event in one tenant, so a core registration change is in the logs only.
  const record = (
    action: AuditAction,
    context: RegistrationContext,
    clientId: string,
    { changeSet, role }: { changeSet?: AuditChangeSet; role?: string } = {},
  ) => {
    if (context.tenantId) {
      void auditService.record(
        action,
        toRegistrationAuditDetails(context.user, { tenantId: context.tenantId, clientId, role }, { changeSet }),
      );
    }
  };
  const logMeta = (context: RegistrationContext) => ({
    context: LOG_CONTEXT,
    tenant: context.tenantId?.toString(),
    user: formatUser(context.user),
  });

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

  const notFound = (clientId: string) => new NotFoundError('application registration', clientId);

  const findRegistration = async ({ registeringTenantId }: RegistrationContext, clientId: string) => {
    const registration = (await store.list(registeringTenantId)).find((stored) => stored.clientId === clientId);
    if (!registration) {
      throw notFound(clientId);
    }
    return registration;
  };

  const findRegistrableClient = (context: RegistrationContext, clients: RealmClient[], clientId: string) => {
    const client = clients.find((candidate) => candidate.clientId === clientId);
    if (!client || !isRegistrableClient(client, { inCore: isCoreContext(context) })) {
      throw new InvalidOperationError(`Client '${clientId}' cannot be registered.`);
    }
    return client;
  };

  // A tenant admin can only name the own tenant. A core admin's scope can name only existing tenants.
  const assertScopeAllowed = async (context: RegistrationContext, requested: TenantScope | undefined) => {
    if (!requested) {
      return;
    }
    if (!isCoreContext(context)) {
      const ownOnly =
        requested.type === 'selected' &&
        requested.tenantIds.length === 1 &&
        requested.tenantIds[0] === context.registeringTenantId;
      if (!ownOnly) {
        throw new InvalidOperationError('A tenant registration applies in its own tenant only.');
      }
      return;
    }
    if (requested.type === 'selected') {
      const known = await Promise.all(requested.tenantIds.map((tenantId) => tenantExists(tenantId)));
      const unknown = requested.tenantIds.filter((_tenantId, index) => !known[index]);
      if (unknown.length) {
        throw new InvalidOperationError(`The tenant scope names tenants that do not exist: ${unknown.join(', ')}.`);
      }
    }
  };

  const assertNoOverlap = (next: ApplicationRegistration, registrations: ApplicationRegistration[]) => {
    const overlap = findOverlap(next, registrations);
    if (overlap) {
      const where = overlap.tenantId === 'all' ? 'all tenants' : `tenant ${overlap.tenantId}`;
      throw new ConflictError(
        `Client '${next.clientId}' has another registration that applies in ${where}. The proxy cannot choose between them.`,
      );
    }
  };

  // A tenant admin's registration applies in that tenant only. Only a core admin sets the scope.
  const scopeOf = (context: RegistrationContext, requested: TenantScope | undefined, current?: TenantScope) => {
    if (!isCoreContext(context)) {
      return { type: 'selected', tenantIds: [context.registeringTenantId] } as TenantScope;
    }
    return requested ?? current ?? ({ type: 'selected', tenantIds: [] } as TenantScope);
  };

  const rejectInvalid = (
    res: Response,
    errors: ReturnType<typeof validateRegistration>,
    errorMessage = 'The application registration is not valid.',
  ) => {
    res.status(400).send({ errorMessage, errors });
  };

  // Core admins get their platform app clients from ADSP provisioning, so only a tenant admin creates clients here.
  const assertTenantContext = (context: RegistrationContext) => {
    if (!context.tenantId) {
      throw new UnauthorizedUserError('create clients and client roles in the core realm', context.user);
    }
  };

  const createInKeycloak = async <T>(call: () => Promise<T>, conflictMessage: string): Promise<T> => {
    try {
      return await call();
    } catch (err) {
      throw err instanceof KeycloakConflictError ? new ConflictError(conflictMessage) : err;
    }
  };

  const tenantScopeValidation = body('tenantScope')
    .optional()
    .custom((value) => {
      if (!isTenantScope(value)) {
        throw new Error(
          "tenantScope must be { type: 'all' } or { type: 'selected', tenantIds } with unique tenant IDs.",
        );
      }
      return true;
    });

  router.get(
    '/catalogue',
    handle(async (_req, res) => {
      const { groups, permissions } = await getActiveCatalogue();
      const catalogue: TenantCatalogue = { groups, permissions };
      res.send(catalogue);
    }),
  );

  router.get(
    '/clients',
    handle(async (_req, res, context) => {
      const { registeringTenantId, keycloak } = context;
      const [registrations, clients] = await Promise.all([store.list(registeringTenantId), keycloak.listClients()]);
      const registered = new Set(registrations.map(({ clientId }) => clientId));
      const registrable = clients
        .filter(
          (client) =>
            isRegistrableClient(client, { inCore: isCoreContext(context) }) && !registered.has(client.clientId),
        )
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

  router.post(
    '/clients',
    createValidationHandler(
      body('clientId').isString(),
      body('name').isString(),
      body('redirectUris').isArray(),
      body('redirectUris.*').isString(),
    ),
    handle(async (req, res, context) => {
      assertTenantContext(context);
      const { clientId, name, redirectUris }: CreateClientRequest = req.body;
      const request = { clientId, name, redirectUris };
      const representation = toApplicationClientRepresentation(request);
      const errors = validateCreateClientRequest(request);
      if (!errors.length && !isRegistrableClient(toRealmClient(representation), { inCore: false })) {
        errors.push({
          path: 'clientId',
          message: `The client ID '${clientId}' is reserved for Keycloak or ADSP platform apps. Use a different client ID.`,
        });
      }
      if (errors.length) {
        rejectInvalid(res, errors, 'The client is not valid.');
        return;
      }

      await createInKeycloak(
        () => context.keycloak.createClient(representation),
        `A client with the ID '${clientId}' already exists.`,
      );
      record(ClientCreatedAuditAction, context, clientId);
      logger.info(
        `Public client ${clientId} created by ${formatUser(context.user)}. Redirect URIs: ${redirectUris.join(', ')}.`,
        logMeta(context),
      );
      const created: RegistrableClient = { clientId, name, roles: [] };
      res.status(201).send(created);
    }),
  );

  router.post(
    '/clients/:clientId/roles',
    createValidationHandler(body('name').isString()),
    handle(async (req, res, context) => {
      assertTenantContext(context);
      const { clientId } = req.params;
      const { name }: CreateClientRoleRequest = req.body;
      const errors = validateClientRoleName(name);
      if (errors.length) {
        rejectInvalid(res, errors, 'The client role is not valid.');
        return;
      }

      const client = findRegistrableClient(context, await context.keycloak.listClients(), clientId);
      await createInKeycloak(
        () => context.keycloak.createClientRole(client.id, name),
        `The client already has the role '${name}'.`,
      );
      record(ClientRoleCreatedAuditAction, context, clientId, { role: name });
      logger.info(
        `Client role ${name} created on client ${clientId} by ${formatUser(context.user)}.`,
        logMeta(context),
      );
      const created: CreateClientRoleRequest = { name };
      res.status(201).send(created);
    }),
  );

  router.get(
    '/registrations',
    handle(async (_req, res, { registeringTenantId, keycloak }) => {
      const [registrations, clients, permissionIds] = await Promise.all([
        store.list(registeringTenantId),
        keycloak.listClients(),
        permissionIdsOf(),
      ]);
      const views = await Promise.all(
        [...registrations]
          .sort((a, b) => a.clientId.localeCompare(b.clientId))
          .map((registration) => loadView(keycloak, registration, clients, permissionIds)),
      );
      res.send({ registrations: views });
    }),
  );

  router.get(
    '/registrations/:clientId',
    handle(async (req, res, context) => {
      const registration = await findRegistration(context, req.params.clientId);
      const [clients, permissionIds] = await Promise.all([context.keycloak.listClients(), permissionIdsOf()]);
      res.send(await loadView(context.keycloak, registration, clients, permissionIds));
    }),
  );

  router.post(
    '/registrations',
    createValidationHandler(
      body('clientId').isString().notEmpty(),
      body('roles').isObject(),
      body('roles.*').isArray(),
      body('roles.*.*').isString(),
      tenantScopeValidation,
    ),
    handle(async (req, res, context) => {
      const { registeringTenantId, user, keycloak } = context;
      const { clientId, roles, tenantScope }: CreateRegistrationRequest = req.body;
      await assertScopeAllowed(context, tenantScope);

      const client = findRegistrableClient(context, await keycloak.listClients(), clientId);
      const [clientRoles, permissionIds] = await Promise.all([keycloak.listClientRoles(client.id), permissionIdsOf()]);
      const errors = validateRegistration({ enabled: false, roles }, { clientRoles, permissionIds });
      if (errors.length) {
        rejectInvalid(res, errors);
        return;
      }

      const registration = await store.change(registeringTenantId, clientId, (current, registrations) => {
        if (current) {
          throw new ConflictError(`Client '${clientId}' already has an application registration.`);
        }
        const next: ApplicationRegistration = {
          registeringTenantId,
          tenantScope: scopeOf(context, tenantScope),
          clientId,
          enabled: false,
          roles: normalizeRoles(roles),
          lastChange: { userId: user.id, userName: user.name, at: now().toISOString() },
        };
        assertNoOverlap(next, registrations);
        return next;
      });
      record(RegistrationCreatedAuditAction, context, clientId, {
        changeSet: { before: null, after: auditedOf(registration) },
      });
      logger.info(
        `Application registration for client ${clientId} created by ${formatUser(user)}. ` +
          `Roles: ${formatRoles(registration.roles)}. Scope: ${formatScope(registration.tenantScope)}.`,
        logMeta(context),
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
      tenantScopeValidation,
    ),
    handle(async (req, res, context) => {
      const { registeringTenantId, user, keycloak } = context;
      const { clientId } = req.params;
      const { enabled, roles, expectedLastChangeAt, tenantScope }: UpdateRegistrationRequest = req.body;
      await assertScopeAllowed(context, tenantScope);
      await findRegistration(context, clientId);

      const client = findRegistrableClient(context, await keycloak.listClients(), clientId);
      const [clientRoles, permissionIds] = await Promise.all([keycloak.listClientRoles(client.id), permissionIdsOf()]);
      const errors = validateRegistration({ enabled, roles }, { clientRoles, permissionIds });
      if (errors.length) {
        rejectInvalid(res, errors);
        return;
      }

      let before: ApplicationRegistration;
      const registration = await store.change(registeringTenantId, clientId, (current, registrations) => {
        if (!current) {
          throw notFound(clientId);
        }
        if ((current.lastChange?.at ?? null) !== expectedLastChangeAt) {
          throw new ConflictError(`The application registration of client '${clientId}' changed after it was read.`);
        }
        before = current;
        const next: ApplicationRegistration = {
          ...current,
          tenantScope: scopeOf(context, tenantScope, current.tenantScope),
          enabled,
          roles: normalizeRoles(roles),
          lastChange: { userId: user.id, userName: user.name, at: now().toISOString() },
        };
        assertNoOverlap(next, registrations);
        return next;
      });
      record(RegistrationUpdatedAuditAction, context, clientId, {
        changeSet: { before: auditedOf(before), after: auditedOf(registration) },
      });
      if (before.enabled !== enabled) {
        record(enabled ? RegistrationEnabledAuditAction : RegistrationDisabledAuditAction, context, clientId);
      }
      logger.info(
        `Application registration for client ${clientId} updated by ${formatUser(user)}. ` +
          `On: ${before.enabled} to ${enabled}. Roles before: ${formatRoles(before.roles)}. ` +
          `Roles after: ${formatRoles(registration.roles)}. Scope before: ${formatScope(before.tenantScope)}. ` +
          `Scope after: ${formatScope(registration.tenantScope)}.`,
        logMeta(context),
      );
      res.send(toView(registration, client, clientRoles, permissionIds));
    }),
  );

  router.delete(
    '/registrations/:clientId',
    handle(async (req, res, context) => {
      const { registeringTenantId, user } = context;
      const { clientId } = req.params;
      await findRegistration(context, clientId);
      let before: ApplicationRegistration;
      await store.change(registeringTenantId, clientId, (current) => {
        if (!current) {
          throw notFound(clientId);
        }
        before = current;
        return null;
      });
      record(RegistrationDeletedAuditAction, context, clientId, {
        changeSet: { before: auditedOf(before), after: null },
      });
      logger.info(
        `Application registration for client ${clientId} deleted by ${formatUser(user)}. ` +
          `Roles: ${formatRoles(before.roles)}. Scope: ${formatScope(before.tenantScope)}.`,
        logMeta(context),
      );
      res.sendStatus(204);
    }),
  );

  return router;
}
