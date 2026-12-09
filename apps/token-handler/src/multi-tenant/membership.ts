import { adspId, AdspId, ServiceDirectory } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { Request } from 'express';
import { Logger } from 'winston';

import { ClientCredentialRepository } from '../token/repository';
import { Client, UserSessionData } from '../token/types';
import { getCoreTokenSet } from './session';
import { refreshTokenSet } from './tokens';

const MEMBERSHIPS = 'memberships';
const MEMBERSHIPS_TTL_MS = 5 * 60 * 1000;
// Tokens this close to expiry are refreshed before use.
const EXPIRY_MARGIN_S = 30;

export type MembershipResult = 'skipped' | 'member' | 'not_member' | 'membership_unavailable' | 'session_expired';

interface MembershipOptions {
  accessServiceUrl: URL;
  coreRealmRepository: ClientCredentialRepository;
  directory: ServiceDirectory;
  logger: Logger;
}

interface CachedMemberships {
  // The core user's linked account in each tenant they're a member of, keyed by tenant ID.
  userIds: Record<string, string>;
  expiresAt: number;
}

async function getCoreAccessToken(
  req: Request,
  coreTokenSet: UserSessionData,
  { accessServiceUrl, coreRealmRepository, logger }: MembershipOptions,
): Promise<string | null> {
  if (coreTokenSet.exp - EXPIRY_MARGIN_S > Date.now() / 1000) {
    return coreTokenSet.accessToken;
  }

  const client = { getCredentials: () => coreRealmRepository.get({ id: coreTokenSet.authenticatedBy } as Client) };
  try {
    return await refreshTokenSet(accessServiceUrl, logger, client, req, coreTokenSet);
  } catch {
    return null;
  }
}

/**
 * Checks that the user of a session signed in to the core realm is a member of the tenant before signing in to it, so
 * that signing in can't add the user to a tenant they don't belong to. Successful lists are kept for 5 minutes.
 */
export async function checkMembership(
  req: Request,
  tenantId: AdspId,
  options: MembershipOptions,
): Promise<MembershipResult> {
  const coreTokenSet = getCoreTokenSet(req);
  if (!coreTokenSet) {
    return 'skipped';
  }

  let cached = req.session[MEMBERSHIPS] as CachedMemberships;
  if (!cached || cached.expiresAt < Date.now()) {
    const accessToken = await getCoreAccessToken(req, coreTokenSet, options);
    if (!accessToken) {
      return 'session_expired';
    }

    try {
      const tenantServiceUrl = await options.directory.getServiceUrl(adspId`urn:ads:platform:tenant-service:v2`);
      const { data } = await axios.get<{ results: { id: string; userId: string }[] }>(
        `${tenantServiceUrl.href.replace(/\/$/, '')}/memberships`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      cached = {
        userIds: Object.fromEntries(data.results.map(({ id, userId }) => [id, userId])),
        expiresAt: Date.now() + MEMBERSHIPS_TTL_MS,
      };
      req.session[MEMBERSHIPS] = cached;
    } catch (err) {
      options.logger.warn(`Tenant memberships unavailable for multi-tenant session (ID: ${req.sessionID}): ${err}`, {
        context: 'MultiTenantMembership',
        tenant: tenantId.toString(),
      });
      return 'membership_unavailable';
    }
  }

  return tenantId.toString() in cached.userIds ? 'member' : 'not_member';
}

/**
 * Checks that the account a tenant sign in returned is the core user's linked account in the tenant, so a session
 * can't pick up another account, such as one already signed in to the tenant's realm in the browser.
 */
export function isLinkedAccount(req: Request, tenantId: AdspId, userId: string): boolean {
  if (!getCoreTokenSet(req)) {
    return true;
  }

  const cached = req.session[MEMBERSHIPS] as CachedMemberships;
  return !!userId && cached?.userIds[tenantId.toString()] === userId;
}
