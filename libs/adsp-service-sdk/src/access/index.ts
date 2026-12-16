import type { Logger } from 'winston';
import type { AdspId } from '../utils';
import { TokenProvider, TokenProviderImpl } from './tokenProvider';
import type { User as BaseUser } from './user';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // eslint-disable-next-line @typescript-eslint/no-empty-interface
    interface User extends BaseUser {}

    interface Request {
      user?: User;
    }
  }
}

export type { User } from './user';
export { formatUserForLog } from './user';

export {
  isAllowedTenant,
  isAllowedUser,
  AssertRole,
  AssertCoreRole,
  UnauthorizedUserError,
  hasRequiredRole,
  hasServiceRole,
} from './assert';
export {
  AUTHORIZATION_MODE_HEADER,
  InvalidAuthorizationModeError,
  POD_LABELS_PATH,
  REGISTERED_AUTHORIZATION_MODE,
} from './proxyAuthorization';
export { authorize } from './middleware';
export { createRealmStrategy } from './createRealmStrategy';
export { createTenantStrategy } from './createTenantStrategy';
export type { TokenProvider } from './tokenProvider';

interface TokenProviderOptions {
  realm: string;
  serviceId: AdspId;
  clientSecret: string;
  accessServiceUrl: URL;
  logger: Logger;
}

export const createTokenProvider = ({
  realm,
  serviceId,
  clientSecret,
  accessServiceUrl,
  logger,
}: TokenProviderOptions): TokenProvider => {
  return new TokenProviderImpl(logger, serviceId, clientSecret, accessServiceUrl, realm);
};
