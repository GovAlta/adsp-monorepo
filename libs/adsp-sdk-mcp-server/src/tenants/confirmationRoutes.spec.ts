class MockHttpRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

jest.mock('@abgov/adsp-cli', () => ({ HttpRequestError: MockHttpRequestError }));

import * as express from 'express';
import type { Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { sign } from 'jsonwebtoken';
import type { ServerSignIn } from '../signIn/serverSignIn';
import { createMemorySignInStore } from '../signIn/store';
import { createConfirmationRoutes } from './confirmationRoutes';
import { createCreationConfirmations, CreationConfirmations } from './creationConfirmations';
import type { TenantServiceClient } from './tenantService';

const CORE_REALM = 'core';
const SERVER_CLIENT_ID = 'urn:ads:platform:adsp-mcp-server';
const PAGE_SIGN_IN_STATE = 'p'.repeat(43);
const PUBLIC_URL = 'https://mcp.example.test';
const tokenWithRoles = (roles: string[]) => sign({ sub: 'user-1', realm_access: { roles } }, 'test-secret');
const SERVER_TOKEN = tokenWithRoles(['beta-tester']);

describe('createConfirmationRoutes', () => {
  let signIn: jest.Mocked<ServerSignIn>;
  let tenants: jest.Mocked<TenantServiceClient>;
  let confirmations: CreationConfirmations;
  let notify: jest.Mock;
  let showConfirmation: (id: string, res: express.Response) => Promise<void>;
  let server: HttpServer;
  let base: string;
  let consoleError: jest.SpyInstance;

  beforeEach(async () => {
    signIn = {
      getToken: jest.fn().mockResolvedValue({ accessToken: SERVER_TOKEN }),
      findToken: jest.fn().mockResolvedValue({ accessToken: SERVER_TOKEN }),
      forget: jest.fn(),
      beginPageSignIn: jest.fn().mockResolvedValue(PAGE_SIGN_IN_STATE),
      authorizationUrl: jest.fn(),
      completeSignIn: jest.fn(),
      cancelSignIn: jest.fn(),
    };
    tenants = {
      isNameFree: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'tenant-1', name: 'Child Care', status: 'provisioning' }),
      get: jest.fn(),
      getCreationLimit: jest.fn().mockResolvedValue({ limit: 1, used: 0, remaining: 1 }),
    };
    confirmations = createCreationConfirmations({ store: createMemorySignInStore(), environment: 'UAT' });
    notify = jest.fn();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const routes = createConfirmationRoutes({
      confirmations,
      signIn,
      tenants,
      notify,
      coreRealm: CORE_REALM,
      serverClientId: SERVER_CLIENT_ID,
      publicUrl: PUBLIC_URL,
    });
    showConfirmation = routes.showConfirmation;
    const app = express();
    app.use('/tenants', routes.router);
    // Stands in for /oauth/callback, which renders the page once the browser has signed in as the caller.
    app.get('/test/signed-in', (req, res) => showConfirmation(String(req.query['state']), res));
    server = await new Promise<HttpServer>((resolveListening) => {
      const listening = app.listen(0, '127.0.0.1', () => resolveListening(listening));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    consoleError.mockRestore();
    server.closeAllConnections();
    await new Promise((resolveClosed) => server.close(resolveClosed));
  });

  const get = (path: string) => fetch(`${base}${path}`, { redirect: 'manual' });
  const post = (form: Record<string, string>) =>
    fetch(`${base}/tenants/confirm`, { method: 'POST', body: new URLSearchParams(form), redirect: 'manual' });

  /** Opens a confirmation and renders its page, as the browser sees it after signing in. */
  async function signedInPage(name = 'Child Care') {
    const { state, elicitationId } = await confirmations.open('user-1', name);
    const response = await get(`/test/signed-in?state=${state}`);
    const html = await response.text();
    const formToken = /name="token" value="([A-Za-z0-9_-]+)"/.exec(html)?.[1] as string;
    return { state, elicitationId, response, html, formToken };
  }

  describe('GET /tenants/confirm', () => {
    it("sends the browser to sign in as the confirmation's caller, and back to this confirmation", async () => {
      const { state } = await confirmations.open('user-1', 'Child Care');

      const response = await get(`/tenants/confirm?state=${state}`);

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${PUBLIC_URL}/oauth/start?state=${PAGE_SIGN_IN_STATE}`);
      expect(signIn.beginPageSignIn).toHaveBeenCalledWith(
        { callerSub: 'user-1', realm: CORE_REALM, clientId: SERVER_CLIENT_ID },
        { page: 'tenant-confirmation', id: state },
      );
      expect(tenants.create).not.toHaveBeenCalled();
    });

    it('answers with an unavailable page, rather than hanging, when the store fails', async () => {
      const { state } = await confirmations.open('user-1', 'Child Care');
      jest.spyOn(confirmations, 'find').mockRejectedValue(new Error('store down'));

      const response = await get(`/tenants/confirm?state=${state}`);

      expect(response.status).toBe(503);
      expect(await response.text()).toContain('unavailable');
    });

    it.each(['/tenants/confirm', '/tenants/confirm?state=short', `/tenants/confirm?state=${'u'.repeat(43)}`])(
      'answers %s with an expired-link page',
      async (path) => {
        const response = await get(path);

        expect(response.status).toBe(400);
        expect(await response.text()).toContain('expired');
        expect(signIn.beginPageSignIn).not.toHaveBeenCalled();
      },
    );
  });

  describe('the page after sign-in', () => {
    it('shows the name, the environment and what creating it means, with Create and Cancel', async () => {
      const { response, html, formToken } = await signedInPage();

      expect(response.status).toBe(200);
      expect(html).toContain('Child Care');
      expect(html).toContain('UAT');
      expect(html).toContain("You become this tenant's administrator. Only the ADSP team can archive it.");
      expect(html).toContain(`<form method="post" action="${PUBLIC_URL}/tenants/confirm">`);
      expect(html).toContain('value="create"');
      expect(html).toContain('value="cancel"');
      expect(formToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(tenants.create).not.toHaveBeenCalled();
    });

    it('lets the form post back to this server only, and keeps the page out of caches and frames', async () => {
      const { response } = await signedInPage();

      expect(response.headers.get('content-security-policy')).toBe(
        "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
    });

    it("says the role is missing, with no Create button, when the signed-in user can't create tenants", async () => {
      signIn.findToken.mockResolvedValue({ accessToken: tokenWithRoles(['offline_access']) });

      const { response, html, formToken } = await signedInPage();

      expect(response.status).toBe(400);
      expect(html).toContain('beta-tester');
      expect(formToken).toBeUndefined();
      expect(signIn.findToken).toHaveBeenCalledWith({
        callerSub: 'user-1',
        realm: CORE_REALM,
        clientId: SERVER_CLIENT_ID,
      });
    });

    it('says the creation limit is reached, with no Create button, when the caller has no tenants left', async () => {
      tenants.getCreationLimit.mockResolvedValue({ limit: 1, used: 1, remaining: 0 });

      const { response, html, formToken } = await signedInPage();

      expect(response.status).toBe(429);
      expect(html).toContain('up to 1 tenant and you already administer 1');
      expect(html).toContain('ADSP team');
      expect(formToken).toBeUndefined();
      expect(tenants.getCreationLimit).toHaveBeenCalledWith(SERVER_TOKEN);
    });

    it.each([
      ['no limit, for a tenant-service-admin', { limit: null, used: 3, remaining: null }],
      ['an unknown limit, from an older tenant-service', undefined],
    ])('shows Create with %s', async (_, limit) => {
      tenants.getCreationLimit.mockResolvedValue(limit);

      const { response, formToken } = await signedInPage();

      expect(response.status).toBe(200);
      expect(formToken).toBeDefined();
    });

    it('answers with an expired-link page once the confirmation is gone', async () => {
      const response = await get(`/test/signed-in?state=${'u'.repeat(43)}`);

      expect(response.status).toBe(400);
      expect(await response.text()).toContain('expired');
    });
  });

  describe('POST /tenants/confirm', () => {
    it("creates the tenant with the server's token for the caller, remembers it, and tells the client", async () => {
      const { elicitationId, formToken } = await signedInPage();

      const response = await post({ token: formToken, action: 'create' });

      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Return to your AI client');
      expect(signIn.getToken).toHaveBeenCalledWith({
        callerSub: 'user-1',
        realm: CORE_REALM,
        clientId: SERVER_CLIENT_ID,
      });
      expect(tenants.create).toHaveBeenCalledWith(SERVER_TOKEN, 'Child Care');
      await expect(confirmations.findCreated('user-1', 'Child Care')).resolves.toBe('tenant-1');
      expect(notify).toHaveBeenCalledWith('user-1', elicitationId);
    });

    it('creates at most once per confirmation', async () => {
      const { formToken } = await signedInPage();
      await post({ token: formToken, action: 'create' });

      const again = await post({ token: formToken, action: 'create' });

      expect(again.status).toBe(400);
      expect(await again.text()).toContain('expired');
      expect(tenants.create).toHaveBeenCalledTimes(1);
    });

    it('creates nothing on Cancel, and the confirmation is gone', async () => {
      const { state, formToken } = await signedInPage();

      const response = await post({ token: formToken, action: 'cancel' });

      expect(response.status).toBe(200);
      expect(await response.text()).toContain('cancelled');
      expect(tenants.create).not.toHaveBeenCalled();
      await expect(confirmations.find(state)).resolves.toBeUndefined();
    });

    it.each([{ token: 'x'.repeat(43), action: 'create' }, { action: 'create' }, {}])(
      'creates nothing without a form token the page issued (%p)',
      async (form) => {
        const response = await post(form as Record<string, string>);

        expect(response.status).toBe(400);
        expect(tenants.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      [401, 'beta-tester'],
      [400, 'name'],
    ])('explains a %i from tenant-service and reports no creation', async (status, text) => {
      tenants.create.mockRejectedValue(new MockHttpRequestError(status, 'refused'));
      const { formToken } = await signedInPage();

      const response = await post({ token: formToken, action: 'create' });

      expect(response.status).toBe(400);
      expect(await response.text()).toContain(text);
      expect(notify).not.toHaveBeenCalled();
      await expect(confirmations.findCreated('user-1', 'Child Care')).resolves.toBeUndefined();
    });

    it("shows tenant-service's reason when it refuses for the creation limit, and reports no creation", async () => {
      tenants.create.mockRejectedValue(
        new MockHttpRequestError(429, 'You can create up to 1 tenant and you already administer 1. <b>Ask</b>'),
      );
      const { formToken } = await signedInPage();

      const response = await post({ token: formToken, action: 'create' });
      const html = await response.text();

      expect(response.status).toBe(429);
      expect(html).toContain('You can create up to 1 tenant and you already administer 1.');
      expect(html).toContain('&lt;b&gt;Ask&lt;/b&gt;');
      expect(notify).not.toHaveBeenCalled();
      await expect(confirmations.findCreated('user-1', 'Child Care')).resolves.toBeUndefined();
    });

    it('answers with an unavailable page, rather than hanging, when the store fails', async () => {
      const { formToken } = await signedInPage();
      jest.spyOn(confirmations, 'confirm').mockRejectedValue(new Error('store down'));

      const response = await post({ token: formToken, action: 'create' });

      expect(response.status).toBe(503);
      expect(tenants.create).not.toHaveBeenCalled();
    });

    it('says the tenant may have been created when tenant-service fails', async () => {
      tenants.create.mockRejectedValue(new MockHttpRequestError(500, 'boom'));
      const { formToken } = await signedInPage();

      const response = await post({ token: formToken, action: 'create' });

      expect(response.status).toBe(502);
      expect(await response.text()).toContain('may have been created');
    });
  });
});
