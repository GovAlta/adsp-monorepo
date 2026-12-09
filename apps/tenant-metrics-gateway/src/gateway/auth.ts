import { Request, RequestHandler, Router } from 'express';
import { decode } from 'jsonwebtoken';
import { Logger } from 'winston';
import { GrantStore } from './grants';
import { CoreOidcClient, createPkce, randomToken } from './oidc';
import { SESSION_COOKIE } from './session';
import { GatewayUser } from './types';

const LOG_CONTEXT = { context: 'GatewayAuth' };
export const SIGNED_OUT_PATH = '/gateway/signed-out';

// Only paths on the gateway itself, so the sign-in can't be used to send users to another site.
export function safeReturnTo(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/';
}

function promisify(run: (done: (err?: unknown) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => run((err) => (err ? reject(err) : resolve())));
}

function signInFailed(req: Request, reason: string, logger: Logger) {
  logger.warn(`Sign-in callback refused: ${reason}.`, LOG_CONTEXT);
  delete req.session.pending;
}

interface AuthRouterProps {
  logger: Logger;
  oidc: CoreOidcClient;
  grantStore: GrantStore;
  gatewayUrl: string;
}

export function startSignIn(oidc: CoreOidcClient): RequestHandler {
  return async (req, res, next) => {
    try {
      const { verifier, challenge } = createPkce();
      const state = randomToken();
      const nonce = randomToken();
      req.session.pending = { state, nonce, verifier, returnTo: safeReturnTo(req.query.returnTo) };
      await promisify((done) => req.session.save(done));
      res.redirect(oidc.authorizationUrl({ state, nonce, challenge }));
    } catch (err) {
      next(err);
    }
  };
}

export function completeSignIn(logger: Logger, oidc: CoreOidcClient): RequestHandler {
  return async (req, res, next) => {
    try {
      const { code, state, error } = req.query;
      const pending = req.session.pending;
      if (error || typeof code !== 'string' || !pending || state !== pending.state) {
        signInFailed(req, error ? `Keycloak returned ${error}` : 'missing code or unknown state', logger);
        res.status(400).type('text').send('Sign-in could not be completed. Open the dashboard again to retry.');
        return;
      }

      const tokens = await oidc.exchangeCode(code, pending.verifier);
      const claims = decode(tokens.idToken ?? '') as { sub?: string; nonce?: string; name?: string } | null;
      if (!claims?.sub || claims.nonce !== pending.nonce) {
        signInFailed(req, 'ID token missing or nonce mismatch', logger);
        res.status(400).type('text').send('Sign-in could not be completed. Open the dashboard again to retry.');
        return;
      }

      const user: GatewayUser = { sub: claims.sub, login: `core:${claims.sub}`, name: claims.name || claims.sub };
      // A new session ID after sign-in, so an ID set before it can't be used to take over the session.
      await promisify((done) => req.session.regenerate(done));
      req.session.user = user;
      req.session.tokens = tokens;
      await promisify((done) => req.session.save(done));

      logger.info(`Signed in ${user.login}.`, { ...LOG_CONTEXT, user: user.login });
      res.redirect(pending.returnTo);
    } catch (err) {
      next(err);
    }
  };
}

export function signOut(
  logger: Logger,
  oidc: CoreOidcClient,
  grantStore: GrantStore,
  gatewayUrl: string,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const login = req.session.user?.login;
      const idToken = req.session.tokens?.idToken;
      // Removed first, so the tenant metrics filter stops answering for the user right away.
      if (login) {
        await grantStore.remove(login);
      }
      await promisify((done) => req.session.destroy(done));
      res.clearCookie(SESSION_COOKIE);
      if (login) {
        logger.info(`Signed out ${login}.`, { ...LOG_CONTEXT, user: login });
      }
      // Ends the core realm session too, so the next visit signs in again.
      res.redirect(oidc.logoutUrl(idToken, new URL(SIGNED_OUT_PATH, gatewayUrl).href));
    } catch (err) {
      next(err);
    }
  };
}

export function createAuthRouter({ logger, oidc, grantStore, gatewayUrl }: AuthRouterProps): Router {
  const router = Router();
  router.get('/login', startSignIn(oidc));
  router.get('/callback', completeSignIn(logger, oidc));
  router.get('/logout', signOut(logger, oidc, grantStore, gatewayUrl));
  router.get('/signed-out', (_req, res) => {
    res.type('text').send('You are signed out of tenant metrics.');
  });
  return router;
}
