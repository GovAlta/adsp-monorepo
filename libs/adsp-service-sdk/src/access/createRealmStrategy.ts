import { passportJwtSecret } from 'jwks-rsa';
import jwtDecode from 'jwt-decode';
import type { Strategy } from 'passport';
import { ExtractJwt, JwtFromRequestFunction, Strategy as JwtStrategy, VerifyCallbackWithRequest } from 'passport-jwt';
import type { Logger } from 'winston';
import { Tenant, TenantService } from '../tenant';
import { AdspId, assertAdspId } from '../utils';
import { hasAudience } from './audience';
import { createProxyAuthorizationReader } from './proxyAuthorization';
import { resolveRoles } from './resolveRoles';

export interface AccessStrategyOptions {
  realm: string;
  ignoreServiceAud?: boolean;
  serviceId: AdspId;
  tenantService: TenantService;
  accessServiceUrl: URL;
  additionalExtractors?: JwtFromRequestFunction[];
  logger: Logger;
}
export const createRealmStrategy = async ({
  realm,
  serviceId,
  tenantService,
  accessServiceUrl,
  ignoreServiceAud,
  additionalExtractors,
}: AccessStrategyOptions): Promise<Strategy> => {
  assertAdspId(serviceId, null, 'service');

  const serviceAud = serviceId.toString();
  const realmIssUrl = new URL(`/auth/realms/${realm}`, accessServiceUrl);
  const realmIss = realmIssUrl.href;
  const realmJwksUrl = new URL(`/auth/realms/${realm}/protocol/openid-connect/certs`, accessServiceUrl);
  const realmJwks = realmJwksUrl.href;
  const extractToken = ExtractJwt.fromExtractors([
    ExtractJwt.fromAuthHeaderAsBearerToken(),
    ...(additionalExtractors || []),
  ]);

  const tenant: Tenant = realm !== 'core' ? await tenantService.getTenantByRealm(realm) : null;
  const isProxyAuthorized = createProxyAuthorizationReader();
  const verifyCallback: VerifyCallbackWithRequest = async (req, payload, done) => {
    let proxyAuthorized: boolean;
    try {
      proxyAuthorized = await isProxyAuthorized(req);
    } catch (err) {
      done(err);
      return;
    }
    // The users of a registered application hold no roles of this service, so their tokens have no audience for it.
    if (!ignoreServiceAud && !proxyAuthorized && !hasAudience(payload, serviceAud)) {
      done(null, false);
      return;
    }

    const bearer = extractToken(req);
    const user: Express.User = {
      id: payload.sub,
      name: payload.name || payload.preferred_username,
      email: payload.email,
      roles: resolveRoles(serviceAud, payload),
      tenantId: tenant?.id,
      isCore: realm === 'core',
      isProxyAuthorized: proxyAuthorized,
      token: {
        ...payload,
        bearer,
      },
    };

    done(null, user);
  };
  const jwksHandler = passportJwtSecret({
    jwksUri: realmJwks,
    cache: true,
  });
  const strategy = new JwtStrategy(
    {
      jwtFromRequest: extractToken,
      secretOrKeyProvider: (req, token, done) => {
        try {
          // Decode the header and check against expected issuer.
          // This is necessary because jwks-rsa does not cache the no key result and will make a remote request each time.
          const { iss } = jwtDecode<{ iss: string }>(token);
          if (iss !== realmIss) {
            done(null, null);
          } else {
            jwksHandler(req, token, done);
          }
        } catch (err) {
          done(err);
        }
      },
      passReqToCallback: true,
      issuer: realmIss,
    },
    verifyCallback
  );

  return strategy;
};
