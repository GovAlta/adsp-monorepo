import jwtDecode from 'jwt-decode';

export type ForwardReason = 'no-token' | 'not-adsp' | 'no-azp' | 'core-realm';

export type Caller =
  | { kind: 'forward'; reason: ForwardReason }
  | { kind: 'tenant-realm'; realm: string; clientId: string; roles: string[]; token: string };

interface TokenPayload {
  iss?: unknown;
  azp?: unknown;
  resource_access?: Record<string, { roles?: unknown }>;
}

const BEARER = /^bearer\s+(\S+)$/i;
const CORE_REALM = 'core';

// The realm of an ADSP issuer, `<issuerBase><realm>`, in lower case; undefined for any other issuer.
function realmOf(iss: unknown, issuerBase: URL): string | undefined {
  if (typeof iss !== 'string' || !iss.startsWith(issuerBase.href)) {
    return undefined;
  }
  const realm = iss.substring(issuerBase.href.length);
  return realm && !realm.includes('/') ? realm.toLowerCase() : undefined;
}

function rolesOf(payload: TokenPayload, clientId: string): string[] {
  const roles = payload.resource_access?.[clientId]?.roles;
  return Array.isArray(roles) ? roles.filter((role): role is string => typeof role === 'string') : [];
}

// Reads the caller from the Authorization header without verifying the token. The token is verified only when a
// registration applies to it.
export function readCaller(authorization: string | undefined, issuerBase: URL): Caller {
  const token = BEARER.exec(authorization ?? '')?.[1];
  if (!token) {
    return { kind: 'forward', reason: 'no-token' };
  }

  let payload: TokenPayload;
  try {
    payload = jwtDecode<TokenPayload>(token);
  } catch {
    return { kind: 'forward', reason: 'not-adsp' };
  }

  const realm = realmOf(payload?.iss, issuerBase);
  if (!realm) {
    return { kind: 'forward', reason: 'not-adsp' };
  }
  if (typeof payload.azp !== 'string' || !payload.azp) {
    return { kind: 'forward', reason: 'no-azp' };
  }
  if (realm === CORE_REALM) {
    return { kind: 'forward', reason: 'core-realm' };
  }
  return { kind: 'tenant-realm', realm, clientId: payload.azp, roles: rolesOf(payload, payload.azp), token };
}
