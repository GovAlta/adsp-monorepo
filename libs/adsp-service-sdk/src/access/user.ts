import { AdspId } from '../utils';

export interface User {
  id: string;
  name: string;
  email: string;
  roles: string[];
  tenantId?: AdspId;
  isCore: boolean;
  /**
   * True when the ADSP proxy checked the endpoint permission of a registered application for this request.
   * Waives only broad service-role checks (see hasServiceRole), never tenant or resource checks.
   */
  isProxyAuthorized?: boolean;
  token: {
    azp: string;
    aud: string;
    iss: string;
    bearer: string;
    email_verified: boolean;
    [x: string]: unknown;
  };
}

const SERVICE_ACCOUNT_PREFIX = 'service-account-';

/**
 * Formats a user for log output without personal information.
 * Service account names identify a calling system and are kept; other user names are omitted.
 */
export function formatUserForLog(user: Pick<User, 'id' | 'name'>): string {
  if (!user) {
    return null;
  }

  return user.name?.startsWith(SERVICE_ACCOUNT_PREFIX) ? `${user.name} (ID: ${user.id})` : `user (ID: ${user.id})`;
}
