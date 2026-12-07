import axios from 'axios';
import { MeterProvider } from '@opentelemetry/sdk-metrics';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { hostname } from 'os';
import { createLogger, transports } from 'winston';
import type { AuditAction } from '../audit';
import { createServiceRegistrar } from '../registration';
import { configureAutoInstrumentation, disableAutoInstrumentation } from '../trace';
import { adspId } from '../utils';
import { initializePlatform, initializeService } from './index';

jest.mock('axios');
jest.mock('@opentelemetry/sdk-metrics', () => ({
  ...jest.requireActual('@opentelemetry/sdk-metrics'),
  MeterProvider: jest.fn(() => ({ getMeter: () => jest.requireActual('@opentelemetry/api').createNoopMeter() })),
}));
jest.mock('../access', () => ({
  createTokenProvider: () => ({ getAccessToken: async () => 'service-token' }),
  createRealmStrategy: jest.fn(),
  createTenantStrategy: jest.fn(),
}));
jest.mock('../directory', () => ({
  createDirectory: () => ({
    getResourceUrl: async () => new URL('https://audit.example.test/audit/v1/case-service/events'),
  }),
}));
jest.mock('../configuration', () => ({
  createConfigurationService: () => ({ clearCached: jest.fn() }),
  createConfigurationHandler: jest.fn(),
}));
jest.mock('../configuration/configurationHandler', () => ({ createTenantConfigurationHandler: jest.fn() }));
jest.mock('../event', () => ({ createEventService: jest.fn() }));
jest.mock('../healthCheck', () => ({ createHealthCheck: jest.fn() }));
jest.mock('../metrics', () => ({
  createMetricsHandler: jest.fn(),
  initializeBenchmarkMetrics: jest.fn(),
  initializeCacheMetrics: jest.fn(),
}));
jest.mock('./telemetryShutdown', () => ({ registerTelemetryShutdown: jest.fn() }));
jest.mock('../registration', () => ({
  createServiceRegistrar: jest.fn(() => ({ register: jest.fn().mockResolvedValue(undefined) })),
}));
jest.mock('../tenant', () => ({
  createTenantService: () => ({ getTenants: async () => [] }),
  createTenantHandler: jest.fn(),
}));
jest.mock('../trace', () => ({
  createTraceHandler: jest.fn(),
  configureAutoInstrumentation: jest.fn(() => []),
  disableAutoInstrumentation: jest.fn(),
  StatementRedactionSpanProcessor: jest.requireActual('../trace/statementRedaction').StatementRedactionSpanProcessor,
}));

describe.each([
  { name: 'initializePlatform', initialize: initializePlatform },
  { name: 'initializeService', initialize: initializeService },
])('$name audit delivery', ({ initialize }) => {
  const logger = createLogger({ transports: [new transports.Console({ silent: true })] });
  const options = {
    serviceId: adspId`urn:ads:platform:case-service`,
    displayName: 'Case service',
    description: 'Case management',
    realm: 'case-team',
    clientSecret: 'test-secret',
    directoryUrl: new URL('https://directory.example.test'),
    accessServiceUrl: new URL('https://access.example.test'),
  };
  const action: AuditAction = {
    name: 'case.update',
    version: 1,
    category: 'administrative',
    severity: 'info',
    retentionClass: 'compliance',
  };
  const details = {
    actor: { id: 'user-1', type: 'user' as const },
    tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
  };
  const post = jest.mocked(axios.post);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    post.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('preserves an injected logger even when logLevel is also provided', async () => {
    // Arrange / Act
    const result = await initialize(options, { logger, logLevel: 'silly' });

    // Assert
    expect(result.logger).toBe(logger);
  });

  it('creates the existing SDK fallback logger when only logLevel is provided', async () => {
    // Arrange / Act
    const result = await initialize(options, { logLevel: 'debug' });

    // Assert
    expect(result.logger).not.toBe(logger);
    expect(result.logger.level).toBe('debug');
    expect(result.logger.defaultMeta).toEqual({ service: options.serviceId.toString() });

    result.logger.close();
  });

  it('returns a client that sends individual events without waiting for a timer', async () => {
    post.mockResolvedValue({ data: { accepted: 1, duplicates: 0, rejected: [] } });
    const { auditService } = await initialize({ ...options, auditActions: [action] }, { logger });

    await expect(auditService.record(action, details)).resolves.toMatchObject({ status: 'recorded' });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      'https://audit.example.test/audit/v1/case-service/events',
      { events: [expect.objectContaining({ action: 'case.update' })] },
      expect.any(Object),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes explicit batch and request options to the audit client', async () => {
    post.mockResolvedValue({ data: { accepted: 2, duplicates: 0, rejected: [] } });
    const { auditService } = await initialize(
      { ...options, audit: { batchSize: 10, batchIntervalMs: 25, requestTimeoutMs: 750 } },
      { logger },
    );

    const outcomes = Promise.all([auditService.record(action, details), auditService.record(action, details)]);
    await jest.advanceTimersByTimeAsync(24);
    expect(post).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);

    await expect(outcomes).resolves.toEqual([
      expect.objectContaining({ status: 'recorded' }),
      expect.objectContaining({ status: 'recorded' }),
    ]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      'https://audit.example.test/audit/v1/case-service/events',
      { events: [expect.any(Object), expect.any(Object)] },
      expect.objectContaining({ timeout: 750 }),
    );
  });

  it('keeps audit client options out of service registration', async () => {
    await initialize({ ...options, audit: { batchSize: 100 } }, { logger });

    const registrar = jest.mocked(createServiceRegistrar).mock.results[0].value;
    expect(registrar.register).toHaveBeenCalledWith(expect.not.objectContaining({ audit: expect.anything() }));
  });
});

