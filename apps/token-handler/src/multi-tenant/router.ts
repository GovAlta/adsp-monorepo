import {
  AdspId,
  EventService,
  isAllowedUser,
  ServiceDirectory,
  Tenant,
  TenantService,
  UnauthorizedUserError,
} from '@abgov/adsp-service-sdk';
import {
  InvalidOperationError,
  NotFoundError,
  UnauthorizedError,
  createValidationHandler,
} from '@core-services/core-common';
import { json, NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { body, param, query } from 'express-validator';
import { AuthenticateOptions, PassportStatic, Strategy } from 'passport';
import { AuthenticateOptions as OidcAuthenticateOptions } from 'passport-openidconnect';
import { Logger } from 'winston';

import { TokenHandlerConfiguration } from '../token/configuration';
import { csrfHandler, generateCsrfToken } from '../token/csrf';
import { clientRegistered } from '../token/events';
import { AuthenticationClient } from '../token/model';
import { ClientCredentialRepository } from '../token/repository';
import { ServiceRoles } from '../token/roles';
import { createTenantHandler, keepTenantInSession, resolveTenant } from '../token/tenant';
import { UserSessionData } from '../token/types';
import { CORE_REALM, CoreRealmConfiguration } from './core';
import { checkMembership, isLinkedAccount } from './membership';
import { getTargetProxy } from './proxy';
import { getCoreTokenSet, getTokenSet, getTokenSets, saveTokenSet } from './session';
import { getStrategy, refreshTokenSet } from './tokens';

const CLIENT = 'tk_mt_client';
const CALLBACK_URL = 'callbackUrl';
const CORE_SIGN_IN = 'coreSignIn';
const TOKEN_SET = 'tk_mt_token_set';
const REDIRECT_URI_OPTIONS = { require_tld: false, require_protocol: true, protocols: ['http', 'https'] };

// Only tenant IDs: names can change and are matched loosely, and callers of these endpoints have the ID.
const tenantIdQuery = () => query('tenantId').isString().isLength({ min: 1, max: 200 }).custom(AdspId.isAdspId);

interface RouterOptions {
  accessServiceUrl: URL;
  configurationHandler: RequestHandler;
  // The SDK's core realm bearer strategy; its tenant strategy never marks users as core.
  coreStrategy: Strategy;
  coreRealmRepository: ClientCredentialRepository;
  directory: ServiceDirectory;
  eventService: EventService;
  logger: Logger;
  passport: PassportStatic;
  // Unrestricted directory for platform services; `directory` only has the allowed upstreams of targets.
  platformDirectory: ServiceDirectory;
  tenantService: TenantService;
}

type SignInStep = 'initiate' | 'complete';

/**
 * Sets the tenant to sign in to, or marks the sign in as one to the core realm (the tenant `core`), which has no
 * tenant. Whether a sign in is to the core realm is kept in the session to complete it.
 */
export function createSignInTenantHandler(tenantService: TenantService, step: SignInStep): RequestHandler {
  const tenantHandler = createTenantHandler(tenantService, step);
  return function (req, res, next) {
    const isCore =
      step === 'initiate'
        ? !req.headers['x-adsp-tenant'] && req.query.tenant === CORE_REALM
        : req.session[CORE_SIGN_IN] === true;
    if (step === 'initiate') {
      req.session[CORE_SIGN_IN] = isCore;
    }

    if (isCore) {
      next();
    } else {
      tenantHandler(req, res, next);
    }
  };
}

// The core realm's clients come from the core configuration, which requests without a tenant get.
function getClient(config: TokenHandlerConfiguration, id: string, isCore: boolean): AuthenticationClient | undefined {
  return isCore ? (config as CoreRealmConfiguration)?.getCoreRealmClient?.(id) : config?.getClient(id);
}

function getAuthenticationClient(): RequestHandler {
  return async function (req, _res, next) {
    try {
      const { id } = req.params;
      const config = await req.getConfiguration<TokenHandlerConfiguration, TokenHandlerConfiguration>();
      const client = getClient(config, id, !!req.session[CORE_SIGN_IN]);
      if (!client) {
        throw new NotFoundError('client', id);
      }

      req[CLIENT] = client;
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Tokens are kept as token sets in the multi-tenant session rather than by passport, so passport doesn't use the session.
function signInOptions(
  client: AuthenticationClient,
  callbackURL: string,
): AuthenticateOptions & OidcAuthenticateOptions {
  return { callbackURL, failureRedirect: client.failureRedirectUrl, session: false };
}

// Adds the error code to the client's failure URL, which can be relative to the site.
function withError(url: string, error: string): string {
  const base = 'http://relative';
  const result = new URL(url, base);
  result.searchParams.set('error', error);
  return result.origin === base ? `${result.pathname}${result.search}${result.hash}` : result.href;
}

/**
 * Refuses to sign in to a tenant that the user of a session signed in to the core realm isn't a member of, before
 * sending the user to access service, so a refused sign in never creates the user in the tenant's realm.
 */
export function assertMember(options: Parameters<typeof checkMembership>[2]): RequestHandler {
  return async function (req, res, next) {
    try {
      if (req.session[CORE_SIGN_IN]) {
        next();
        return;
      }

      const result = await checkMembership(req, req.tenant.id, options);
      if (result === 'member' || result === 'skipped') {
        next();
        return;
      }

      const failureUrl = withError((req[CLIENT] as AuthenticationClient).failureRedirectUrl, result);
      if (result === 'session_expired') {
        req.session.destroy((err) => (err ? next(err) : res.redirect(failureUrl)));
      } else {
        res.redirect(failureUrl);
      }
    } catch (err) {
      next(err);
    }
  };
}

export function startSignIn(accessServiceUrl: URL, passport: PassportStatic): RequestHandler {
  return async function (req, res, next) {
    try {
      const client: AuthenticationClient = req[CLIENT];
      const callbackURL = req.query.callbackUrl as string;
      req.session[CALLBACK_URL] = callbackURL;

      const strategy = await getStrategy(accessServiceUrl, client);
      passport.authenticate(strategy, signInOptions(client, callbackURL))(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

// The core realm's tokens lead the session when the user signed in to it; otherwise the first tenant's do.
function getPrimaryTokenSet(req: Request): UserSessionData {
  return getCoreTokenSet(req) ?? getTokenSets(req)[0];
}

// The session lasts as long as its primary tokens' refresh token; its CSRF token is set with its first tokens.
function addTokenSet(req: Request, res: Response, tokenSet: UserSessionData, isFirst: boolean) {
  saveTokenSet(req, tokenSet);
  const primary = getPrimaryTokenSet(req);
  req.session.cookie.maxAge = (primary.refreshExp - 60) * 1000 - Date.now();
  if (isFirst) {
    generateCsrfToken(req, res);
  }
}

/**
 * Adds the tokens from the sign in to the session and keeps the tokens of the user's other tenants. A session gets a
 * new ID with its first tokens, so that a session ID set before sign in can't be used to take it over.
 */
export function completeSignIn(accessServiceUrl: URL, passport: PassportStatic, logger: Logger): RequestHandler {
  return async function (req, res, next) {
    try {
      const client: AuthenticationClient = req[CLIENT];
      const callbackURL = req.session[CALLBACK_URL] as string;
      if (!callbackURL) {
        throw new InvalidOperationError('No callback URL in session.');
      }

      const strategy = await getStrategy(accessServiceUrl, client);
      const context = { context: 'MultiTenantRouter', tenant: client.tenantId?.toString() };
      passport.authenticate(strategy, signInOptions(client, callbackURL))(req, res, (err?: unknown) => {
        if (err) {
          logger.warn(`Error completing multi-tenant sign in on client '${client.id}': ${err}`, context);
          res.redirect(client.failureRedirectUrl);
          return;
        }

        const tokenSet: UserSessionData = {
          ...(req.user as UserSessionData),
          isCore: req.session[CORE_SIGN_IN] === true,
        };
        if (!tokenSet.isCore && !isLinkedAccount(req, tokenSet.tenantId, tokenSet.id)) {
          logger.warn(
            `Refused multi-tenant sign in of user (ID: ${tokenSet.id}) on client '${client.id}': the account isn't ` +
              `the linked account of the session's core user.`,
            context,
          );
          res.redirect(withError(client.failureRedirectUrl, 'account_mismatch'));
          return;
        }

        const isFirst = getTokenSets(req).length === 0;
        const finish = (regenerateErr?: unknown) => {
          try {
            if (regenerateErr) {
              throw regenerateErr;
            }
            addTokenSet(req, res, tokenSet, isFirst);
            logger.info(
              `Signed in user (ID: ${tokenSet.id}) on client '${client.id}' to a multi-tenant session.`,
              context,
            );
            res.redirect(client.successRedirectUrl);
          } catch (finishErr) {
            next(finishErr);
          }
        };

        if (isFirst) {
          req.session.regenerate(finish);
        } else {
          finish();
        }
      });
    } catch (err) {
      next(err);
    }
  };
}

export function getSession(req: Request, res: Response) {
  const tokenSets = getTokenSets(req);
  if (tokenSets.length === 0) {
    res.sendStatus(401);
    return;
  }

  const { id, name, email } = getPrimaryTokenSet(req);
  res.send({
    id,
    name,
    email,
    tenants: tokenSets.map(({ tenantId, isCore, roles, refreshExp, authenticatedBy }) => ({
      tenantId: isCore ? CORE_REALM : tenantId.toString(),
      roles,
      expiry: new Date(refreshExp * 1000),
      authenticatedBy,
    })),
  });
}

export function logout(req: Request, res: Response, next: NextFunction) {
  req.session.destroy((err) => (err ? next(err) : res.redirect('/')));
}

export const assertSignedIn: RequestHandler = (req, res, next) => {
  if (getTokenSets(req).length === 0) {
    res.sendStatus(401);
  } else {
    next();
  }
};

/**
 * Uses the token set of the tenant in the path for the request, so it is proxied with that tenant's token and the
 * configuration of that tenant.
 */
export function useTenantTokenSet(tenantService: TenantService): RequestHandler {
  return async function (req, _res, next) {
    try {
      const { tenant: tenantValue } = req.params;
      let tokenSet: UserSessionData;
      if (tenantValue === CORE_REALM) {
        tokenSet = getCoreTokenSet(req);
      } else {
        const tenant = await resolveTenant(tenantService, tenantValue);
        if (!tenant) {
          throw new NotFoundError('tenant', tenantValue);
        }
        req.tenant = tenant;
        tokenSet = getTokenSet(req, tenant.id);
      }

      if (!tokenSet) {
        throw new UnauthorizedError('The user is not signed in to the tenant on this session.');
      }

      // Not yet the user of the request: the configuration is chosen by the tenant, and the core realm has none.
      req[TOKEN_SET] = tokenSet;
      next();
    } catch (err) {
      next(err);
    }
  };
}

// A core realm token set leads the session, so the session ends if it can't be refreshed.
async function refreshForProxy(
  accessServiceUrl: URL,
  logger: Logger,
  client: AuthenticationClient,
  req: Request,
  tokenSet: UserSessionData,
): Promise<string> {
  try {
    return await refreshTokenSet(accessServiceUrl, logger, client, req, tokenSet);
  } catch (err) {
    if (tokenSet.isCore) {
      await new Promise((resolve) => req.session.destroy(resolve));
    }
    throw err;
  }
}

export function proxyRequest(accessServiceUrl: URL, directory: ServiceDirectory, logger: Logger): RequestHandler {
  return async function (req, res, next) {
    try {
      const { id } = req.params;
      const tokenSet = req[TOKEN_SET] as UserSessionData;
      req.user = tokenSet;

      const config = await req.getConfiguration<TokenHandlerConfiguration, TokenHandlerConfiguration>();
      const client = getClient(config, tokenSet.authenticatedBy, tokenSet.isCore);
      const target = client?.targets[id];
      if (!target) {
        throw new NotFoundError('target', id);
      }

      const proxy = getTargetProxy(logger, client, directory, target, (proxyReq, proxyTokenSet) =>
        refreshForProxy(accessServiceUrl, logger, client, proxyReq, proxyTokenSet),
      );
      const handler = await proxy.getProxyHandler();
      handler(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

// Only core realm users register clients through these endpoints; the role alone isn't enough for tenant users.
export function assertCoreAdmin(operation: string): RequestHandler {
  return function (req, _res, next) {
    const user = req.user;
    if (!user?.isCore || !isAllowedUser(user, undefined, ServiceRoles.Admin, true)) {
      next(new UnauthorizedUserError(operation, user));
    } else {
      next();
    }
  };
}

// The tenant in the tenantId query and its client of the core configuration; a tenant's own clients aren't included.
async function getTenantCoreClient(
  req: Request,
  tenantService: TenantService,
): Promise<{ tenant: Tenant; client: AuthenticationClient }> {
  const { id } = req.params;
  const tenantIdValue = req.query.tenantId;
  // Validation already rejects repeated values; checked here too so the value is known to be one string.
  if (typeof tenantIdValue !== 'string') {
    throw new InvalidOperationError('Query parameter tenantId must be a single tenant URN.');
  }
  const tenant = await resolveTenant(tenantService, tenantIdValue);
  if (!tenant) {
    throw new NotFoundError('tenant', tenantIdValue);
  }

  const config = await req.getConfiguration<TokenHandlerConfiguration, TokenHandlerConfiguration>(tenant.id);
  const client = config?.getClient(id);
  if (!client?.core) {
    throw new NotFoundError('client', id);
  }
  return { tenant, client };
}

export function getTenantClientRegistration(tenantService: TenantService): RequestHandler {
  return async function (req, res, next) {
    try {
      const { client } = await getTenantCoreClient(req, tenantService);
      // Credentials are lazy loaded, so they must be requested to know if the client is registered.
      const credentials = await client.getCredentials();
      res.send({ registered: !!credentials?.clientId });
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Registers a client of the core configuration in a tenant's realm, so that platform services such as tenant-service
 * can set up a platform application's client for every tenant. A tenant's own clients are registered by its admins.
 */
export function registerTenantClient(tenantService: TenantService, eventService: EventService): RequestHandler {
  return async function (req, res, next) {
    try {
      const { tenant, client } = await getTenantCoreClient(req, tenantService);
      const { clientId } = await client.register(tenant, req.body.registrationToken);
      res.send({ registered: !!clientId });

      eventService.send(clientRegistered(client, req.user));
    } catch (err) {
      next(err);
    }
  };
}

export function registerCoreRealmClient(logger: Logger): RequestHandler {
  return async function (req, res, next) {
    try {
      const { id } = req.params;
      const config = await req.getConfiguration<CoreRealmConfiguration, CoreRealmConfiguration>();
      const client = config?.getCoreRealmClient?.(id);
      if (!client) {
        throw new NotFoundError('client', id);
      }

      const { clientId } = await client.register({ realm: CORE_REALM } as Tenant, req.body.registrationToken);
      logger.info(`Registered client '${id}' in the core realm for user (ID: ${req.user.id}).`, {
        context: 'MultiTenantRouter',
      });
      res.send({ registered: !!clientId });
    } catch (err) {
      next(err);
    }
  };
}

export function createMultiTenantRouter({
  accessServiceUrl,
  configurationHandler,
  coreStrategy,
  coreRealmRepository,
  directory,
  eventService,
  logger,
  passport,
  platformDirectory,
  tenantService,
}: RouterOptions): Router {
  const router = Router();

  // Rate limit to 100 requests per 5 minute window (20 per minute), as for the other sign in endpoints.
  const rateLimitHandler = rateLimit({
    windowMs: 5 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  router.get(
    '/clients/:id/auth',
    createValidationHandler(
      param('id').isString().isLength({ min: 1, max: 50 }),
      query('callbackUrl').isString().isURL(REDIRECT_URI_OPTIONS).isLength({ max: 2048 }),
      query('tenant').optional({ checkFalsy: true }).isString().isLength({ min: 1, max: 100 }),
    ),
    rateLimitHandler,
    createSignInTenantHandler(tenantService, 'initiate'),
    configurationHandler,
    getAuthenticationClient(),
    keepTenantInSession,
    assertMember({ accessServiceUrl, coreRealmRepository, directory: platformDirectory, logger }),
    startSignIn(accessServiceUrl, passport),
  );

  router.get(
    '/clients/:id/callback',
    createValidationHandler(param('id').isString().isLength({ min: 1, max: 50 })),
    rateLimitHandler,
    createSignInTenantHandler(tenantService, 'complete'),
    configurationHandler,
    getAuthenticationClient(),
    completeSignIn(accessServiceUrl, passport, logger),
  );

  router.get('/logout', rateLimitHandler, logout);

  router.post(
    '/clients/:id/core-registration',
    json({ limit: '1mb' }),
    createValidationHandler(
      param('id').isString().isLength({ min: 1, max: 50 }),
      body('registrationToken').isString().isLength({ min: 1, max: 8192 }),
    ),
    passport.authenticate(coreStrategy, { session: false }),
    assertCoreAdmin('register client in core realm'),
    configurationHandler,
    registerCoreRealmClient(logger),
  );

  router.post(
    '/clients/:id/registrations',
    json({ limit: '1mb' }),
    createValidationHandler(
      param('id').isString().isLength({ min: 1, max: 50 }),
      tenantIdQuery(),
      body('registrationToken').isString().isLength({ min: 1, max: 8192 }),
    ),
    passport.authenticate(coreStrategy, { session: false }),
    assertCoreAdmin('register client for tenant'),
    configurationHandler,
    registerTenantClient(tenantService, eventService),
  );

  router.get(
    '/clients/:id/registrations',
    createValidationHandler(param('id').isString().isLength({ min: 1, max: 50 }), tenantIdQuery()),
    passport.authenticate(coreStrategy, { session: false }),
    assertCoreAdmin('get client registration for tenant'),
    configurationHandler,
    getTenantClientRegistration(tenantService),
  );

  router.get('/session', getSession);

  router.all(
    '/tenants/:tenant/targets/:id/*',
    assertSignedIn,
    csrfHandler,
    createValidationHandler(
      param('tenant').isString().isLength({ min: 1, max: 100 }),
      param('id').isString().isLength({ min: 1, max: 50 }),
    ),
    useTenantTokenSet(tenantService),
    configurationHandler,
    proxyRequest(accessServiceUrl, directory, logger),
  );

  return router;
}
