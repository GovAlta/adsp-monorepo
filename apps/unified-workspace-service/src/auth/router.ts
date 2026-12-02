import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  pkce,
  randomToken,
  authUrl,
  exchangeCode,
  extractClaims,
  logoutUrl,
  revokeRefreshToken,
  CALLBACK_PATH,
} from './oidc';
import { createHmac } from 'crypto';
import { getPlatformRole, type PlatformRole } from '../session/router';

const LOGIN_COOKIE = 'oidc_login';
const LOGIN_TTL_MS = 5 * 60 * 1000;

declare module 'express-session' {
  interface SessionData {
    user?: {
      sub: string;
      email?: string;
      name?: string;
      roles: string[];
      platformRole: PlatformRole;
    };
    accessToken?: string;
    idToken?: string;
    refreshToken?: string;
  }
}

export function createAuthRouter(): Router {
  const router = Router();

  // GET /api/auth/config — tells the SPA which auth mode is active.
  router.get('/config', (_req: Request, res: Response) => {
    res.json({ mode: 'oidc', loginPath: '/api/auth/login' });
  });

  // GET /api/auth/login — start PKCE flow.
  router.get('/login', (req: Request, res: Response) => {
    const { verifier, challenge } = pkce();
    const state = randomToken();
    const nonce = randomToken();
    const payload = JSON.stringify({ verifier, state, nonce, exp: Date.now() + LOGIN_TTL_MS });
    const secret = process.env.SESSION_SECRET || 'dev-secret';
    const signed =
      Buffer.from(payload).toString('base64url') +
      '.' +
      createHmac('sha256', secret).update(payload).digest('base64url');
    res.cookie(LOGIN_COOKIE, signed, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: LOGIN_TTL_MS,
      path: CALLBACK_PATH,
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    });
    res.redirect(authUrl({ challenge, state, nonce }));
  });

  // GET /api/auth/callback — exchange code, set session.
  router.get('/callback', async (req: Request, res: Response) => {
    const fail = (reason: string) => {
      console.error(`auth callback failed: ${reason}`);
      res.clearCookie(LOGIN_COOKIE, { path: CALLBACK_PATH });
      res.redirect('/?auth_error=login_failed');
    };

    const realmError = typeof req.query.error === 'string' ? req.query.error : null;
    if (realmError) {
      fail(`realm error: ${realmError}`);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : null;
    const state = typeof req.query.state === 'string' ? req.query.state : null;
    if (!code || !state) {
      fail('missing code or state');
      return;
    }

    const rawCookie = (req.cookies as Record<string, string>)?.[LOGIN_COOKIE];
    if (!rawCookie) {
      fail('no login cookie');
      return;
    }

    let loginState: { verifier: string; state: string; nonce: string; exp: number };
    try {
      const secret = process.env.SESSION_SECRET || 'dev-secret';
      const [payloadB64, sig] = rawCookie.split('.');
      const payload = Buffer.from(payloadB64, 'base64url').toString();
      const expected = createHmac('sha256', secret).update(payload).digest('base64url');
      if (sig !== expected) throw new Error('signature mismatch');
      loginState = JSON.parse(payload);
      if (Date.now() > loginState.exp) throw new Error('login cookie expired');
    } catch (e) {
      fail(`invalid login cookie: ${(e as Error).message}`);
      return;
    }

    if (loginState.state !== state) {
      fail('state mismatch');
      return;
    }
    res.clearCookie(LOGIN_COOKIE, { path: CALLBACK_PATH });

    let tokens;
    try {
      tokens = await exchangeCode(code, loginState.verifier);
    } catch (e) {
      fail(`token exchange: ${(e as Error).message}`);
      return;
    }

    let user;
    try {
      user = extractClaims(tokens.idToken, tokens.accessToken);
    } catch (e) {
      fail(`claim extraction: ${(e as Error).message}`);
      return;
    }

    const platformRole = await getPlatformRole(user.email ?? '', user.roles).catch(() => 'none' as const);
    req.session.user = { ...user, platformRole };
    req.session.accessToken = tokens.accessToken;
    req.session.idToken = tokens.idToken;
    req.session.refreshToken = tokens.refreshToken;
    req.session.save((err) => {
      if (err) {
        fail(`session save: ${String(err)}`);
        return;
      }
      res.redirect('/');
    });
  });

  // POST /api/auth/logout — revoke token server-side, destroy session, return Keycloak logout URL.
  router.post('/logout', async (req: Request, res: Response) => {
    const refreshToken = req.session?.refreshToken;
    const idToken = req.session?.idToken;
    if (refreshToken) {
      await revokeRefreshToken(refreshToken).catch(() => {});
    }
    const url = logoutUrl(idToken);
    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.json({ ok: true, realmLogoutUrl: url });
    });
  });

  // GET /api/auth/me — current session user, 401 if none.
  router.get('/me', (req: Request, res: Response) => {
    const user = req.session.user;
    if (!user) {
      res.status(401).json({ error: 'authentication required' });
      return;
    }
    res.json({ user });
  });

  return router;
}
