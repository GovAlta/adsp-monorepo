import { Request, RequestHandler, Response } from 'express';
import { Logger } from 'winston';
import { Grant, GrantStore, toGrants } from './grants';
import { MembershipsClient } from './memberships';
import { CoreOidcClient } from './oidc';
import { SESSION_COOKIE } from './session';
import { TokenSet } from './types';

const LOG_CONTEXT = { context: 'GatewayAccess' };
// The access token is refreshed when it has less than this left, so the memberships call doesn't use an expired one.
const REFRESH_MARGIN_MS = 60000;

// The core realm refused the refresh token: the user signed out elsewhere, or was disabled or removed.
export class SessionEndedError extends Error {}

interface CheckResult {
  tokens: TokenSet;
  grants: Grant[];
  checkedAt: number;
}

interface AccessHandlerProps {
  logger: Logger;
  oidc: CoreOidcClient;
  memberships: MembershipsClient;
  grantStore: GrantStore;
  // `<gateway client ID>:tenant-metrics-viewer`, as memberships list it.
  viewerRole: string;
  recheckMs: number;
  grantTtlMs: number;
}

// A browser opening a page, rather than a script call from Grafana.
export const wantsPage = (req: Request): boolean => req.method === 'GET' && req.accepts(['html', 'json']) === 'html';

export const activeGrants = (req: Request, now = Date.now()): Grant[] =>
  (req.session.grants ?? []).filter(({ expiresAt }) => expiresAt > now);

function signInRequired(req: Request, res: Response) {
  if (wantsPage(req)) {
    res.redirect(`/gateway/login?returnTo=${encodeURIComponent(req.originalUrl)}`);
  } else {
    res.status(401).json({ errorMessage: 'Sign in to view tenant metrics.' });
  }
}

export function noAccess(req: Request, res: Response, status: number, message: string): void {
  if (wantsPage(req)) {
    res.status(status).type('text').send(message);
  } else {
    res.status(status).json({ errorMessage: message });
  }
}

/**
 * Lets a request through only for a signed-in user with at least one active grant. Grants are checked again on the
 * first request after `recheckMs` (memberships with the user's own core realm token, refreshed when needed), saved
 * for the tenant metrics filter, and expire after `grantTtlMs`, so they lapse on their own when the user goes idle.
 */
export function createAccessHandler({
  logger,
  oidc,
  memberships,
  grantStore,
  viewerRole,
  recheckMs,
  grantTtlMs,
}: AccessHandlerProps): RequestHandler {
  // Requests of the same session wait for one check instead of each calling Keycloak and tenant service.
  const checks = new Map<string, Promise<CheckResult>>();

  async function freshTokens(tokens: TokenSet): Promise<TokenSet> {
    if (tokens.expiresAt - Date.now() > REFRESH_MARGIN_MS) {
      return tokens;
    }
    if (!tokens.refreshToken) {
      throw new SessionEndedError('No refresh token.');
    }
    try {
      const refreshed = await oidc.refresh(tokens.refreshToken);
      return {
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt,
        refreshToken: refreshed.refreshToken ?? tokens.refreshToken,
        idToken: refreshed.idToken ?? tokens.idToken,
      };
    } catch (err) {
      const status = err.response?.status;
      if (status === 400 || status === 401) {
        throw new SessionEndedError(`Refresh refused with status ${status}.`);
      }
      throw err;
    }
  }

  async function check(login: string, sessionTokens: TokenSet, previous: Grant[]): Promise<CheckResult> {
    const tokens = await freshTokens(sessionTokens);
    const checkedAt = Date.now();
    const grants = toGrants(await memberships.findMemberships(tokens.accessToken), viewerRole, checkedAt, grantTtlMs);
    await grantStore.save(login, grants, grantTtlMs);

    const before = new Set(previous.map(({ tenantId }) => tenantId));
    const after = new Set(grants.map(({ tenantId }) => tenantId));
    const added = [...after].filter((id) => !before.has(id));
    const removed = [...before].filter((id) => !after.has(id));
    if (added.length || removed.length) {
      logger.info(`Grants of ${login} changed: added [${added.join(', ')}], removed [${removed.join(', ')}].`, {
        ...LOG_CONTEXT,
        user: login,
      });
    }
    return { tokens, grants, checkedAt };
  }

  return async (req, res, next) => {
    const user = req.session.user;
    if (!user || !req.session.tokens) {
      signInRequired(req, res);
      return;
    }

    const checkedAt = req.session.grantsCheckedAt ?? 0;
    if (Date.now() - checkedAt >= recheckMs) {
      try {
        let pending = checks.get(req.sessionID);
        if (!pending) {
          pending = check(user.login, req.session.tokens, req.session.grants ?? []).finally(() =>
            checks.delete(req.sessionID),
          );
          checks.set(req.sessionID, pending);
        }
        const result = await pending;
        req.session.tokens = result.tokens;
        req.session.grants = result.grants;
        req.session.grantsCheckedAt = result.checkedAt;
      } catch (err) {
        if (err instanceof SessionEndedError) {
          logger.info(`Session of ${user.login} ended: ${err.message}`, { ...LOG_CONTEXT, user: user.login });
          await grantStore
            .remove(user.login)
            .catch((removeErr) => logger.warn(`Failed to remove grants of ${user.login}: ${removeErr.message}`));
          req.session.destroy(() => {
            res.clearCookie(SESSION_COOKIE);
            signInRequired(req, res);
          });
          return;
        }
        // Grants already given stay until they expire, so a short tenant service or Keycloak outage doesn't sign
        // everyone out; the next request tries again.
        logger.warn(`Failed to check grants of ${user.login}: ${err.message}`, { ...LOG_CONTEXT, user: user.login });
        if (activeGrants(req).length === 0) {
          noAccess(req, res, 503, 'Tenant metrics access could not be checked. Try again in a minute.');
          return;
        }
      }
    }

    if (activeGrants(req).length === 0) {
      noAccess(
        req,
        res,
        403,
        "You don't have access to metrics of any tenant. A tenant administrator has it through the tenant-admin role.",
      );
      return;
    }
    next();
  };
}

// The signed-in user and their active grants, with how long each has left.
export const getStatus: RequestHandler = (req, res) => {
  const now = Date.now();
  res.json({
    user: req.session.user?.login,
    name: req.session.user?.name,
    checkedAt: req.session.grantsCheckedAt ? new Date(req.session.grantsCheckedAt).toISOString() : null,
    grants: activeGrants(req, now).map(({ tenantId, name, expiresAt }) => ({
      tenantId,
      name,
      expiresInSeconds: Math.round((expiresAt - now) / 1000),
    })),
  });
};
