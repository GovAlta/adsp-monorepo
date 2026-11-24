import type { User } from '@abgov/adsp-service-sdk';

/** When the user's access token expires, in milliseconds since the epoch, or null when it has no expiry. */
export function getUserTokenExpiry(user: User | undefined): number | null {
  const exp = user?.token?.exp;

  return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
}