describe('initializePlatform telemetry resource', () => {
  const logger = createLogger({ transports: [new transports.Console({ silent: true })] });
  const options = {
    serviceId: adspId`urn:ads:platform:case-service`,
    displayName: 'Case service',
    description: 'Case management',
    realm: 'case-team',
    clientSecret: 'test-secret',
    directoryUrl: new URL('https://directory.example.test'),
    accessServiceUrl: new URL('https://access.example.test'),
    metrics: 'https://collector.example.test',
  };
  const originalInstanceId = process.env.OTEL_SERVICE_INSTANCE_ID;

  async function getResourceAttributes() {
    await initializePlatform(options, { logger });
    return jest.mocked(MeterProvider).mock.calls[0][0].resource.attributes;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.OTEL_SERVICE_INSTANCE_ID;
  });

  afterAll(() => {
    if (originalInstanceId === undefined) {
      delete process.env.OTEL_SERVICE_INSTANCE_ID;
    } else {
      process.env.OTEL_SERVICE_INSTANCE_ID = originalInstanceId;
    }
  });

  it('identifies the replica by host name so replicas export separate series', async () => {
    const attributes = await getResourceAttributes();

    expect(attributes).toMatchObject({ 'service.name': 'case-service', 'service.instance.id': hostname() });
  });

  it('uses OTEL_SERVICE_INSTANCE_ID when it is set', async () => {
    process.env.OTEL_SERVICE_INSTANCE_ID = 'case-service-7d9f8-abcde';

    const attributes = await getResourceAttributes();

    expect(attributes['service.instance.id']).toBe('case-service-7d9f8-abcde');
  });

  it('falls back to the host name when OTEL_SERVICE_INSTANCE_ID is blank', async () => {
    process.env.OTEL_SERVICE_INSTANCE_ID = '  ';

    const attributes = await getResourceAttributes();

    expect(attributes['service.instance.id']).toBe(hostname());
  });
});

describe('initializePlatform auto-instrumentation', () => {
  const logger = createLogger({ transports: [new transports.Console({ silent: true })] });
  const options = {
    serviceId: adspId`urn:ads:platform:case-service`,
    displayName: 'Case service',
    description: 'Case management',
    clientSecret: 'test-secret',
    directoryUrl: new URL('https://directory.example.test'),
    accessServiceUrl: new URL('https://access.example.test'),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('enables auto-instrumentation when tracing is configured', async () => {
    await initializePlatform({ ...options, tracing: 'https://collector.example.test' }, { logger });

    expect(configureAutoInstrumentation).toHaveBeenCalledWith(undefined);
    expect(disableAutoInstrumentation).not.toHaveBeenCalled();
  });

  it('passes the per-instrumentation opt-out through', async () => {
    await initializePlatform(
      { ...options, tracing: { endpoint: 'https://collector.example.test', autoInstrumentation: { redis: false } } },
      { logger },
    );

    expect(configureAutoInstrumentation).toHaveBeenCalledWith({ redis: false });
  });

  it('unpatches instrumentation enabled on import when tracing is not configured', async () => {
    await initializePlatform(options, { logger });

    expect(configureAutoInstrumentation).not.toHaveBeenCalled();
    expect(disableAutoInstrumentation).toHaveBeenCalled();
  });

  it('leaves no provider registered or running when auto-instrumentation fails', async () => {
    const register = jest.spyOn(NodeTracerProvider.prototype, 'register');
    const shutdown = jest.spyOn(NodeTracerProvider.prototype, 'shutdown');
    jest.mocked(configureAutoInstrumentation).mockImplementationOnce(() => {
      throw new Error('patch failed');
    });

    const { tracerProvider } = await initializePlatform(
      { ...options, tracing: 'https://collector.example.test' },
      { logger },
    );

    expect(tracerProvider).toBeUndefined();
    expect(register).not.toHaveBeenCalled();
    expect(shutdown).toHaveBeenCalled();
    expect(disableAutoInstrumentation).toHaveBeenCalled();

    register.mockRestore();
    shutdown.mockRestore();
  });
});
