import type { IncomingMessage } from 'http';
import type { Authorize, Decision } from './authorizer';
import { authorizeFor, isReadyFor } from './mode';

const req = {} as IncomingMessage;
const granted: Decision = {
  action: 'forward',
  marker: true,
  reason: 'granted',
  tenantId: 't1',
  clientId: 'forms-app',
  permissionId: 'form.read',
};
const forbidden: Decision = { action: 'reject', status: 403, reason: 'permission-not-granted', clientId: 'forms-app' };
const unauthenticated: Decision = { action: 'reject', status: 401, reason: 'verification-failed: jwt expired' };
const unregistered: Decision = { action: 'forward', marker: false, reason: 'unregistered' };
const unavailable: Decision = { action: 'reject', status: 503, reason: 'configuration-unavailable' };

describe('authorizeFor', () => {
  let logger: { info: jest.Mock; warn: jest.Mock };
  const deciding =
    (decision: Decision): Authorize =>
    async () =>
      decision;

  beforeEach(() => {
    logger = { info: jest.fn(), warn: jest.fn() };
  });

  it('off has no authorizer', () => {
    expect(authorizeFor('off', deciding(granted), logger)).toBeUndefined();
  });

  it('on uses the authorizer', async () => {
    const authorize = authorizeFor('on', deciding(forbidden), logger);

    expect(await authorize(req, 'GET', '/form/v1/forms')).toBe(forbidden);
  });

  it('observe forwards with no marker whatever the decision', async () => {
    for (const decision of [granted, forbidden, unauthenticated]) {
      const authorize = authorizeFor('observe', deciding(decision), logger);

      expect(await authorize(req, 'GET', '/form/v1/forms')).toMatchObject({ action: 'forward', marker: false });
    }
    const throwing = authorizeFor(
      'observe',
      async () => {
        throw new Error('boom');
      },
      logger,
    );

    expect(await throwing(req, 'GET', '/form/v1/forms')).toMatchObject({ action: 'forward', marker: false });
    expect(logger.info).toHaveBeenCalledTimes(3);
    for (const [message] of logger.info.mock.calls) {
      expect(message).toContain('would');
    }
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('observe logs the details of a decision', async () => {
    await authorizeFor('observe', deciding(granted), logger)(req, 'GET', '/form/v1/forms');

    expect(logger.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        reason: 'granted',
        tenantId: 't1',
        clientId: 'forms-app',
        permissionId: 'form.read',
        method: 'GET',
        path: '/form/v1/forms',
      }),
    );
  });

  it('observe does not log unregistered callers or a missing configuration', async () => {
    await authorizeFor('observe', deciding(unregistered), logger)(req, 'GET', '/form/v1/forms');
    await authorizeFor('observe', deciding(unavailable), logger)(req, 'GET', '/form/v1/forms');

    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe('isReadyFor', () => {
  it('off is ready when listening', () => {
    expect(isReadyFor('off', true, false)).toBe(true);
  });

  it('observe is ready when listening', () => {
    expect(isReadyFor('observe', true, false)).toBe(true);
  });

  it('on is ready only after the first load', () => {
    expect(isReadyFor('on', true, false)).toBe(false);
    expect(isReadyFor('on', true, true)).toBe(true);
  });

  it('no mode is ready when not listening', () => {
    for (const mode of ['off', 'observe', 'on'] as const) {
      expect(isReadyFor(mode, false, true)).toBe(false);
    }
  });
});
