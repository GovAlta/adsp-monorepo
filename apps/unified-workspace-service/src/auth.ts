import type { RequestHandler } from 'express';
import * as jwt from 'jsonwebtoken';
import { JwksClient } from 'jwks-rsa';
import type { PlatformRole } from './access';

export type GetSigningKey = (kid: string | undefined) => Promise<string>;

export function jwksSigningKey(issuer: string): GetSigningKey {
  const client = new JwksClient({
    jwksUri: `${issuer}/protocol/openid-connect/certs`,
    cache: true,
    rateLimit: true,
    jwksRequestsPerMinute: 10,
  });
  return async (kid) => (await client.getSigningKey(kid)).getPublicKey();
}

interface AuthenticateOptions {
  issuer: string;
  platformRoleClientId: string;
  getSigningKey: GetSigningKey;
}

type CoreClaims = jwt.JwtPayload & {
  name?: string;
  email?: string;
  realm_access?: { roles?: string[] };
  resource_access?: Record<string, { roles?: string[] }>;
};

function verify(token: string, issuer: string, getSigningKey: GetSigningKey): Promise<CoreClaims> {
  return new Promise((resolve, reject) =>
    jwt.verify(
      token,
      (header, callback) => getSigningKey(header.kid).then((key) => callback(null, key), callback),
      { issuer, algorithms: ['RS256'] },
      (err, payload) => (err ? reject(err) : resolve(payload as CoreClaims)),
    ),
  );
}

function platformRoleFrom(clientRoles: string[]): PlatformRole {
  if (clientRoles.includes('platform-admin')) return 'admin';
  if (clientRoles.includes('platform-operator')) return 'operator';
  return 'none';
}

// Token Handler forwards the signed-in user's core realm token; a request without one is anonymous.
export function createAuthenticate({
  issuer,
  platformRoleClientId,
  getSigningKey,
}: AuthenticateOptions): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = header.substring('Bearer '.length);
    let claims: CoreClaims;
    try {
      claims = await verify(token, issuer, getSigningKey);
    } catch {
      res.status(401).json({ error: 'Invalid token.' });
      return;
    }

    const clientRoles = claims.resource_access?.[platformRoleClientId]?.roles ?? [];
    const roles = [
      ...(claims.realm_access?.roles ?? []),
      ...clientRoles.map((role) => `${platformRoleClientId}:${role}`),
    ];
    req.user = {
      id: claims.sub ?? '',
      name: claims.name,
      email: claims.email,
      roles,
      isCore: true,
      token: { ...claims, bearer: token } as Express.User['token'],
      platformRole: platformRoleFrom(clientRoles),
    };
    next();
  };
}
