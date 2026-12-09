import axios from 'axios';
import {
  context as otelContext,
  propagation,
  ROOT_CONTEXT,
  trace as otelTrace,
  SpanStatusCode,
} from '@opentelemetry/api';
import { RPCType, setRPCMetadata } from '@opentelemetry/core';
import { Logger } from 'winston';
import { getCapturedRouteTemplate } from '../utils/route';
import { createHttpServerTraceHandler, instrumentAxios } from './instrument';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('instrument', () => {
  const logger = {
    debug: jest.fn(),
  } as unknown as Logger;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('instrumentAxios', () => {
    it('can record request timing with trace header', () => {
      instrumentAxios(logger);

      const requestUse = axiosMock.interceptors.request.use as unknown as jest.Mock;
      const responseUse = axiosMock.interceptors.response.use as unknown as jest.Mock;
      const onRequest = requestUse.mock.calls[0][0] as (config: unknown) => unknown;
      const onResponse = responseUse.mock.calls[0][0] as (response: unknown) => unknown;

      const config = {
        url: 'https://example.com/test',
        headers: {
          get: jest.fn().mockReturnValue('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'),
        },
      };

      const trackedConfig = onRequest(config);
      const response = { config: trackedConfig };
      const result = onResponse(response);

      expect(result).toBe(response);
    });
  });

  describe('createHttpServerTraceHandler', () => {
    it('can create span and complete it on json response', () => {
      const span = {
        setAttributes: jest.fn(),
        updateName: jest.fn(),
        setStatus: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(false),
        recordException: jest.fn(),
      };
      const startSpan = jest.fn().mockReturnValue(span);
      const tracerProvider = {
        getTracer: jest.fn().mockReturnValue({ startSpan }),
      };

      const extractSpy = jest.spyOn(propagation, 'extract').mockReturnValue({} as never);
      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);

      const handler = createHttpServerTraceHandler(tracerProvider as never);
      const listeners: Record<string, (arg?: unknown) => void> = {};
      const req = {
        method: 'GET',
        route: { path: '/resource' },
        path: '/resource',
        originalUrl: '/resource?a=1',
        hostname: 'localhost',
        protocol: 'http',
        httpVersion: '1.1',
        ip: '127.0.0.1',
        headers: {},
        get: jest.fn().mockReturnValue('jest-agent'),
      };
      const res = {
        statusCode: 200,
        json: jest.fn(function (body) {
          return body;
        }),
        send: jest.fn(function (body) {
          return body;
        }),
        on: jest.fn((event: string, cb: (arg?: unknown) => void) => {
          listeners[event] = cb;
          return res;
        }),
      };
      const next = jest.fn();

      handler(req as never, res as never, next);
      expect(extractSpy).toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();

      (res.json as (body: unknown) => unknown)({ ok: true });

      expect(span.updateName).toHaveBeenCalledWith('GET /resource');
      expect(span.setAttributes).toHaveBeenCalledWith({ 'http.status_code': 200, 'http.route': '/resource' });
      expect(span.setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.OK });
      expect(span.end).toHaveBeenCalled();

      extractSpy.mockRestore();
      withSpy.mockRestore();
      setSpanSpy.mockRestore();
    });

    it('can record errors and finish completion', () => {
      const span = {
        setAttributes: jest.fn(),
        updateName: jest.fn(),
        setStatus: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(true),
        recordException: jest.fn(),
      };

      const tracerProvider = {
        getTracer: jest.fn().mockReturnValue({ startSpan: jest.fn().mockReturnValue(span) }),
      };
      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);
      jest.spyOn(propagation, 'extract').mockReturnValue({} as never);

      const handler = createHttpServerTraceHandler(tracerProvider as never);
      const listeners: Record<string, (arg?: unknown) => void> = {};
      const req = {
        method: 'POST',
        path: '/resource',
        originalUrl: '/resource',
        hostname: 'localhost',
        protocol: 'http',
        httpVersion: '1.1',
        ip: '127.0.0.1',
        headers: {},
        get: jest.fn().mockReturnValue('jest-agent'),
      };
      const res = {
        statusCode: 500,
        json: jest.fn(function (body) {
          return body;
        }),
        send: jest.fn(function (body) {
          return body;
        }),
        on: jest.fn((event: string, cb: (arg?: unknown) => void) => {
          listeners[event] = cb;
          return res;
        }),
      };
      const next = jest.fn();

      handler(req as never, res as never, next);
      listeners.error(new Error('response error'));
      listeners.finish();

      expect(span.recordException).toHaveBeenCalled();
      expect(span.setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR });
      expect(span.end).toHaveBeenCalled();

      withSpy.mockRestore();
      setSpanSpy.mockRestore();
    });

    it('can set tenant attribute from resolved tenant context', () => {
      const span = {
        setAttributes: jest.fn(),
        updateName: jest.fn(),
        setStatus: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(false),
        recordException: jest.fn(),
      };
      const startSpan = jest.fn().mockReturnValue(span);
      const tracerProvider = {
        getTracer: jest.fn().mockReturnValue({ startSpan }),
      };

      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);
      jest.spyOn(propagation, 'extract').mockReturnValue({} as never);

      const handler = createHttpServerTraceHandler(tracerProvider as never);
      const req = {
        method: 'GET',
        path: '/resource',
        originalUrl: '/resource',
        hostname: 'localhost',
        protocol: 'http',
        httpVersion: '1.1',
        ip: '127.0.0.1',
        headers: {},
        tenant: {
          id: { toString: () => 'urn:ads:platform:tenant-service:v2:/tenants/test' },
          name: 'test-tenant',
        },
        get: jest.fn().mockReturnValue('jest-agent'),
      };
      const res = {
        statusCode: 200,
        json: jest.fn(function (body) {
          return body;
        }),
        send: jest.fn(function (body) {
          return body;
        }),
        on: jest.fn(() => res),
      };

      handler(req as never, res as never, jest.fn());
      (res.json as (body: unknown) => unknown)({ ok: true });

      expect(startSpan).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          attributes: expect.objectContaining({
            'adsp.tenant.id': 'urn:ads:platform:tenant-service:v2:/tenants/test',
            'adsp.tenant.name': 'test-tenant',
          }),
        }),
        expect.anything(),
      );
      expect(span.setAttributes).toHaveBeenCalledWith(
        expect.objectContaining({
          'adsp.tenant.id': 'urn:ads:platform:tenant-service:v2:/tenants/test',
          'adsp.tenant.name': 'test-tenant',
          'http.status_code': 200,
        }),
      );

      withSpy.mockRestore();
      setSpanSpy.mockRestore();
    });

    it('can set tenant attribute from user context fallback', () => {
      const span = {
        setAttributes: jest.fn(),
        updateName: jest.fn(),
        setStatus: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(false),
        recordException: jest.fn(),
      };
      const tracerProvider = {
        getTracer: jest.fn().mockReturnValue({ startSpan: jest.fn().mockReturnValue(span) }),
      };

      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);
      jest.spyOn(propagation, 'extract').mockReturnValue({} as never);

      const handler = createHttpServerTraceHandler(tracerProvider as never);
      const req = {
        method: 'POST',
        path: '/resource',
        originalUrl: '/resource',
        hostname: 'localhost',
        protocol: 'http',
        httpVersion: '1.1',
        ip: '127.0.0.1',
        headers: {},
        user: { tenantId: { toString: () => 'urn:ads:platform:tenant-service:v2:/tenants/from-user' } },
        get: jest.fn().mockReturnValue('jest-agent'),
      };
      const res = {
        statusCode: 201,
        json: jest.fn(function (body) {
          return body;
        }),
        send: jest.fn(function (body) {
          return body;
        }),
        on: jest.fn(() => res),
      };

      handler(req as never, res as never, jest.fn());
      (res.send as (body: unknown) => unknown)({ ok: true });

      expect(span.setAttributes).toHaveBeenCalledWith(
        expect.objectContaining({
          'adsp.tenant.id': 'urn:ads:platform:tenant-service:v2:/tenants/from-user',
          'http.status_code': 201,
        }),
      );

      withSpy.mockRestore();
      setSpanSpy.mockRestore();
    });

    it('leaves the server span to the HTTP auto-instrumentation and captures the route for it', () => {
      const startSpan = jest.fn();
      const tracerProvider = { getTracer: () => ({ startSpan }) };
      const instrumentedContext = setRPCMetadata(ROOT_CONTEXT, { type: RPCType.HTTP, span: {} as never });
      const activeSpy = jest.spyOn(otelContext, 'active').mockReturnValue(instrumentedContext);
      const req: Record<string, unknown> = { method: 'GET', baseUrl: '/form/v1', headers: {} };
      const next = jest.fn();

      createHttpServerTraceHandler(tracerProvider as never)(req as never, {} as never, next);
      // Express assigns the route while the router is on the stack, then restores baseUrl.
      req.route = { path: '/forms/:id' };
      req.baseUrl = '';

      expect(startSpan).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();
      expect(getCapturedRouteTemplate(req as never)).toBe('/form/v1/forms/:id');

      activeSpy.mockRestore();
    });
  });

  describe('server span status', () => {
    const runWith = (statusCode: number) => {
      const span = {
        setAttributes: jest.fn(),
        setStatus: jest.fn(),
        updateName: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(true),
        recordException: jest.fn(),
      };
      const tracerProvider = { getTracer: () => ({ startSpan: () => span }) };
      const listeners: Record<string, (arg?: unknown) => void> = {};
      const req = { method: 'GET', path: '/x', route: { path: '/x' }, headers: {}, get: jest.fn() };
      const res = {
        statusCode,
        json: jest.fn((b) => b),
        send: jest.fn((b) => b),
        on: jest.fn((e: string, cb: (arg?: unknown) => void) => {
          listeners[e] = cb;
          return res;
        }),
      };

      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);
      createHttpServerTraceHandler(tracerProvider as never)(req as never, res as never, jest.fn());
      (res.json as (b: unknown) => unknown)({});
      withSpy.mockRestore();
      setSpanSpy.mockRestore();
      return { span, listeners };
    };

    it('can leave a 4xx server span status unset, per semconv', () => {
      // A 4xx is the caller's failure, not the server's. Marking it ERROR made every expected
      // rejection show up as a failed edge in the service graph.
      const { span } = runWith(424);

      expect(span.setStatus).not.toHaveBeenCalled();
    });

    it('can mark a 5xx server span as an error', () => {
      const { span } = runWith(503);

      expect(span.setStatus).toHaveBeenCalledWith(expect.objectContaining({ code: SpanStatusCode.ERROR }));
    });

    it('can mark a 2xx server span as ok', () => {
      const { span } = runWith(200);

      expect(span.setStatus).toHaveBeenCalledWith({ code: SpanStatusCode.OK });
    });
  });

  describe('aborted requests', () => {
    it('can end the span when the client aborts without finishing', () => {
      const span = {
        setAttributes: jest.fn(),
        setStatus: jest.fn(),
        updateName: jest.fn(),
        end: jest.fn(),
        isRecording: jest.fn().mockReturnValue(true),
        recordException: jest.fn(),
      };
      const tracerProvider = { getTracer: () => ({ startSpan: () => span }) };
      const listeners: Record<string, (arg?: unknown) => void> = {};
      const req = { method: 'GET', path: '/x', headers: {}, get: jest.fn() };
      const res = {
        statusCode: 200,
        json: jest.fn(),
        send: jest.fn(),
        on: jest.fn((e: string, cb: (arg?: unknown) => void) => {
          listeners[e] = cb;
          return res;
        }),
      };

      const withSpy = jest.spyOn(otelContext, 'with').mockImplementation((_ctx, fn) => fn());
      const setSpanSpy = jest.spyOn(otelTrace, 'setSpan').mockReturnValue({} as never);
      createHttpServerTraceHandler(tracerProvider as never)(req as never, res as never, jest.fn());

      // No finish: an aborted connection emits only close, and previously produced no span at all.
      listeners['close']();

      expect(span.end).toHaveBeenCalled();
      withSpy.mockRestore();
      setSpanSpy.mockRestore();
    });
  });
});
