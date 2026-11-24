import { AdspId, UnauthorizedUserError, type TenantService, type User } from '@abgov/adsp-service-sdk';
import { EventEmitter } from 'events';
import type { Request, Response } from 'express';
import type { Namespace } from 'socket.io';
import type { Logger } from 'winston';
import { MemoryUsageLedger } from './ledger';
import {
  getKeyUsage,
  KEY_USAGE_EVENT,
  KEY_USAGE_PUSH_THROTTLE_MS,
  KEY_USAGE_REFUSED_MESSAGE,
  startKeyUsageNamespace,
} from './router';

const TENANT_NAMES = new Set(['platform', 'autotest']);
const AUTOTEST = { id: AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/autotest'), name: 'autotest' };
const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() } as unknown as Logger;

const tenantAdmin = {
  id: 'admin-1',
  name: 'Admin',
  isCore: false,
  tenantId: AUTOTEST.id,
  roles: ['urn:ads:platform:tenant-service:tenant-admin'],
} as User;
const agentUser = { ...tenantAdmin, id: 'user-1', roles: ['urn:ads:platform:agent-service:agent-user'] } as User;

type Middleware = (socket: unknown, next: (err?: Error) => void) => void;

/** A namespace that, like socket.io, admits a socket only once every middleware passes it. */
function fakeNamespace() {
  const middlewares: Middleware[] = [];
  const events = new EventEmitter();
  const sockets = new Map<string, unknown>();
  const emitToAll = jest.fn();
  const namespace = {
    sockets,
    emit: emitToAll,
    use: (middleware: Middleware) => middlewares.push(middleware),
    on: (event: string, listener: (...args: unknown[]) => void) => events.on(event, listener),
  };

  const connect = async (user: User) => {
    const handlers = new EventEmitter();
    const socket = {
      id: user.id,
      request: { user },
      emit: jest.fn(),
      disconnect: jest.fn(() => handlers.emit('disconnect')),
      on: (event: string, listener: () => void) => handlers.on(event, listener),
    };
    for (const middleware of middlewares) {
      const error = await new Promise<Error | undefined>((resolve) => middleware(socket, resolve));
      if (error) {
        return { socket, error };
      }
    }
    sockets.set(user.id, socket);
    await Promise.all(events.listeners('connection').map((listener) => listener(socket)));
    return { socket, error: undefined };
  };

  return { namespace: namespace as unknown as Namespace, emitToAll, connect };
}

describe('getKeyUsage', () => {
  const ledger = new MemoryUsageLedger({ perMinute: 20000, per5Minutes: 100000 });

  it('answers a tenant admin of a listed tenant with the key usage', async () => {
    // Arrange
    const res = { send: jest.fn() } as unknown as Response;
    const next = jest.fn();

    // Act
    await getKeyUsage({ ledger, tenantNames: TENANT_NAMES })(
      { user: tenantAdmin, tenant: AUTOTEST } as unknown as Request,
      res,
      next,
    );

    // Assert
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({ limits: { perMinute: 20000, per5Minutes: 100000 } }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses everyone else', async () => {
    // Arrange
    const res = { send: jest.fn() } as unknown as Response;
    const next = jest.fn();

    // Act
    await getKeyUsage({ ledger, tenantNames: TENANT_NAMES })(
      { user: agentUser, tenant: AUTOTEST } as unknown as Request,
      res,
      next,
    );

    // Assert
    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    expect(res.send).not.toHaveBeenCalled();
  });
});

describe('startKeyUsageNamespace', () => {
  const tenantService = { getTenant: jest.fn().mockResolvedValue(AUTOTEST) } as unknown as TenantService;
  let stop: () => void;

  afterEach(() => {
    stop?.();
    jest.useRealTimers();
  });

  function start(ledger = new MemoryUsageLedger({ perMinute: 0, per5Minutes: 0 })) {
    const fake = fakeNamespace();
    stop = startKeyUsageNamespace(fake.namespace, { ledger, tenantNames: TENANT_NAMES, logger, tenantService });
    return { ...fake, ledger };
  }

  it('sends a viewer the current usage as soon as they connect', async () => {
    // Arrange
    const { connect } = start();

    // Act
    const { socket, error } = await connect(tenantAdmin);

    // Assert
    expect(error).toBeUndefined();
    expect(socket.emit).toHaveBeenCalledWith(
      KEY_USAGE_EVENT,
      expect.objectContaining({ lastMinute: expect.any(Object) }),
    );
  });

  it('refuses a user who may not see the key usage before they join, so no push reaches them', async () => {
    // Arrange
    jest.useFakeTimers();
    const { connect, ledger, emitToAll } = start();

    // Act
    const { error } = await connect(agentUser);
    ledger.record({ model: 'GOA-Default', outcome: 'ok', totalTokens: 100 });
    await jest.advanceTimersByTimeAsync(KEY_USAGE_PUSH_THROTTLE_MS);

    // Assert
    expect(error?.message).toBe(KEY_USAGE_REFUSED_MESSAGE);
    expect(emitToAll).not.toHaveBeenCalled();
  });

  it('pushes the usage once to viewers after calls are recorded close together', async () => {
    // Arrange
    jest.useFakeTimers();
    const { connect, ledger, emitToAll } = start();
    await connect(tenantAdmin);

    // Act
    ledger.record({ model: 'GOA-Default', outcome: 'ok', totalTokens: 100 });
    ledger.record({ model: 'GOA-Default', outcome: 'ok', totalTokens: 200 });
    await jest.advanceTimersByTimeAsync(KEY_USAGE_PUSH_THROTTLE_MS);

    // Assert
    expect(emitToAll).toHaveBeenCalledTimes(1);
    expect(emitToAll).toHaveBeenCalledWith(
      KEY_USAGE_EVENT,
      expect.objectContaining({ lastMinute: { tokens: 300, calls: 2 } }),
    );
  });

  it('disconnects a viewer when their token expires, so the role is checked again on reconnecting', async () => {
    // Arrange
    jest.useFakeTimers({ now: Date.parse('2026-11-23T18:00:00Z') });
    const { connect } = start();
    const expiresInAMinute = {
      ...tenantAdmin,
      token: { exp: Date.parse('2026-11-23T18:01:00Z') / 1000 },
    } as unknown as User;
    const { socket } = await connect(expiresInAMinute);

    // Act
    await jest.advanceTimersByTimeAsync(60_000);

    // Assert
    expect(socket.emit).toHaveBeenCalledWith(
      'session-expired',
      expect.objectContaining({ code: 'USER_TOKEN_EXPIRED' }),
    );
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });
});
