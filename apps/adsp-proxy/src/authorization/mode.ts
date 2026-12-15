import type { Logger } from 'winston';
import type { Authorize, Decision } from './authorizer';

export type AuthorizationMode = 'off' | 'observe' | 'on';
export const AUTHORIZATION_MODES: AuthorizationMode[] = ['off', 'observe', 'on'];

// Observe logs only the decisions that involve a registration. The loader already logs a stale configuration.
const UNLOGGED_REASONS = new Set([
  'no-token',
  'not-adsp',
  'no-azp',
  'core-realm',
  'unknown-realm',
  'unregistered',
  'configuration-unavailable',
]);

function describe(decision: Decision): string {
  if (decision.action === 'reject') {
    return `reject the request with ${decision.status}`;
  }
  return decision.marker ? 'forward the request with the marker' : 'forward the request without the marker';
}

export function authorizeFor(
  mode: AuthorizationMode,
  authorize: Authorize,
  logger: Pick<Logger, 'info' | 'warn'>,
): Authorize | undefined {
  if (mode === 'off') {
    return undefined;
  }
  if (mode === 'on') {
    return authorize;
  }

  return async (req, method, path) => {
    try {
      const decision = await authorize(req, method, path);
      if (!UNLOGGED_REASONS.has(decision.reason)) {
        const { reason, tenantId, clientId, permissionId } = decision;
        logger.info(`In observe mode, the proxy would ${describe(decision)}.`, {
          reason,
          tenantId,
          clientId,
          permissionId,
          method,
          path,
        });
      }
    } catch (err) {
      logger.warn('In observe mode, the proxy could not decide a request.', { method, path, error: err?.message });
    }
    return { action: 'forward', marker: false, reason: 'observe' };
  };
}

export function isReadyFor(mode: AuthorizationMode, listening: boolean, loaded: boolean): boolean {
  return listening && (mode !== 'on' || loaded);
}
