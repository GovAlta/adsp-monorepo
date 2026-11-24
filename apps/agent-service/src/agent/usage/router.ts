import { TenantService, UnauthorizedUserError, type User } from '@abgov/adsp-service-sdk';
import type { Request, RequestHandler } from 'express';
import type { Namespace, Socket } from 'socket.io';
import type { Logger } from 'winston';
import { getUserTokenExpiry } from '../utils/tokenExpiry';
import { canViewKeyUsage } from './access';
import { USAGE_RECORDED_EVENT, type UsageLedger } from './ledger';

export const KEY_USAGE_EVENT = 'key-usage';
/** Pushes follow a recorded call by at most this long, and are batched within it. */
export const KEY_USAGE_PUSH_THROTTLE_MS = 1000;
/** Viewers also get a push this often, as usage ages out of the windows and other pods record calls. */
export const KEY_USAGE_REFRESH_MS = 5000;
export const KEY_USAGE_REFUSED_MESSAGE = 'You are not allowed to view model key usage.';

interface KeyUsageProps {
  ledger: UsageLedger;
  tenantNames: Set<string>;
  logger: Logger;
}

interface KeyUsageNamespaceProps extends KeyUsageProps {
  tenantService: TenantService;
  /** How long before the user's token expires that a viewer is disconnected to reconnect with a fresh one. */
  tokenExpiryThresholdMs?: number;
}

const userOf = (socket: Socket) => (socket.request as Request).user as User | undefined;

export function getKeyUsage({ ledger, tenantNames }: Omit<KeyUsageProps, 'logger'>): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!canViewKeyUsage(req.user, req.tenant, tenantNames)) {
        throw new UnauthorizedUserError('view model key usage', req.user);
      }
      res.send(await ledger.summarize());
    } catch (err) {
      next(err);
    }
  };
}

/** Refuses the connection of anyone who may not see the key usage, so only viewers ever join the namespace. */
function authorizeViewer({
  tenantNames,
  tenantService,
}: Pick<KeyUsageNamespaceProps, 'tenantNames' | 'tenantService'>) {
  return async (socket: Socket, next: (err?: Error) => void) => {
    try {
      const user = userOf(socket);
      const tenant = user && !user.isCore && user.tenantId ? await tenantService.getTenant(user.tenantId) : undefined;
      next(canViewKeyUsage(user, tenant, tenantNames) ? undefined : new Error(KEY_USAGE_REFUSED_MESSAGE));
    } catch (err) {
      next(err instanceof Error ? err : new Error(String(err)));
    }
  };
}

/** Sends a new viewer the current usage, and ends the connection when their token expires so the role is checked again. */
function welcomeViewer({ ledger, logger, tokenExpiryThresholdMs = 0 }: KeyUsageNamespaceProps) {
  return async (socket: Socket) => {
    const user = userOf(socket);
    const expiry = getUserTokenExpiry(user);
    const expiryTimer =
      expiry !== null
        ? setTimeout(
            () => {
              socket.emit('session-expired', { code: 'USER_TOKEN_EXPIRED', message: 'Reconnect with a fresh token.' });
              socket.disconnect(true);
            },
            Math.max(expiry - tokenExpiryThresholdMs - Date.now(), 0),
          )
        : null;
    socket.on('disconnect', () => {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
      }
    });

    try {
      socket.emit(KEY_USAGE_EVENT, await ledger.summarize());
    } catch (err) {
      logger.warn(`Failed to read model key usage for user ${user?.name} (ID: ${user?.id}): ${err}`, {
        context: 'KeyUsage',
      });
    }
  };
}

/** Pushes the usage to every viewer after calls are recorded, batched, and on a timer as it ages. Returns a stop. */
function startPushes(namespace: Namespace, { ledger, logger }: KeyUsageProps): () => void {
  let pending: ReturnType<typeof setTimeout> | null = null;
  const push = async () => {
    pending = null;
    if (namespace.sockets.size < 1) {
      return;
    }
    try {
      namespace.emit(KEY_USAGE_EVENT, await ledger.summarize());
    } catch (err) {
      logger.warn(`Failed to read model key usage: ${err instanceof Error ? err.message : err}`, {
        context: 'KeyUsage',
      });
    }
  };
  const schedulePush = () => {
    if (!pending) {
      pending = setTimeout(push, KEY_USAGE_PUSH_THROTTLE_MS);
    }
  };

  ledger.on(USAGE_RECORDED_EVENT, schedulePush);
  const refresh = setInterval(schedulePush, KEY_USAGE_REFRESH_MS);
  refresh.unref();

  return () => {
    ledger.off(USAGE_RECORDED_EVENT, schedulePush);
    clearInterval(refresh);
    if (pending) {
      clearTimeout(pending);
    }
  };
}

/**
 * Live usage of the model key over socket.io: a viewer gets the current usage on connecting, then again whenever it
 * changes. Anyone else is refused before joining. Returns a function that stops the pushes.
 */
export function startKeyUsageNamespace(namespace: Namespace, props: KeyUsageNamespaceProps): () => void {
  namespace.use(authorizeViewer(props));
  namespace.on('connection', welcomeViewer(props));
  return startPushes(namespace, props);
}
