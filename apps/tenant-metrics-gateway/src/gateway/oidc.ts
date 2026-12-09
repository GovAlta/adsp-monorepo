import axios from 'axios';
import { createHash, randomBytes } from 'crypto';
import { TokenSet } from './types';

export const CALLBACK_PATH = '/gateway/callback';

export interface CoreOidcClient {
  authorizationUrl(params: { state: string; nonce: string; challenge: string }): string;
  exchangeCode(code: string, verifier: string): Promise<TokenSet>;
  // Keycloak can leave out a new refresh or ID token; the caller keeps the ones it has.
  refresh(refreshToken: string): Promise<TokenSet>;
  logoutUrl(idToken: string | undefined, postLogoutRedirectUri: string): string;
}

const base64Url = (value: Buffer) => value.toString('base64url');

export const randomToken = (): string => base64Url(randomBytes(16));

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  return { verifier, challenge: base64Url(createHash('sha256').update(verifier).digest()) };
}

interface CoreOidcClientProps {
  keycloakRootUrl: string;
  realm?: string;
  clientId: string;
  clientSecret: string;
  gatewayUrl: string;
  // Identity provider of the core realm to send users to (kc_idp_hint), skipping its sign-in choices.
  idpHint?: string;
}

/**
 * Authorization code flow with PKCE against the core realm, with the gateway's confidential client. Tokens come
 * straight from Keycloak's token endpoint over TLS, so they are used without verifying their signature again.
 */
export function createCoreOidcClient({
  keycloakRootUrl,
  realm = 'core',
  clientId,
  clientSecret,
  gatewayUrl,
  idpHint,
}: CoreOidcClientProps): CoreOidcClient {
  const issuer = `${keycloakRootUrl.replace(/\/$/, '')}/auth/realms/${realm}`;
  const redirectUri = new URL(CALLBACK_PATH, gatewayUrl).href;

  async function requestTokens(params: Record<string, string>): Promise<TokenSet> {
    const { data } = await axios.post(
      `${issuer}/protocol/openid-connect/token`,
      new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
      { timeout: 10000 },
    );
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      idToken: data.id_token,
      expiresAt: Date.now() + data.expires_in * 1000,
    };
  }

  return {
    authorizationUrl({ state, nonce, challenge }) {
      const url = new URL(`${issuer}/protocol/openid-connect/auth`);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('scope', 'openid');
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      if (idpHint) {
        url.searchParams.set('kc_idp_hint', idpHint);
      }
      return url.href;
    },
    exchangeCode: (code, verifier) =>
      requestTokens({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }),
    refresh: (refreshToken) => requestTokens({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    logoutUrl(idToken, postLogoutRedirectUri) {
      const url = new URL(`${issuer}/protocol/openid-connect/logout`);
      url.searchParams.set('client_id', clientId);
      if (idToken) {
        url.searchParams.set('id_token_hint', idToken);
      }
      url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
      return url.href;
    },
  };
}
