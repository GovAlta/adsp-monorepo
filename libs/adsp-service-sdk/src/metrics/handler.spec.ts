import axios from 'axios';
import { Request, Response } from 'express';
import * as responseTime from 'response-time';
import { context as otelContext, createContextKey, trace, TraceFlags } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { Logger } from 'winston';
import { adspId } from '../utils';
import { createMetricsHandler, writeMetrics } from './handler';
import { benchmark } from './benchmark';
import { HttpDurationExemplars, httpDurationExemplars } from './httpDurationExemplars';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

jest.mock('response-time');
const responseTimeMock = responseTime as jest.MockedFunction<typeof responseTime>;

describe('handler', () => {
  const serviceId = adspId`urn:ads:platform:test-service`;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const tokenProviderMock = {
    getAccessToken: jest.fn(() => Promise.resolve('token')),
  };

  const directoryMock = {
    getServiceUrl: jest.fn(() => Promise.resolve(new URL('https://value-service/value/v1'))),
    getResourceUrl: jest.fn(),
  };

  const valueUrl = new URL('https://value-service/value/v1/test-service/values/service-metrics');

  beforeEach(() => {
    responseTimeMock.mockClear();
  });

  describe('createMetricsHandler', () => {
    it('can create handler', async () => {
      responseTimeMock.mockReturnValueOnce((req, res, next) => next());
      const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock);
      expect(handler).toBeTruthy();
    });

    it('can handle request', async () => {
      const req = { tenant: { id: tenantId } };
      const res = { on: jest.fn(), writeHead: jest.fn() };
      const next = jest.fn();

      responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => fn(req, res, 123));
      const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock);
      handler(req as unknown as Request, res as unknown as Response, next);
    });

    it('can handle request with user tenant context', async () => {
      const req = { user: { tenantId } };
      const res = { on: jest.fn(), writeHead: jest.fn() };
      const next = jest.fn();

      responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => fn(req, res, 123));
      const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock);
      handler(req as unknown as Request, res as unknown as Response, next);
    });

    it('can handle request with static tenant context', async () => {
      const req = { user: { tenantId } };
      const res = { on: jest.fn(), writeHead: jest.fn() };
      const next = jest.fn();

      responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => fn(req, res, 123));
      const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock, tenantId);
      handler(req as unknown as Request, res as unknown as Response, next);
    });

    it('can handle request with benchmark metric', async () => {
      const req = { user: { tenantId } };
      const res = { on: jest.fn(), writeHead: jest.fn() };
      const next = jest.fn();

      responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => {
        benchmark(req, 'test', 321);
        fn(req, res, 123);
      });
      const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock, tenantId);
      handler(req as unknown as Request, res as unknown as Response, next);
    });

    it('can release the active gauge when a request is aborted without finishing', async () => {
      const activeRequestsAdd = jest.fn();
      const meterProviderMock = {
        getMeter: () => ({
          createCounter: () => ({ add: jest.fn() }),
          createHistogram: () => ({ record: jest.fn() }),
          createUpDownCounter: () => ({ add: activeRequestsAdd }),
        }),
      };
      const listeners: Record<string, Array<() => void>> = {};
      const req = { method: 'GET' };
      const res = {
        on: jest.fn((event: string, cb: () => void) => {
          (listeners[event] = listeners[event] || []).push(cb);
        }),
        writeHead: jest.fn(),
      };

      responseTimeMock.mockImplementationOnce(() => (_req, _res, _next) => undefined);
      const handler = await createMetricsHandler(
        serviceId,
        loggerMock,
        tokenProviderMock,
        directoryMock,
        tenantId,
        meterProviderMock as never,
      );

      handler(req as unknown as Request, res as unknown as Response, jest.fn());
      expect(activeRequestsAdd).toHaveBeenCalledWith(1, { 'http.request.method': 'GET' });

      // No finish: the client went away. response-time never fires, so only close can release it.
      listeners['close'].forEach((cb) => cb());
      expect(activeRequestsAdd).toHaveBeenCalledWith(-1, { 'http.request.method': 'GET' });
    });

    it('can record OpenTelemetry metrics when meter provider is provided', async () => {
      const requestCountAdd = jest.fn();
      const requestDurationRecord = jest.fn();
      const activeRequestsAdd = jest.fn();
      const errorCountAdd = jest.fn();
      const meterProviderMock = {
        getMeter: jest.fn(() => ({
          createCounter: jest
            .fn()
            .mockReturnValueOnce({ add: requestCountAdd })
            .mockReturnValueOnce({ add: errorCountAdd }),
          createHistogram: jest.fn().mockReturnValue({ record: requestDurationRecord }),
          createUpDownCounter: jest.fn().mockReturnValue({ add: activeRequestsAdd }),
        })),
      };

      const req = {
        method: 'GET',
        baseUrl: '/resource',
        route: { path: '/:id' },
        user: { tenantId },
      };
      const listeners: Record<string, Array<() => void>> = {};
      const res = {
        on: jest.fn((event: string, cb: () => void) => {
          (listeners[event] = listeners[event] || []).push(cb);
        }),
        writeHead: jest.fn(),
        statusCode: 503,
      };
      const next = jest.fn();

      responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => fn(req, res, 123));
      const handler = await createMetricsHandler(
        serviceId,
        loggerMock,
        tokenProviderMock,
        directoryMock,
        tenantId,
        meterProviderMock as never,
      );

      handler(req as unknown as Request, res as unknown as Response, next);

      expect(requestCountAdd).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          'http.request.method': 'GET',
          'http.route': '/resource/:id',
          'http.response.status_code': 503,
          'adsp.tenant': 'test',
          adsp_tenant_id: 'test',
        }),
      );
      expect(requestDurationRecord).toHaveBeenCalledWith(
        123,
        expect.objectContaining({
          'http.request.method': 'GET',
          'http.route': '/resource/:id',
          'http.response.status_code': 503,
        }),
      );
      expect(activeRequestsAdd).toHaveBeenCalledWith(1, { 'http.request.method': 'GET' });

      // The gauge is released on the response terminating, not from the response-time callback,
      // so that an aborted connection (close without finish) does not leave it incremented.
      expect(activeRequestsAdd).not.toHaveBeenCalledWith(-1, { 'http.request.method': 'GET' });
      listeners['finish'].forEach((cb) => cb());
      expect(activeRequestsAdd).toHaveBeenCalledWith(-1, { 'http.request.method': 'GET' });

      // finish and close both fire on a normal response; the release must be idempotent.
      listeners['close'].forEach((cb) => cb());
      expect(activeRequestsAdd.mock.calls.filter(([delta]) => delta === -1)).toHaveLength(1);
      expect(errorCountAdd).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          'http.request.method': 'GET',
          'http.route': '/resource/:id',
          'http.response.status_code': 503,
        }),
      );
    });

    it('exports the slowest sampled request per HTTP series as an OTLP exemplar for one interval only', async () => {
      const samples = new HttpDurationExemplars();
      const reader = new PeriodicExportingMetricReader({
        exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      });
      const provider = new MeterProvider({ readers: [reader] });
      const collect = async () =>
        new TextDecoder().decode(samples.serializeRequest((await reader.collect()).resourceMetrics));
      httpDurationExemplars.set(provider, samples);
      const active = jest.spyOn(trace, 'getSpan');
      const spanId = '0123456789abcdef';
      const traceId = '0123456789abcdef0123456789abcdef';
      let duration = 0;
      responseTimeMock.mockImplementationOnce((fn) => (req, res) => fn(req, res, duration));

      try {
        const handler = await createMetricsHandler(
          serviceId,
          loggerMock,
          tokenProviderMock,
          directoryMock,
          undefined,
          provider,
        );
        function request(path: string, ms: number, id: string, traceFlags = TraceFlags.SAMPLED) {
          duration = ms;
          active.mockReturnValue(trace.wrapSpanContext({ traceId: id, spanId, traceFlags }));
          const req = { method: 'GET', originalUrl: path, route: { path } };
          const res: Partial<Response> = { statusCode: 200, on: jest.fn() };
          handler(req as Request, res as Response, jest.fn());
        }

        const other = 'f'.repeat(32);
        request('/items', 10, other);
        request('/items', 420, traceId);
        request('/items', 30, other);
        request('/items', 500, other, TraceFlags.NONE);
        request('/health/ready', 50, other);
        request('/health', 70, traceId);
        request('/health?check=true', 80, traceId);
        request('/?ready=true', 90, traceId);
        const payload = await collect();
        const metrics = JSON.parse(payload).resourceMetrics[0].scopeMetrics[0].metrics;
        const points = metrics.find((metric) => metric.name === 'http.server.request.duration').histogram.dataPoints;
        expect(points).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              count: 4,
              exemplars: [{ traceId, spanId, asDouble: 420, timeUnixNano: expect.stringMatching(/^\d{19}$/) }],
            }),
            expect.objectContaining({ exemplars: [expect.objectContaining({ traceId: other, asDouble: 50 })] }),
          ]),
        );
        expect(points.filter((point) => point.exemplars)).toHaveLength(2);
        expect(payload).not.toMatch(/"key":"(trace_id|span_id|traceId|spanId)"/);
        expect(await collect()).not.toContain('exemplars');
      } finally {
        active.mockRestore();
        await provider.shutdown();
      }
    });

    it('schedules throttled writes in root context', async () => {
      jest.useFakeTimers();

      try {
        axiosMock.post.mockResolvedValueOnce({ data: null });

        const testKey = createContextKey('metrics-handler-throttled-context');
        tokenProviderMock.getAccessToken.mockImplementationOnce(async () => {
          expect(otelContext.active().getValue(testKey)).toBeUndefined();
          return 'token';
        });

        const req = {
          method: 'GET',
          baseUrl: '/resource',
          path: '/123',
          originalUrl: '/resource/123',
          route: { path: '/:id' },
          ip: '127.0.0.1',
          user: { tenantId },
        };
        const res = { on: jest.fn(), writeHead: jest.fn(), statusCode: 200 };
        const next = jest.fn();

        responseTimeMock.mockImplementationOnce((fn) => (req, res, _next) => fn(req, res, 123));
        const handler = await createMetricsHandler(serviceId, loggerMock, tokenProviderMock, directoryMock);

        await otelContext.with(otelContext.active().setValue(testKey, 'request-span-context'), async () => {
          handler(req as unknown as Request, res as unknown as Response, next);
        });

        await jest.advanceTimersByTimeAsync(60000);

        expect(tokenProviderMock.getAccessToken).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('writeMetrics', () => {
    beforeEach(() => {
      axiosMock.post.mockReset();
    });

    it('can write metrics', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: null });

      const method = 'GET';
      const path = '/abc/123';
      const metrics = {
        'metric-a': 123,
      };
      const time = 300;
      await writeMetrics(serviceId, directoryMock, loggerMock, tokenProviderMock, {
        [`${tenantId}`]: [
          {
            timestamp: new Date(),
            correlationId: `${method}:${path}`,
            tenantId: tenantId.toString(),
            context: {
              method,
              path,
            },
            value: {
              ...metrics,
              responseTime: time,
            },
            metrics: {
              ...Object.entries(metrics).reduce(
                (values, [name, value]) => ({
                  ...values,
                  [`total:${name}`]: value,
                  [`${method}:${path}:${name}`]: value,
                }),
                {},
              ),
              [`total:count`]: 1,
              [`${method}:${path}:count`]: 1,
              [`total:response-time`]: time,
              [`${method}:${path}:response-time`]: time,
            },
          },
        ],
      });

      expect(axiosMock.post).toHaveBeenCalledWith(
        valueUrl.href,
        expect.arrayContaining([
          expect.objectContaining({
            context: expect.objectContaining({
              method: 'GET',
              path: '/abc/123',
            }),
            value: expect.objectContaining({ responseTime: 300, 'metric-a': 123 }),
            metrics: expect.objectContaining({
              'GET:/abc/123:count': 1,
              'GET:/abc/123:response-time': 300,
              'total:count': 1,
              'total:response-time': 300,
              'GET:/abc/123:metric-a': 123,
            }),
          }),
        ]),
        expect.objectContaining({
          params: expect.objectContaining({ tenantId: tenantId.toString() }),
        }),
      );
    });

    it('can write metrics for multiple tenants', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: null });
      const tenant2Id = adspId`urn:ads:platform:tenant-service:v2:/tenants/test2`;
      const tenant3Id = adspId`urn:ads:platform:tenant-service:v2:/tenants/test3`;

      const method = 'GET';
      const path = '/abc/123';
      await writeMetrics(serviceId, directoryMock, loggerMock, tokenProviderMock, {
        [`${tenantId}`]: [
          {
            timestamp: new Date(),
            correlationId: `${method}:${path}`,
            tenantId: tenantId.toString(),
            context: {
              method,
              path,
            },
            value: {
              responseTime: 123,
            },
          },
        ],
        [`${tenant2Id}`]: [
          {
            timestamp: new Date(),
            correlationId: `${method}:${path}`,
            tenantId: tenantId.toString(),
            context: {
              method,
              path,
            },
            value: {
              responseTime: 321,
            },
          },
        ],
        [`${tenant3Id}`]: null,
      });

      expect(axiosMock.post).toHaveBeenCalledWith(
        valueUrl.href,
        expect.arrayContaining([
          expect.objectContaining({
            value: expect.objectContaining({
              responseTime: 123,
            }),
          }),
        ]),
        expect.objectContaining({
          params: expect.objectContaining({ tenantId: tenantId.toString() }),
        }),
      );

      expect(axiosMock.post).toHaveBeenCalledWith(
        valueUrl.href,
        expect.arrayContaining([
          expect.objectContaining({
            value: expect.objectContaining({
              responseTime: 321,
            }),
          }),
        ]),
        expect.objectContaining({
          params: expect.objectContaining({ tenantId: tenant2Id.toString() }),
        }),
      );
    });

    it('can catch error', async () => {
      axiosMock.post.mockRejectedValueOnce(new Error('oh noes!'));

      const method = 'GET';
      const path = '/abc/123';
      const metrics = {
        'metric-a': 123,
      };
      const time = 300;
      await writeMetrics(serviceId, directoryMock, loggerMock, tokenProviderMock, {
        [`${tenantId}`]: [
          {
            timestamp: new Date(),
            correlationId: `${method}:${path}`,
            tenantId: tenantId.toString(),
            context: {
              method,
              path,
            },
            value: {
              ...metrics,
              responseTime: time,
            },
            metrics: {
              ...Object.entries(metrics).reduce(
                (values, [name, value]) => ({
                  ...values,
                  [`total:${name}`]: value,
                  [`${method}:${path}:${name}`]: value,
                }),
                {},
              ),
              [`total:count`]: 1,
              [`${method}:${path}:count`]: 1,
              [`total:response-time`]: time,
              [`${method}:${path}:response-time`]: time,
            },
          },
        ],
      });

      expect(axiosMock.post).toHaveBeenCalled();
    });

    it('retrieves token in root context', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: null });

      const testKey = createContextKey('metrics-handler-context');
      tokenProviderMock.getAccessToken.mockImplementationOnce(async () => {
        expect(otelContext.active().getValue(testKey)).toBeUndefined();
        return 'token';
      });

      await otelContext.with(otelContext.active().setValue(testKey, 'request-span-context'), async () => {
        await writeMetrics(serviceId, directoryMock, loggerMock, tokenProviderMock, {
          [`${tenantId}`]: [
            {
              timestamp: new Date(),
              correlationId: 'GET:/abc/123',
              tenantId: tenantId.toString(),
              context: {
                method: 'GET',
                path: '/abc/123',
              },
              value: {
                responseTime: 123,
              },
              metrics: {
                'total:count': 1,
                'GET:/abc/123:count': 1,
              },
            },
          ],
        });
      });

      expect(tokenProviderMock.getAccessToken).toHaveBeenCalled();
      expect(axiosMock.post).toHaveBeenCalledWith(
        valueUrl.href,
        expect.any(Array),
        expect.objectContaining({
          _otelSuppressTracing: true,
        }),
      );
    });
  });
});
