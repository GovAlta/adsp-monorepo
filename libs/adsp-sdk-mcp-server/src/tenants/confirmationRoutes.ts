import { HttpRequestError } from '@abgov/adsp-cli';
import * as express from 'express';
import type { ServerSignIn } from '../signIn/serverSignIn';
import { canCreateTenants } from './createRoles';
import { hasNoTenantsLeft, tenantCount } from './creationLimit';
import type { CreationConfirmations, TenantConfirmation } from './creationConfirmations';
import type { TenantServiceClient } from './tenantService';

// 32 random bytes, base64url: the only states and form tokens the server issues.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAX_FORM_BYTES = 1024;

const LINK_EXPIRED =
  'This confirmation link has expired or was already used. Return to your AI client and ask it to create the tenant again.';
const CANCELLED = 'Tenant creation was cancelled; nothing was created. Return to your AI client.';
const SIGN_IN_EXPIRED =
  'Your ADSP sign-in expired before the tenant was created. Return to your AI client and ask it to create the tenant again.';
const NO_ROLE =
  "Your ADSP account can't create tenants. Ask the ADSP team for the beta-tester role, then ask your AI client again.";
const NAME_REFUSED =
  'tenant-service refused the name; another tenant may have taken it. Return to your AI client and choose another name.';
const LIMIT_REACHED = (limit: number, used: number) =>
  `You can create up to ${tenantCount(limit)} and you already administer ${used}, so nothing was created. ` +
  'To create another, ask the ADSP team to raise the limit or remove one of your tenants.';
const UNAVAILABLE = 'Tenant creation is unavailable right now. Return to your AI client and try again shortly.';
const MAY_HAVE_BEEN_CREATED =
  'ADSP returned an error, and the tenant may have been created. Return to your AI client and ask it to check by name before trying again.';

const PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
};

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function sendPage(res: express.Response, status: number, body: string): void {
  res
    .status(status)
    .set(PAGE_HEADERS)
    .type('html')
    .send(
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Create an ADSP tenant</title></head>' +
        `<body>${body}</body></html>`,
    );
}

const sendMessage = (res: express.Response, status: number, message: string) =>
  sendPage(res, status, `<p>${message}</p>`);

function confirmationPage({ name, environment }: TenantConfirmation, formToken: string, action: string): string {
  return (
    '<h1>Create an ADSP tenant?</h1>' +
    `<p>Name: <strong>${escapeHtml(name)}</strong></p>` +
    `<p>Environment: <strong>${escapeHtml(environment)}</strong></p>` +
    "<p>You become this tenant's administrator. Only the ADSP team can archive it.</p>" +
    `<form method="post" action="${action}">` +
    `<input type="hidden" name="token" value="${formToken}">` +
    '<button type="submit" name="action" value="create">Create</button> ' +
    '<button type="submit" name="action" value="cancel">Cancel</button>' +
    '</form>'
  );
}

/** Express 4 doesn't catch a rejected async handler, so without this a store outage would leave the browser waiting. */
async function answeringFailures(res: express.Response, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch {
    console.error('[adsp-sdk-mcp-server] Tenant confirmation failed: the sign-in store or sign-in is unavailable.');
    if (!res.headersSent) {
      sendMessage(res, 503, UNAVAILABLE);
    }
  }
}

function readToken(value: unknown): string | undefined {
  return typeof value === 'string' && TOKEN_PATTERN.test(value) ? value : undefined;
}

export interface ConfirmationRoutesOptions {
  confirmations: CreationConfirmations;
  signIn: ServerSignIn;
  tenants: TenantServiceClient;
  /** Tells the caller's client that the confirmation link was answered, so it retries create_tenant. */
  notify: (callerSub: string, elicitationId: string) => void;
  coreRealm: string;
  serverClientId: string;
  publicUrl: string;
}

export interface ConfirmationRoutes {
  /** Mounted at /tenants. GET never creates anything; only the page's POST does. */
  router: express.Router;
  /** For /oauth/callback, once the browser has signed in as the confirmation's caller. */
  showConfirmation(state: string, res: express.Response): Promise<void>;
}

