import { readConfig, readHostedConfig } from './config';

describe('readConfig', () => {
  it('uses the defaults when nothing is set', () => {
    expect(readConfig({})).toEqual({
      maxInFlight: 64,
      inFlightWaitMs: 1000,
      rateLimitPerMinute: 1200,
      liveToolMaxConcurrent: 8,
      trustedProxy: 'uniquelocal',
      corsOrigins: [],
      shutdownDelayMs: 5000,
      shutdownTimeoutMs: 30000,
    });
  });

  it('treats empty values as unset', () => {
    expect(readConfig({ MCP_MAX_IN_FLIGHT: '', MCP_RATE_LIMIT_PER_MINUTE: ' ', CORS_ORIGIN: '' })).toEqual(
      readConfig({}),
    );
  });

  it('parses each variable', () => {
    expect(
      readConfig({
        MCP_MAX_IN_FLIGHT: '10',
        MCP_IN_FLIGHT_WAIT_MS: ' 250 ',
        MCP_RATE_LIMIT_PER_MINUTE: '30',
        MCP_LIVE_TOOL_MAX_CONCURRENT: '2',
        TRUSTED_PROXY: 'loopback',
        CORS_ORIGIN: 'https://a.test',
      }),
    ).toEqual({
      maxInFlight: 10,
      inFlightWaitMs: 250,
      rateLimitPerMinute: 30,
      liveToolMaxConcurrent: 2,
      trustedProxy: 'loopback',
      corsOrigins: ['https://a.test'],
      shutdownDelayMs: 5000,
      shutdownTimeoutMs: 30000,
    });
  });

  it.each(['abc', '1.5', '-1', '10ms'])('rejects a non-integer MCP_MAX_IN_FLIGHT of %p', (value) => {
    expect(() => readConfig({ MCP_MAX_IN_FLIGHT: value })).toThrow(/MCP_MAX_IN_FLIGHT/);
  });

  it.each(['MCP_MAX_IN_FLIGHT', 'MCP_LIVE_TOOL_MAX_CONCURRENT'])('rejects 0 for %s', (name) => {
    expect(() => readConfig({ [name]: '0' })).toThrow(new RegExp(name));
  });

  it('accepts 0 for MCP_RATE_LIMIT_PER_MINUTE and MCP_IN_FLIGHT_WAIT_MS', () => {
    expect(readConfig({ MCP_RATE_LIMIT_PER_MINUTE: '0', MCP_IN_FLIGHT_WAIT_MS: '0' })).toMatchObject({
      rateLimitPerMinute: 0,
      inFlightWaitMs: 0,
    });
  });

  it('normalises CORS_ORIGIN entries', () => {
    expect(readConfig({ CORS_ORIGIN: ' https://a.test/ ,https://b.test:8443,, ' }).corsOrigins).toEqual([
      'https://a.test',
      'https://b.test:8443',
    ]);
  });

  it('treats CORS_ORIGIN=* as allow-all', () => {
    expect(readConfig({ CORS_ORIGIN: ' * ' }).corsOrigins).toBe('*');
  });

  it('rejects * mixed with origins', () => {
    expect(() => readConfig({ CORS_ORIGIN: '*,https://a.test' })).toThrow(/CORS_ORIGIN/);
  });

  it.each([
    ['true', true],
    ['false', false],
    ['2', 2],
    ['10.0.0.0/8, loopback', '10.0.0.0/8, loopback'],
  ])('parses TRUSTED_PROXY %p', (value, expected) => {
    expect(readConfig({ TRUSTED_PROXY: value }).trustedProxy).toEqual(expected);
  });

  it('parses the shutdown delay and timeout', () => {
    expect(readConfig({ MCP_SHUTDOWN_DELAY_MS: '0', MCP_SHUTDOWN_TIMEOUT_MS: '45000' })).toMatchObject({
      shutdownDelayMs: 0,
      shutdownTimeoutMs: 45000,
    });
  });

  it('rejects a shutdown delay that is not shorter than the timeout', () => {
    expect(() => readConfig({ MCP_SHUTDOWN_DELAY_MS: '30000', MCP_SHUTDOWN_TIMEOUT_MS: '30000' })).toThrow(
      /MCP_SHUTDOWN_DELAY_MS/,
    );
  });

  describe('hosted sign-in settings', () => {
    const AUTH_ENV = {
      MCP_PUBLIC_URL: 'https://mcp.example.test/',
      ADSP_ACCESS_SERVICE_URL: 'https://access.example.test',
      ADSP_DIRECTORY_SERVICE_URL: 'https://directory.example.test/',
    };

    describe('sign-in store settings', () => {
      it('keeps sign-ins in memory when nothing is set, so stdio and local HTTP need no Redis', () => {
        expect(readHostedConfig(AUTH_ENV).signInStore).toEqual({ kind: 'memory' });
      });

      it.each(['Redis', 'redis-cluster', 'none'])('refuses SIGNIN_STORE "%s"', (value) => {
        expect(() => readHostedConfig({ ...AUTH_ENV, SIGNIN_STORE: value })).toThrow(/SIGNIN_STORE/);
      });

      it('names every missing Redis setting in one error', () => {
        expect(() => readHostedConfig({ ...AUTH_ENV, SIGNIN_STORE: 'redis' })).toThrow(
          'The redis sign-in store needs REDIS_URL; missing REDIS_URL.',
        );
      });

      it('reads a rediss url, the password and the ca file', () => {
        const config = readHostedConfig({
          ...AUTH_ENV,
          SIGNIN_STORE: 'redis',
          REDIS_URL: 'rediss://adsp-sdk-mcp-server-redis:6379',
          REDIS_PASSWORD: 'from-the-secret',
          REDIS_CA_FILE: '/etc/redis-ca/service-ca.crt',
        });

        expect(config.signInStore).toEqual({
          kind: 'redis',
          url: 'rediss://adsp-sdk-mcp-server-redis:6379',
          password: 'from-the-secret',
          caCertificateFile: '/etc/redis-ca/service-ca.crt',
          keyPrefix: 'mcp:signin:',
        });
      });

      it('refuses a plaintext redis url off loopback, so a token never crosses the network in the clear', () => {
        expect(() =>
          readHostedConfig({ ...AUTH_ENV, SIGNIN_STORE: 'redis', REDIS_URL: 'redis://some-redis:6379' }),
        ).toThrow(/REDIS_URL/);
      });

      it('allows a plaintext redis url on loopback, for a developer running Redis locally', () => {
        const config = readHostedConfig({
          ...AUTH_ENV,
          SIGNIN_STORE: 'redis',
          REDIS_URL: 'redis://127.0.0.1:6379',
        });

        expect(config.signInStore).toMatchObject({ kind: 'redis', url: 'redis://127.0.0.1:6379' });
      });
    });

    it('stops HTTP mode at startup when none of the three is set, since every request signs in', () => {
      expect(() => readHostedConfig({})).toThrow(
        /MCP_PUBLIC_URL, ADSP_ACCESS_SERVICE_URL, ADSP_DIRECTORY_SERVICE_URL; missing MCP_PUBLIC_URL, ADSP_ACCESS_SERVICE_URL, ADSP_DIRECTORY_SERVICE_URL/,
      );
    });

    it('is not read by readConfig, so stdio users can keep the adsp-cli URL overrides', () => {
      const adspCliOverrides = {
        ADSP_ACCESS_SERVICE_URL: 'http://access.internal.example',
        ADSP_DIRECTORY_SERVICE_URL: 'https://directory.override.example.com',
      };

      expect(() => readConfig(adspCliOverrides)).not.toThrow();
      expect(readConfig({ ...adspCliOverrides, MCP_PUBLIC_URL: 'https://mcp.example.test' })).not.toHaveProperty(
        'auth',
      );
    });

    it('keeps the shared settings', () => {
      expect(readHostedConfig({ ...AUTH_ENV, MCP_MAX_IN_FLIGHT: '7' }).maxInFlight).toBe(7);
    });

    it('reads and normalises all three, with the core realm and client defaults', () => {
      expect(readHostedConfig(AUTH_ENV).auth).toEqual({
        publicUrl: 'https://mcp.example.test',
        accessServiceUrl: 'https://access.example.test',
        directoryServiceUrl: 'https://directory.example.test',
        coreRealm: 'core',
        mcpClientId: 'urn:ads:platform:adsp-mcp',
        serverClientId: 'urn:ads:platform:adsp-mcp-server',
        tenantClientId: 'urn:ads:platform:adsp-mcp',
        environmentName: 'directory.example.test',
      });
    });

    it('reads the environment name that the tenant confirmation page shows', () => {
      expect(readHostedConfig({ ...AUTH_ENV, ADSP_ENVIRONMENT_NAME: ' UAT ' }).auth.environmentName).toBe('UAT');
    });

    it('reads the core realm and client ids', () => {
      expect(
        readHostedConfig({
          ...AUTH_ENV,
          ADSP_CORE_REALM: ' platform ',
          MCP_CLIENT_ID: 'mcp-client',
          MCP_SERVER_CLIENT_ID: 'mcp-server-client',
          MCP_TENANT_CLIENT_ID: ' mcp-tenant-client ',
        }).auth,
      ).toMatchObject({
        coreRealm: 'platform',
        mcpClientId: 'mcp-client',
        serverClientId: 'mcp-server-client',
        tenantClientId: 'mcp-tenant-client',
      });
    });

    it.each(['a.b', '../core', 'x'.repeat(65)])('rejects %p as the core realm', (value) => {
      expect(() => readHostedConfig({ ...AUTH_ENV, ADSP_CORE_REALM: value })).toThrow(/ADSP_CORE_REALM/);
    });

    it('names the settings that are missing when only some are set', () => {
      expect(() => readHostedConfig({ MCP_PUBLIC_URL: AUTH_ENV.MCP_PUBLIC_URL })).toThrow(
        /ADSP_ACCESS_SERVICE_URL.*ADSP_DIRECTORY_SERVICE_URL/,
      );
    });

    it.each(['http://access.example.test', 'not a url', 'ftp://access.example.test'])(
      'rejects %p as an access service URL',
      (value) => {
        expect(() => readHostedConfig({ ...AUTH_ENV, ADSP_ACCESS_SERVICE_URL: value })).toThrow(
          /ADSP_ACCESS_SERVICE_URL/,
        );
      },
    );

    it.each(['http://127.0.0.1:4321', 'http://localhost:4321'])('allows plain http on loopback (%p)', (value) => {
      expect(readHostedConfig({ ...AUTH_ENV, MCP_PUBLIC_URL: value }).auth?.publicUrl).toBe(value);
    });

    it.each([undefined, '', 'false'])('leaves offline mode off for MCP_OFFLINE_MODE=%p', (value) => {
      expect(readHostedConfig({ ...AUTH_ENV, MCP_OFFLINE_MODE: value }).offlineMode).toBe(false);
    });

    it('turns offline mode on when MCP_PUBLIC_URL is on loopback', () => {
      expect(
        readHostedConfig({ ...AUTH_ENV, MCP_PUBLIC_URL: 'http://localhost:3000', MCP_OFFLINE_MODE: 'true' })
          .offlineMode,
      ).toBe(true);
    });

    it('refuses offline mode when MCP_PUBLIC_URL is not on loopback', () => {
      expect(() => readHostedConfig({ ...AUTH_ENV, MCP_OFFLINE_MODE: 'true' })).toThrow(/MCP_OFFLINE_MODE/);
    });

    it('rejects a value other than true or false for MCP_OFFLINE_MODE', () => {
      expect(() =>
        readHostedConfig({ ...AUTH_ENV, MCP_PUBLIC_URL: 'http://localhost:3000', MCP_OFFLINE_MODE: 'yes' }),
      ).toThrow(/MCP_OFFLINE_MODE/);
    });
  });
});
