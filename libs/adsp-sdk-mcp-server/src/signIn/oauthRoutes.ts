import * as express from 'express';
import { PageSignInTarget, ServerSignIn, SignInFailedError, SignInLinkExpiredError } from './serverSignIn';

/** Renders the page a page sign-in was started for, once the browser has signed in as the caller it was started for. */
export type SignInPages = Record<PageSignInTarget['page'], (id: string, res: express.Response) => Promise<void>>;

// 32 random bytes, base64url: the only states the server issues.
const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const SIGNED_IN = 'You are signed in to ADSP. Return to your AI client; it can carry on now.';
const LINK_EXPIRED =
  'This sign-in link has expired or was already used. Return to your AI client and try again to get a new one.';
const SIGN_IN_FAILED = 'Sign-in did not complete. Return to your AI client and try again.';
const SIGN_IN_UNAVAILABLE = 'Sign-in is unavailable right now. Return to your AI client and try again shortly.';

function readState(req: express.Request): string | undefined {
  const state = req.query['state'];
  return typeof state === 'string' && STATE_PATTERN.test(state) ? state : undefined;
}

/** Static text only: nothing from the request is ever written into the page. */
function sendPage(res: express.Response, status: number, message: string): void {
  res
    .status(status)
    .type('html')
    .send(
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>ADSP sign-in</title></head>' +
        `<body><p>${message}</p></body></html>`,
    );
}

/** Browser routes of the server's own sign-in. Bound to a pending sign-in by `state`, so they take no bearer token. */
export function createOAuthRouter(signIn: ServerSignIn, pages?: SignInPages): express.Router {
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });

  router.get('/start', async (req, res) => {
    const state = readState(req);
    const authorizationUrl = state && (await signIn.authorizationUrl(state));
    if (!authorizationUrl) {
      sendPage(res, 400, LINK_EXPIRED);
      return;
    }
    res.redirect(302, authorizationUrl);
  });

  router.get('/callback', async (req, res) => {
    const state = readState(req);
    if (!state) {
      sendPage(res, 400, LINK_EXPIRED);
      return;
    }
    const code = req.query['code'];
    if (req.query['error'] !== undefined || typeof code !== 'string' || !code) {
      await signIn.cancelSignIn(state);
      sendPage(res, 400, SIGN_IN_FAILED);
      return;
    }

    try {
      const returnTo = await signIn.completeSignIn(state, code);
      if (!returnTo) {
        sendPage(res, 200, SIGNED_IN);
        return;
      }
      const showPage = pages?.[returnTo.page];
      if (!showPage) {
        sendPage(res, 400, SIGN_IN_FAILED);
        return;
      }
      await showPage(returnTo.id, res);
    } catch (err) {
      if (err instanceof SignInFailedError) {
        console.error(`[adsp-sdk-mcp-server] Sign-in failed: ${err.message}.`);
        sendPage(res, 400, err instanceof SignInLinkExpiredError ? LINK_EXPIRED : SIGN_IN_FAILED);
        return;
      }
      console.error('[adsp-sdk-mcp-server] Sign-in could not reach Keycloak.');
      sendPage(res, 502, SIGN_IN_UNAVAILABLE);
    }
  });

  return router;
}
