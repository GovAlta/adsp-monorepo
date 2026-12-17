import { Logger } from 'winston';
import { TenantService } from '../tenant';
import { adspId } from '../utils';
import { createTenantStrategy } from './createTenantStrategy';
import { InvalidAuthorizationModeError } from './proxyAuthorization';

const isProxyAuthorizedMock = jest.fn();
const getTenantByIssuerMock = jest.fn();
jest.mock('./proxyAuthorization', () => ({
  ...jest.requireActual('./proxyAuthorization'),
  createProxyAuthorizationReader: () => isProxyAuthorizedMock,
}));
jest.mock('./issuerCache', () => ({
  IssuerCache: jest.fn().mockImplementation(() => ({ getTenantByIssuer: getTenantByIssuerMock })),
}));

interface TestStrategy {
  _verify: (
    req: unknown,
    payload: Record<string, unknown>,
    done: (err: unknown, user?: Express.User | false, info?: unknown) => void,
  ) => Promise<void>;
}

describe('createTenantStrategy', () => {
  const tenantServiceMock = {
    getTenants: jest.fn().mockResolvedValue([]),
  };
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;

  beforeEach(() => {
    isProxyAuthorizedMock.mockReset();
    isProxyAuthorizedMock.mockResolvedValue(false);
    getTenantByIssuerMock.mockReset();
    getTenantByIssuerMock.mockResolvedValue({ id: tenantId, name: 'test', realm: 'test' });
  });

  it('can create strategy', () => {
    const strategy = createTenantStrategy({
      serviceId: adspId`urn:ads:platform:test`,
      tenantService: tenantServiceMock as unknown as TenantService,
      accessServiceUrl: new URL('https://access-service'),
      logger: loggerMock,
      ignoreServiceAud: false,
    });
    expect(strategy).toBeTruthy();
  });

  it('uses token from additional extractor for bearer', async () => {
    const strategy = createTenantStrategy({
      serviceId: adspId`urn:ads:platform:test`,
      tenantService: tenantServiceMock as unknown as TenantService,
      accessServiceUrl: new URL('https://access-service'),
      logger: loggerMock,
      ignoreServiceAud: false,
      additionalExtractors: [() => 'custom-token'],
    }) as unknown as TestStrategy;

    const req = { headers: {} };
    const payload = {
      iss: 'https://access-service/auth/realms/test',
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
      null,
    );
  });

  describe('verify', () => {
    const createStrategy = (ignoreServiceAud = false) =>
      createTenantStrategy({
        serviceId: adspId`urn:ads:platform:test`,
        tenantService: tenantServiceMock as unknown as TenantService,
        accessServiceUrl: new URL('https://access-service'),
        logger: loggerMock,
        ignoreServiceAud,
      }) as unknown as TestStrategy;
    const req = { headers: { authorization: 'Bearer token' } };
    const payload = { iss: 'https://access-service/auth/realms/test', sub: 'abc', preferred_username: 'test-user' };

    it('accepts a token with the service audience', async () => {
      const strategy = createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud: ['other', 'urn:ads:platform:test'] }, done);

      expect(done).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ id: 'abc', tenantId, isProxyAuthorized: false }),
        null,
      );
    });

    it('fails a token without the service audience', async () => {
      const strategy = createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud: 'other' }, done);

      expect(done).toHaveBeenCalledWith(null, false);
      expect(getTenantByIssuerMock).not.toHaveBeenCalled();
    });

    it('accepts a token without the service audience when the audience is ignored', async () => {
      const strategy = createStrategy(true);
      const done = jest.fn();

      await strategy._verify(req, payload, done);

      expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ id: 'abc' }), null);
    });

    it('accepts a proxy-authorized token without the service audience', async () => {
      isProxyAuthorizedMock.mockResolvedValueOnce(true);
      const strategy = createStrategy();
      const done = jest.fn();

      await strategy._verify(req, payload, done);

      expect(isProxyAuthorizedMock).toHaveBeenCalledWith(req);
      expect(done).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ id: 'abc', tenantId, isProxyAuthorized: true }),
        null,
      );
    });

    it('passes the error for an invalid marker', async () => {
      const error = new InvalidAuthorizationModeError();
      isProxyAuthorizedMock.mockRejectedValueOnce(error);
      const strategy = createStrategy();
      const done = jest.fn();

      await strategy._verify(req, { ...payload, aud: 'urn:ads:platform:test' }, done);

      expect(done).toHaveBeenCalledWith(error);
    });
  });
});
