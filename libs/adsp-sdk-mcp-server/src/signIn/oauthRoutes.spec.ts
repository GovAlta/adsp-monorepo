import * as express from 'express';
import type { Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { createOAuthRouter, SignInPages } from './oauthRoutes';
import { ServerSignIn, SignInFailedError, SignInLinkExpiredError } from './serverSignIn';

const STATE = 'a'.repeat(43);
const AUTHORIZATION_URL = 'https://access.example.test/auth/realms/core/protocol/openid-connect/auth?state=x';

describe('createOAuthRouter', () => {
  let signIn: jest.Mocked<ServerSignIn>;
  let showConfirmation: jest.MockedFunction<SignInPages['tenant-confirmation']>;
  let server: HttpServer;
  let base: string;
  let consoleError: jest.SpyInstance;

  beforeEach(async () => {
    signIn = {
      getToken: jest.fn(),
      findToken: jest.fn(),
      forget: jest.fn(),
      beginPageSignIn: jest.fn(),
      authorizationUrl: jest.fn(),
      completeSignIn: jest.fn(),
      cancelSignIn: jest.fn(),
    };
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = express();
    showConfirmation = jest.fn(async (_id, res) => {
      res.status(200).type('html').send('<p>Confirm the tenant</p>');
    });
    app.use('/oauth', createOAuthRouter(signIn, { 'tenant-confirmation': showConfirmation }));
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

  it('sends the browser on to Keycloak for a pending sign-in', async () => {
    signIn.authorizationUrl.mockResolvedValue(AUTHORIZATION_URL);

    const response = await get(`/oauth/start?state=${STATE}`);

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(AUTHORIZATION_URL);
    expect(signIn.authorizationUrl).toHaveBeenCalledWith(STATE);
  });

  it.each([
    `/oauth/start?state=${STATE}`,
    '/oauth/start',
    '/oauth/start?state=short',
    `/oauth/start?state=${STATE}&state=${STATE}`,
  ])('answers %s with an expired-link page when there is no pending sign-in for it', async (path) => {
    signIn.authorizationUrl.mockResolvedValue(undefined);

    const response = await get(path);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain('expired');
  });

  it('completes the sign-in and tells the user to return to their AI client', async () => {
    const response = await get(`/oauth/callback?code=the-code&state=${STATE}`);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Return to your AI client');
    expect(signIn.completeSignIn).toHaveBeenCalledWith(STATE, 'the-code');
  });

  it('hands a page sign-in back to the page it was started for', async () => {
    signIn.completeSignIn.mockResolvedValue({ page: 'tenant-confirmation', id: 'confirmation-1' });

    const response = await get(`/oauth/callback?code=the-code&state=${STATE}`);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Confirm the tenant');
    expect(showConfirmation).toHaveBeenCalledWith('confirmation-1', expect.anything());
  });

  it('ends the pending sign-in when Keycloak reports an error', async () => {
    const response = await get(`/oauth/callback?error=access_denied&state=${STATE}`);

    expect(response.status).toBe(400);
    expect(signIn.cancelSignIn).toHaveBeenCalledWith(STATE);
    expect(signIn.completeSignIn).not.toHaveBeenCalled();
  });

  it.each([
    [new SignInLinkExpiredError(), 400, 'expired'],
    [new SignInFailedError('Keycloak returned a token for another user'), 400, 'did not complete'],
    [new TypeError('fetch failed'), 502, 'unavailable'],
  ])('answers a failed sign-in (%p) with %i', async (error, status, text) => {
    signIn.completeSignIn.mockRejectedValue(error);

    const response = await get(`/oauth/callback?code=the-code&state=${STATE}`);

    expect(response.status).toBe(status);
    expect(await response.text()).toContain(text);
  });

  it('never writes request input into the page', async () => {
    const response = await get(`/oauth/callback?code=%3Cscript%3Ealert(1)%3C%2Fscript%3E&state=${STATE}`);
    signIn.completeSignIn.mockRejectedValue(new SignInFailedError('failed'));
    const failed = await get(`/oauth/callback?code=%3Cscript%3E&state=%3Cscript%3E`);

    expect(await response.text()).not.toContain('<script>');
    expect(await failed.text()).not.toContain('<script>');
  });

  it('sends headers that keep the pages out of caches, referrers and frames', async () => {
    const response = await get(`/oauth/callback?code=the-code&state=${STATE}`);

    expect({
      cacheControl: response.headers.get('cache-control'),
      referrerPolicy: response.headers.get('referrer-policy'),
      csp: response.headers.get('content-security-policy'),
      nosniff: response.headers.get('x-content-type-options'),
    }).toEqual({
      cacheControl: 'no-store',
      referrerPolicy: 'no-referrer',
      csp: "default-src 'none'; frame-ancestors 'none'",
      nosniff: 'nosniff',
    });
  });
});
