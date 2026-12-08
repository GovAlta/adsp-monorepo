import { AdspId } from '@abgov/adsp-service-sdk';
import { Request } from 'express';
import 'express-session';

import { UserSessionData } from '../token/types';

// A multi-tenant session holds a token set per tenant for one person, keyed by tenant ID.
const TOKEN_SETS = 'tokenSets';

type StoredTokenSet = Omit<UserSessionData, 'tenantId'> & { tenantId: string };

function getStored(req: Request): Record<string, StoredTokenSet> {
  return (req.session?.[TOKEN_SETS] as Record<string, StoredTokenSet>) ?? {};
}

function toTokenSet(stored: StoredTokenSet): UserSessionData {
  return { ...stored, tenantId: AdspId.parse(stored.tenantId) };
}

export function getTokenSets(req: Request): UserSessionData[] {
  return Object.values(getStored(req)).map(toTokenSet);
}

export function getTokenSet(req: Request, tenantId: AdspId): UserSessionData | undefined {
  const stored = getStored(req)[tenantId.toString()];
  return stored && toTokenSet(stored);
}

export function getCoreTokenSet(req: Request): UserSessionData | undefined {
  return getTokenSets(req).find(({ isCore }) => isCore);
}

/**
 * Adds the token set of a tenant to the session, replacing the earlier one of that tenant and keeping the others.
 */
export function saveTokenSet(req: Request, tokenSet: UserSessionData) {
  const key = tokenSet.tenantId.toString();
  req.session[TOKEN_SETS] = { ...getStored(req), [key]: { ...tokenSet, tenantId: key } };
}

export function removeTokenSet(req: Request, tenantId: AdspId) {
  const stored = { ...getStored(req) };
  delete stored[tenantId.toString()];
  req.session[TOKEN_SETS] = stored;
}
