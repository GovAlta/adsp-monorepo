import axios from 'axios';
import { createHash } from 'crypto';
import { createCoreOidcClient, createPkce } from './oidc';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('oidc', () => {
  const oidc = createCoreOidcClient({
    keycloakRootUrl: 'https://access.example/',
    clientId: 'urn:ads:platform:tenant-metrics-gateway',
    clientSecret: 'secret',
    gatewayUrl: 'https://metrics.example',
  });

  beforeEach(() => {
    axiosMock.post.mockReset();
  });

  it('creates a PKCE challenge that is the S256 hash of the verifier', () => {
    const { verifier, challenge } = createPkce();

    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(createPkce().verifier).not.toBe(verifier);
  });

  it('sends the user to the core realm with PKCE, state and nonce', () => {
    const url = new URL(oidc.authorizationUrl({ state: 'state-1', nonce: 'nonce-1', challenge: 'challenge-1' }));

    expect(url.origin + url.pathname).toBe('https://access.example/auth/realms/core/protocol/openid-connect/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'urn:ads:platform:tenant-metrics-gateway',
      redirect_uri: 'https://metrics.example/gateway/callback',
      scope: 'openid',
      state: 'state-1',
      nonce: 'nonce-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
    });
  });

  it('sends the user straight to an identity provider of the core realm when one is set', () => {
    const hinted = createCoreOidcClient({
      keycloakRootUrl: 'https://access.example',
      clientId: 'urn:ads:platform:tenant-metrics-gateway',
      clientSecret: 'secret',
      gatewayUrl: 'https://metrics.example',
      idpHint: 'goa-ad',
    });

    const url = new URL(hinted.authorizationUrl({ state: 's', nonce: 'n', challenge: 'c' }));

    expect(url.searchParams.get('kc_idp_hint')).toBe('goa-ad');
    expect(
      new URL(oidc.authorizationUrl({ state: 's', nonce: 'n', challenge: 'c' })).searchParams.has('kc_idp_hint'),
    ).toBe(false);
  });

  it('exchanges the code with the verifier and the client secret', async () => {
    axiosMock.post.mockResolvedValueOnce({
      data: { access_token: 'access', refresh_token: 'refresh', id_token: 'id', expires_in: 300 },
    });
    const before = Date.now();

    const tokens = await oidc.exchangeCode('code-1', 'verifier-1');

    const [url, body] = axiosMock.post.mock.calls[0];
    expect(url).toBe('https://access.example/auth/realms/core/protocol/openid-connect/token');
    expect(Object.fromEntries(body as URLSearchParams)).toEqual({
      client_id: 'urn:ads:platform:tenant-metrics-gateway',
      client_secret: 'secret',
      grant_type: 'authorization_code',
      code: 'code-1',
      code_verifier: 'verifier-1',
      redirect_uri: 'https://metrics.example/gateway/callback',
    });
    expect(tokens).toEqual(expect.objectContaining({ accessToken: 'access', refreshToken: 'refresh', idToken: 'id' }));
    expect(tokens.expiresAt).toBeGreaterThanOrEqual(before + 300000);
  });

  it('refreshes with the refresh token', async () => {
    axiosMock.post.mockResolvedValueOnce({ data: { access_token: 'access-2', expires_in: 300 } });

    const tokens = await oidc.refresh('refresh-1');

    expect(Object.fromEntries(axiosMock.post.mock.calls[0][1] as URLSearchParams)).toEqual(
      expect.objectContaining({ grant_type: 'refresh_token', refresh_token: 'refresh-1' }),
    );
    expect(tokens).toEqual(expect.objectContaining({ accessToken: 'access-2', refreshToken: undefined }));
  });

  it('ends the core realm session on logout, with the ID token as a hint when there is one', () => {
    const withHint = new URL(oidc.logoutUrl('id-token', 'https://metrics.example/gateway/signed-out'));
    const withoutHint = new URL(oidc.logoutUrl(undefined, 'https://metrics.example/gateway/signed-out'));

    expect(withHint.pathname).toBe('/auth/realms/core/protocol/openid-connect/logout');
    expect(Object.fromEntries(withHint.searchParams)).toEqual({
      client_id: 'urn:ads:platform:tenant-metrics-gateway',
      id_token_hint: 'id-token',
      post_logout_redirect_uri: 'https://metrics.example/gateway/signed-out',
    });
    expect(withoutHint.searchParams.has('id_token_hint')).toBe(false);
  });
});
