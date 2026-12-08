import { InvalidOperationError, UnauthorizedError } from '@core-services/core-common';
import axios from 'axios';
import { Request } from 'express';
import { Strategy as OidcStrategy } from 'passport-openidconnect';
import * as qs from 'qs';
import { Logger } from 'winston';

import { AuthenticationClient } from '../token/model';
import { ClientCredentials, UserSessionData } from '../token/types';
import { removeTokenSet, saveTokenSet } from './session';

interface OidcTokenResponse {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  expires_in: number;
  refresh_expires_in: number;
}

const strategies = new WeakMap<AuthenticationClient, { credentials: ClientCredentials; strategy: OidcStrategy }>();

/**
 * Gets an OIDC strategy for the client's registration, configured as the client's own strategy is, so that the
 * multi-tenant endpoints sign in with the same Keycloak client.
 */
export async function getStrategy(accessServiceUrl: URL, client: AuthenticationClient): Promise<OidcStrategy> {
  const credentials = await client.getCredentials();
  if (!credentials) {
    throw new InvalidOperationError('Cannot use client to authenticate before registration.');
  }

  const cached = strategies.get(client);
  if (cached?.credentials === credentials) {
    return cached.strategy;
  }

  const realmUrl = (path: string) => new URL(`/auth/realms/${credentials.realm}${path}`, accessServiceUrl).href;
  const strategy = new OidcStrategy(
    {
      issuer: realmUrl(''),
      authorizationURL: realmUrl(
        `/protocol/openid-connect/auth${client.idpHint ? `?kc_idp_hint=${client.idpHint}` : ''}`,
      ),
      tokenURL: realmUrl('/protocol/openid-connect/token'),
      userInfoURL: realmUrl('/protocol/openid-connect/userinfo'),
      clientID: credentials.clientId,
      clientSecret: credentials.clientSecret,
      // The callback URL is specific to the request and is provided on each authenticate call.
      callbackURL: '',
      nonce: 'true',
      prompt: client.prompt,
      scope: client.scope,
    },
    client.verify,
  );
  strategies.set(client, { credentials, strategy });
  return strategy;
}

type RefreshedTokens = Pick<UserSessionData, 'accessToken' | 'refreshToken' | 'idToken' | 'exp' | 'refreshExp'>;

// Concurrent requests on a session share one refresh of a tenant's tokens.
const refreshes = new Map<string, Promise<RefreshedTokens>>();

// Refreshing only needs the client's credentials, so a core realm client can be refreshed from its stored credentials.
type CredentialsSource = Pick<AuthenticationClient, 'getCredentials'>;

async function requestRefresh(
  accessServiceUrl: URL,
  client: CredentialsSource,
  tokenSet: UserSessionData,
): Promise<RefreshedTokens> {
  const credentials = await client.getCredentials();
  if (!credentials) {
    throw new UnauthorizedError('Not authorized to make request.');
  }

  const { data } = await axios.post<OidcTokenResponse>(
    new URL(`/auth/realms/${credentials.realm}/protocol/openid-connect/token`, accessServiceUrl).href,
    qs.stringify({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: tokenSet.refreshToken,
    }),
    { headers: { 'content-type': 'application/x-www-form-urlencoded' } },
  );

  const now = Date.now() / 1000;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    idToken: data.id_token || tokenSet.idToken,
    exp: now + data.expires_in,
    refreshExp: now + data.refresh_expires_in,
  };
}

/**
 * Refreshes the tokens of one tenant in the session. If the refresh fails, only that tenant's tokens are removed, so
 * the session keeps working for the user's other tenants.
 */
export async function refreshTokenSet(
  accessServiceUrl: URL,
  logger: Logger,
  client: CredentialsSource,
  req: Request,
  tokenSet: UserSessionData,
): Promise<string> {
  const context = { context: 'MultiTenantTokens', tenant: tokenSet.tenantId.toString() };
  const key = `${req.sessionID}:${tokenSet.tenantId}`;

  let refresh = refreshes.get(key);
  if (!refresh) {
    refresh = requestRefresh(accessServiceUrl, client, tokenSet).finally(() => refreshes.delete(key));
    refreshes.set(key, refresh);
  }

  try {
    const tokens = await refresh;
    saveTokenSet(req, { ...tokenSet, ...tokens });
    logger.info(
      `Refreshed tokens of user (ID: ${tokenSet.id}) on multi-tenant session (ID: ${req.sessionID}).`,
      context,
    );
    return tokens.accessToken;
  } catch (err) {
    removeTokenSet(req, tokenSet.tenantId);
    logger.warn(
      `Error refreshing tokens of user (ID: ${tokenSet.id}) on multi-tenant session (ID: ${req.sessionID}): ${err}. ` +
        `Removed the tenant's tokens from the session.`,
      context,
    );
    throw new UnauthorizedError('The tokens of the tenant could not be refreshed.');
  }
}
