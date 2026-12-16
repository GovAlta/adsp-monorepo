import type { Strategy } from 'passport';
import { ExtractJwt, Strategy as JwtStrategy, VerifyCallbackWithRequest } from 'passport-jwt';
import { assertAdspId } from '../utils';
import { hasAudience } from './audience';
import { AccessStrategyOptions as BaseAccessStrategyOptions } from './createRealmStrategy';
import { IssuerCache } from './issuerCache';
import { TenantKeyProvider } from './keyProvider';
import { createProxyAuthorizationReader } from './proxyAuthorization';
import { resolveRoles } from './resolveRoles';

interface AccessStrategyOptions extends Omit<BaseAccessStrategyOptions, 'realm'> {
  accessTokenInQuery?: boolean;
}

export const createTenantStrategy = ({
  serviceId,
  tenantService,
  accessServiceUrl,
  ignoreServiceAud,
  accessTokenInQuery,
  additionalExtractors,
  logger,
}: AccessStrategyOptions): Strategy => {
  assertAdspId(serviceId, null, 'service');

  const serviceAud = serviceId.toString();
  const issuerCache = new IssuerCache(logger, accessServiceUrl, tenantService);
  const keyProvider = new TenantKeyProvider(logger, accessServiceUrl, issuerCache);
  const extractors = [ExtractJwt.fromAuthHeaderAsBearerToken(), ...(additionalExtractors || [])];
  if (accessTokenInQuery) {
    extractors.push(ExtractJwt.fromUrlQueryParameter('token'));
  }
  const extractToken = ExtractJwt.fromExtractors(extractors);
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

    const tenant = await issuerCache.getTenantByIssuer(payload.iss);
    const bearer = extractToken(req);
    const user: Express.User = {
      id: payload.sub,
      name: payload.name || payload.preferred_username,
      email: payload.email,
      roles: resolveRoles(serviceAud, payload),
      tenantId: tenant?.id,
      isCore: false,
      isProxyAuthorized: proxyAuthorized,
      token: {
        ...payload,
        bearer,
      },
    };

    done(null, user, null);
  };

  const strategy = new JwtStrategy(
    {
      jwtFromRequest: extractToken,
      secretOrKeyProvider: keyProvider.keyRequestHandler,
      passReqToCallback: true,
    },
    verifyCallback
  );

  return strategy;
};
