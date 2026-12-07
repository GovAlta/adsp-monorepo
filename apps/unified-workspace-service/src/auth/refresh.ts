import type { RequestHandler } from 'express';
import * as jwt from 'jsonwebtoken';
import { refreshTokens } from './oidc';
import './session';

const REFRESH_BEFORE_EXPIRY_MS = 30_000;

// One refresh per session at a time, so parallel requests don't each spend the refresh token.
const refreshing = new Map<string, ReturnType<typeof refreshTokens>>();

function expiresSoon(token: string): boolean {
  const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
  return exp !== undefined && exp * 1000 - Date.now() < REFRESH_BEFORE_EXPIRY_MS;
}

// The workspace calls ADSP services with the user's own access token, so it's refreshed before it expires. If
// Keycloak refuses, the session ends and the user is signed out.
export const refreshAccessToken: RequestHandler = async (req, _res, next) => {
  const { accessToken, refreshToken } = req.session ?? {};
  if (!accessToken || !expiresSoon(accessToken)) {
    next();
    return;
  }

  try {
    if (!refreshToken) {
      throw new Error('No refresh token in session');
    }
    let pending = refreshing.get(req.sessionID);
    if (!pending) {
      pending = refreshTokens(refreshToken).finally(() => refreshing.delete(req.sessionID));
      refreshing.set(req.sessionID, pending);
    }
    const tokens = await pending;
    req.session.accessToken = tokens.accessToken;
    req.session.refreshToken = tokens.refreshToken ?? refreshToken;
    req.session.idToken = tokens.idToken ?? req.session.idToken;
    next();
  } catch {
    req.session.destroy(() => next());
  }
};