/** The page that stands between an agent's create_tenant call and the tenant: only a signed-in person can submit it. */
export function createConfirmationRoutes({
  confirmations,
  signIn,
  tenants,
  notify,
  coreRealm,
  serverClientId,
  publicUrl,
}: ConfirmationRoutesOptions): ConfirmationRoutes {
  const tokenRequestFor = (callerSub: string) => ({ callerSub, realm: coreRealm, clientId: serverClientId });

  async function create(confirmation: TenantConfirmation, res: express.Response): Promise<void> {
    let accessToken: string;
    try {
      ({ accessToken } = await signIn.getToken(tokenRequestFor(confirmation.callerSub)));
    } catch {
      sendMessage(res, 400, SIGN_IN_EXPIRED);
      return;
    }

    try {
      const tenant = await tenants.create(accessToken, confirmation.name);
      await confirmations.recordCreated(confirmation.callerSub, confirmation.name, tenant.id);
      notify(confirmation.callerSub, confirmation.elicitationId);
      sendMessage(
        res,
        200,
        `${escapeHtml(confirmation.name)} is being created. Return to your AI client; it can check when the tenant is ready.`,
      );
    } catch (err) {
      const status = err instanceof HttpRequestError ? err.status : undefined;
      console.error(`[adsp-sdk-mcp-server] Tenant creation failed with status ${status ?? 'unknown'}.`);
      if (status === 401 || status === 403) {
        sendMessage(res, 400, NO_ROLE);
      } else if (status === 429) {
        // tenant-service's reason names the limit, which this server doesn't know.
        sendMessage(res, 429, escapeHtml((err as Error).message));
      } else if (status === 400) {
        sendMessage(res, 400, NAME_REFUSED);
      } else {
        sendMessage(res, 502, MAY_HAVE_BEEN_CREATED);
      }
    }
  }

  const router = express.Router();

  router.get('/confirm', (req, res) =>
    answeringFailures(res, async () => {
      const state = readToken(req.query['state']);
      const confirmation = state && (await confirmations.find(state));
      if (!state || !confirmation) {
        sendMessage(res, 400, LINK_EXPIRED);
        return;
      }
      const pageSignIn = await signIn.beginPageSignIn(tokenRequestFor(confirmation.callerSub), {
        page: 'tenant-confirmation',
        id: state,
      });
      res.set(PAGE_HEADERS).redirect(302, `${publicUrl}/oauth/start?state=${pageSignIn}`);
    }),
  );

  router.post('/confirm', express.urlencoded({ extended: false, limit: MAX_FORM_BYTES }), (req, res) =>
    answeringFailures(res, async () => {
      const formToken = readToken(req.body?.token);
      if (!formToken) {
        sendMessage(res, 400, LINK_EXPIRED);
        return;
      }
      if (req.body.action === 'cancel') {
        await confirmations.cancel(formToken);
        sendMessage(res, 200, CANCELLED);
        return;
      }
      if (req.body.action !== 'create') {
        sendMessage(res, 400, LINK_EXPIRED);
        return;
      }
      const confirmation = await confirmations.confirm(formToken);
      if (!confirmation) {
        sendMessage(res, 400, LINK_EXPIRED);
        return;
      }
      await create(confirmation, res);
    }),
  );

  return {
    router,
    showConfirmation: (state, res) =>
      answeringFailures(res, async () => {
        const confirmation = await confirmations.find(state);
        if (confirmation) {
          // The page's sign-in may be the caller's first, so the role is checked here, not only by the tool.
          const token = await signIn.findToken(tokenRequestFor(confirmation.callerSub));
          if (!token || !canCreateTenants(token.accessToken)) {
            sendMessage(res, 400, token ? NO_ROLE : SIGN_IN_EXPIRED);
            return;
          }
          const limit = await tenants.getCreationLimit(token.accessToken);
          if (hasNoTenantsLeft(limit)) {
            sendMessage(res, 429, LIMIT_REACHED(limit.limit, limit.used));
            return;
          }
        }
        const formToken = confirmation && (await confirmations.issueFormToken(state));
        if (!confirmation || !formToken) {
          sendMessage(res, 400, LINK_EXPIRED);
          return;
        }
        sendPage(res, 200, confirmationPage(confirmation, formToken, `${publicUrl}/tenants/confirm`));
      }),
  };
}
