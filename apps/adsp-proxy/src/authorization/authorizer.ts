import type { ApplicationRegistration } from '@core-services/permission-catalogue';
import type { IncomingMessage } from 'http';
import { readCaller } from './caller';
import type { AuthorizationSnapshot } from './loader';
import type { TokenVerifier, Verification } from './verifier';

export interface DecisionDetails {
  tenantId?: string;
  clientId?: string;
  permissionId?: string;
}

export type Decision =
  | ({ action: 'forward'; marker: false; reason: string } & DecisionDetails)
  | ({ action: 'forward'; marker: true; reason: 'granted' } & DecisionDetails)
  | ({ action: 'reject'; status: 401 | 403 | 503; reason: string } & DecisionDetails);

export interface AuthorizerOptions {
  keycloakRootUrl: URL;
  current: () => AuthorizationSnapshot | undefined;
  verifier: TokenVerifier;
  isTrustedClient: (tenantId: string, clientId: string) => boolean;
  verifyTimeoutMs: number;
}

export type Authorize = (req: IncomingMessage, method: string, path: string) => Promise<Decision>;

type Resolved = { registration: ApplicationRegistration } | { decision: Decision };

const forward = (reason: string, details: DecisionDetails = {}): Decision => ({
  action: 'forward',
  marker: false,
  reason,
  ...details,
});
const reject = (status: 401 | 403 | 503, reason: string, details: DecisionDetails = {}): Decision => ({
  action: 'reject',
  status,
  reason,
  ...details,
});

const inScope = ({ tenantScope }: ApplicationRegistration, tenantId: string) =>
  tenantScope.type === 'all' || tenantScope.tenantIds.includes(tenantId);

export function createAuthorizer({
  keycloakRootUrl,
  current,
  verifier,
  isTrustedClient,
  verifyTimeoutMs,
}: AuthorizerOptions): Authorize {
  // The registration that applies to the caller, or the decision when none can apply.
  function resolveRegistration(snapshot: AuthorizationSnapshot, tenantId: string, clientId: string): Resolved {
    const details = { tenantId, clientId };
    const { tenant, core } = snapshot.findRegistrations(tenantId, clientId);
    const coreInScope = core.filter((registration) => inScope(registration, tenantId));

    if (tenant.length > 1 || core.length > 1 || (tenant.length && coreInScope.length)) {
      return { decision: reject(403, 'ambiguous-registration', details) };
    }
    if (tenant.length) {
      return { registration: tenant[0] };
    }
    if (!core.length) {
      return { decision: forward('unregistered', details) };
    }
    if (!coreInScope.length) {
      return { decision: reject(403, 'outside-scope', details) };
    }
    if (!isTrustedClient(tenantId, clientId)) {
      return { decision: reject(403, 'untrusted-client', details) };
    }
    return { registration: coreInScope[0] };
  }

  async function verifyWithDeadline(req: IncomingMessage): Promise<Verification> {
    let timer: NodeJS.Timeout;
    const deadline = new Promise<never>((_resolve, rejectDeadline) => {
      timer = setTimeout(() => rejectDeadline(new Error('verification passed its deadline')), verifyTimeoutMs);
    });
    try {
      return await Promise.race([verifier.verify(req), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  return async (req, method, path) => {
    const caller = readCaller(req.headers.authorization, keycloakRootUrl);
    if (caller.kind === 'forward') {
      return forward(caller.reason);
    }

    const snapshot = current();
    if (!snapshot) {
      return reject(503, 'configuration-unavailable');
    }

    const tenantId = snapshot.tenantIdsByRealm.get(caller.realm);
    if (!tenantId) {
      return forward('unknown-realm');
    }

    const { clientId } = caller;
    const resolved = resolveRegistration(snapshot, tenantId, clientId);
    if ('decision' in resolved) {
      return resolved.decision;
    }

    const details = { tenantId, clientId };
    let verification: Verification;
    try {
      verification = await verifyWithDeadline(req);
    } catch {
      return reject(503, 'verification-error', details);
    }
    if ('reason' in verification) {
      return reject(401, `verification-failed: ${verification.reason}`, details);
    }

    const { registration } = resolved;
    if (!registration.enabled) {
      return forward('registration-off', details);
    }

    const permission = snapshot.findPermission(method, path);
    if (permission.kind === 'none') {
      return reject(403, 'endpoint-not-in-catalogue', details);
    }
    if (permission.kind === 'ambiguous') {
      return reject(403, 'endpoint-ambiguous', details);
    }

    // The roles come from the token that the verifier just checked: both read the same Authorization header.
    const granted = new Set(
      caller.roles.flatMap((role) => (Object.hasOwn(registration.roles, role) ? registration.roles[role] : [])),
    );
    const permissionDetails = { ...details, permissionId: permission.permissionId };
    return granted.has(permission.permissionId)
      ? { action: 'forward', marker: true, reason: 'granted', ...permissionDetails }
      : reject(403, 'permission-not-granted', permissionDetails);
  };
}
