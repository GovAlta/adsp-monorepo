import { Request, RequestHandler, Response } from 'express';
import { Logger } from 'winston';
import { Grant, GrantStore, toGrants } from './grants';
import { MembershipsClient } from './memberships';
import { CoreOidcClient } from './oidc';
import { SESSION_COOKIE } from './session';
import { GatewayUser, TokenSet } from './types';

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
  // After each check: puts the user on the tenant Grafana teams of their grants (CS-6055). A failure is logged only.
  onGrantsChecked?: (user: GatewayUser, grants: Grant[]) => Promise<void>;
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

// The session's tokens as stored now: another request of the session, on this pod or another, may have refreshed them.
function storedTokens(req: Request): Promise<TokenSet | undefined> {
  return new Promise((resolve) =>
    req.sessionStore.get(req.sessionID, (err, stored) => resolve(err ? undefined : stored?.tokens)),
  );
}

function saveSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
}

function applyCheck(req: Request, { tokens, grants, checkedAt }: CheckResult) {
  req.session.tokens = tokens;
  req.session.grants = grants;
  req.session.grantsCheckedAt = checkedAt;
}

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// What a browser shows instead: the reason, and a way out for someone signed in with another account.
function noAccessPage(status: number, message: string): string {
  const heading = status === 503 ? 'Tenant metrics is unavailable' : 'No access to tenant metrics';
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    `<head><meta charset="utf-8"><title>${heading}</title></head>`,
    '<body>',
    `<h1>${heading}</h1>`,
    `<p>${escapeHtml(message)}</p>`,
    '<p><a href="/gateway/logout">Sign out of tenant metrics</a></p>',
    '</body>',
    '</html>',
  ].join('\n');
}

export function noAccess(req: Request, res: Response, status: number, message: string): void {
  if (wantsPage(req)) {
    res.status(status).type('html').send(noAccessPage(status, message));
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
  onGrantsChecked,
}: AccessHandlerProps): RequestHandler {
  // Requests of the same session wait for one check instead of each calling Keycloak and tenant service.
  const checks = new Map<string, Promise<CheckResult>>();

  async function freshTokens(tokens: TokenSet, reloadTokens: () => Promise<TokenSet | undefined>): Promise<TokenSet> {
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
        // With refresh token rotation, Keycloak also refuses a token that another request of the session refreshed
        // first (on another pod, say). Then the session carries on with the tokens that request saved.
        const stored = await reloadTokens();
        if (stored?.refreshToken && stored.refreshToken !== tokens.refreshToken) {
          return freshTokens(stored, async () => undefined);
        }
        throw new SessionEndedError(`Refresh refused with status ${status}.`);
      }
      throw err;
    }
  }

  async function check(
    user: GatewayUser,
    sessionTokens: TokenSet,
    previous: Grant[],
    reloadTokens: () => Promise<TokenSet | undefined>,
  ): Promise<CheckResult> {
    const tokens = await freshTokens(sessionTokens, reloadTokens);
    const checkedAt = Date.now();
    const { login } = user;
    const grants = toGrants(await memberships.findMemberships(tokens.accessToken), viewerRole, checkedAt, grantTtlMs);
    await grantStore.save(login, grants, grantTtlMs);
    if (onGrantsChecked) {
      // Folder access in tenant Grafana follows the grants; a Grafana outage doesn't hold up the request.
      await onGrantsChecked(user, grants).catch((err) =>
        logger.warn(`Failed to update the tenant Grafana teams of ${login}: ${err.message}`, {
          ...LOG_CONTEXT,
          user: login,
        }),
      );
    }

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
          pending = check(user, req.session.tokens, req.session.grants ?? [], () => storedTokens(req))
            .then(async (result) => {
              // Saved before the check is let go, so the session's next request reads the new tokens instead of
              // refreshing the old ones again.
              applyCheck(req, result);
              await saveSession(req);
              return result;
            })
            .finally(() => checks.delete(req.sessionID));
          checks.set(req.sessionID, pending);
        }
        applyCheck(req, await pending);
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
        "You don't have access to the usage metrics of any tenant. Ask a tenant admin to give you the tenant-metrics-viewer role.",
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
