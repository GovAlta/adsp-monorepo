import { Logger } from 'winston';
import { TenantService } from '../tenant';
import { adspId } from '../utils';
import { createRealmStrategy } from './createRealmStrategy';
import { InvalidAuthorizationModeError } from './proxyAuthorization';

const isProxyAuthorizedMock = jest.fn();
jest.mock('./proxyAuthorization', () => ({
  ...jest.requireActual('./proxyAuthorization'),
  createProxyAuthorizationReader: () => isProxyAuthorizedMock,
}));

interface TestStrategy {
  _verify: (
    req: unknown,
    payload: Record<string, unknown>,
    done: (err: unknown, user?: Express.User | false) => void,
  ) => Promise<void>;
}

describe('createRealmStrategy', () => {
  const tenantServiceMock = {
    getTenantByRealm: jest.fn(),
  };
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  beforeEach(() => {
    isProxyAuthorizedMock.mockReset();
    isProxyAuthorizedMock.mockResolvedValue(false);
  });

  it('can create strategy', async () => {
    const strategy = await createRealmStrategy({
      realm: 'core',
      serviceId: adspId`urn:ads:platform:test`,
      tenantService: tenantServiceMock as unknown as TenantService,
      accessServiceUrl: new URL('https://access-service'),
      logger: loggerMock,
      ignoreServiceAud: false,
    });
    expect(strategy).toBeTruthy();
  });

  it('can create tenant realm strategy', async () => {
    tenantServiceMock.getTenantByRealm.mockResolvedValueOnce({
      id: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
      name: 'test',
      realm: 'test',
    });
    const strategy = await createRealmStrategy({
      realm: 'test',
      serviceId: adspId`urn:ads:platform:test`,
      tenantService: tenantServiceMock as unknown as TenantService,
      accessServiceUrl: new URL('https://access-service'),
      logger: loggerMock,
      ignoreServiceAud: false,
    });
    expect(strategy).toBeTruthy();
    expect(tenantServiceMock.getTenantByRealm).toHaveBeenCalled();
  });

  it('uses token from additional extractor for bearer', async () => {
    const strategy = (await createRealmStrategy({
      realm: 'core',
      serviceId: adspId`urn:ads:platform:test`,
      tenantService: tenantServiceMock as unknown as TenantService,
      accessServiceUrl: new URL('https://access-service'),
      logger: loggerMock,
      ignoreServiceAud: false,
      additionalExtractors: [() => 'custom-token'],
    })) as unknown as TestStrategy;

    const req = { headers: {} };
    const payload = {
      sub: 'abc',
      preferred_username: 'test-user',
      email: 'test@example.com',
      aud: 'urn:ads:platform:test',
    };
    const done = jest.fn();

    await strategy._verify(req, payload, done);

    expect(done).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        token: expect.objectContaining({ bearer: 'custom-token' }),
      }),
    );
  });

  describe('verify', () => {
    const createStrategy = async (ignoreServiceAud = false) =>
      (await createRealmStrategy({
        realm: 'core',
        serviceId: adspId`urn:ads:platform:test`,
        tenantService: tenantServiceMock as unknown as TenantService,
        accessServiceUrl: new URL('https://access-service'),
        logger: loggerMock,
        ignoreServiceAud,
      })) as unknown as TestStrategy;
    const req = { headers: { authorization: 'Bearer token' } };
    const payload = { sub: 'abc', preferred_username: 'test-user' };

    it.each([
      ['a string', 'urn:ads:platform:test'],
      ['an array', ['other', 'urn:ads:platform:test']],
    ])('accepts a token with the service audience as %s', async (_, aud) => {
      const strategy = await createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud }, done);

      expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ id: 'abc', isProxyAuthorized: false }));
    });

    it('fails a token without the service audience', async () => {
      const strategy = await createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud: 'other' }, done);

      expect(done).toHaveBeenCalledWith(null, false);
    });

    it('accepts a token without the service audience when the audience is ignored', async () => {
      const strategy = await createStrategy(true);
      const done = jest.fn();

      await strategy._verify(req, payload, done);

      expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ id: 'abc' }));
    });

    it('accepts a proxy-authorized token without the service audience', async () => {
      isProxyAuthorizedMock.mockResolvedValueOnce(true);
      const strategy = await createStrategy();
      const done = jest.fn();

      await strategy._verify(req, payload, done);

      expect(isProxyAuthorizedMock).toHaveBeenCalledWith(req);
      expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ id: 'abc', isProxyAuthorized: true }));
    });

    it('passes the error for an invalid marker', async () => {
      const error = new InvalidAuthorizationModeError();
      isProxyAuthorizedMock.mockRejectedValueOnce(error);
      const strategy = await createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud: 'urn:ads:platform:test' }, done);

      expect(done).toHaveBeenCalledWith(error);
    });
  });
});
