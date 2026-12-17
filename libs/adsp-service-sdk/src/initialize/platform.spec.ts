import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { createLogger } from 'winston';
import { HttpDurationExemplars, httpDurationExemplars } from '../metrics/httpDurationExemplars';
import { adspId } from '../utils';
import { initializePlatform } from './platform';

jest.mock('axios');
jest.mock('../registration', () => ({
  createServiceRegistrar: () => ({ register: jest.fn().mockResolvedValue(undefined) }),
}));
jest.mock('./telemetryShutdown', () => ({ registerTelemetryShutdown: jest.fn() }));

describe('initializePlatform HTTP exemplars', () => {
  const options = {
    serviceId: adspId`urn:ads:platform:case-service`,
    displayName: 'Case service',
    description: 'Case management',
    realm: 'core',
    clientSecret: 'test-secret',
    directoryUrl: new URL('https://directory.example.test'),
    accessServiceUrl: new URL('https://access.example.test'),
    metrics: { endpoint: 'https://metrics.example.test', headers: { 'x-source': 'case-service' } },
  };
  const logger = createLogger({ silent: true });

  afterEach(() => jest.restoreAllMocks());

  it('uses the same sampler for HTTP recording and export, retaining the separate metrics endpoint and headers', async () => {
    jest.spyOn(NodeTracerProvider.prototype, 'register').mockImplementation(() => undefined);
    const createExporter = jest.spyOn(HttpDurationExemplars.prototype, 'createExporter');
    const { meterProvider, tracerProvider } = await initializePlatform(
      { ...options, tracing: { endpoint: 'https://traces.example.test', autoInstrumentation: false } },
      { logger },
    );
    try {
      expect(meterProvider).toBeDefined();
      expect(createExporter).toHaveBeenCalledWith({
        url: 'https://metrics.example.test/v1/metrics',
        headers: options.metrics.headers,
      });
      expect(httpDurationExemplars.get(meterProvider)).toBe(createExporter.mock.contexts[0]);
    } finally {
      await meterProvider?.shutdown();
      await tracerProvider?.shutdown();
    }
  });

  it('still provides metrics without an exemplar sampler when tracing is disabled', async () => {
    const { meterProvider } = await initializePlatform(options, { logger });
    try {
      expect(meterProvider).toBeDefined();
      expect(httpDurationExemplars.has(meterProvider)).toBe(false);
    } finally {
      await meterProvider?.shutdown();
    }
  });
});
