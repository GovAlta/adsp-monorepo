import type { Span } from '@opentelemetry/api';
import type { Request } from 'express';
import { ClientRequest, IncomingMessage, RequestOptions, ServerResponse } from 'http';
import { Socket } from 'net';
import { adspId } from '../utils';
import { captureRouteLabel } from '../utils/route';
import { createHttpInstrumentationConfig } from './httpInstrumentation';

describe('createHttpInstrumentationConfig', () => {
  const config = createHttpInstrumentationConfig();

  function createSpan() {
    return {
      setAttribute: jest.fn(),
      setAttributes: jest.fn(),
      updateName: jest.fn(),
    };
  }

  function createIncomingRequest(properties: Record<string, unknown>) {
    return Object.assign(new IncomingMessage(new Socket()), { method: 'GET' }, properties);
  }

  // As the SDK trace handler does on the way in; Express then sets the route and restores baseUrl.
  function routeThroughHandler(request: IncomingMessage, baseUrl?: string, path?: string) {
    const req = request as unknown as Request;
    captureRouteLabel(req);
    if (path) {
      req.baseUrl = baseUrl;
      req.route = { path };
    }
    req.baseUrl = undefined;
    return request;
  }

  const response = { statusCode: 200 } as ServerResponse;

  describe('server spans', () => {
    it('names the span from the route template and adds tenant attributes', () => {
      const span = createSpan();
      const request = routeThroughHandler(
        createIncomingRequest({
          tenant: { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`, name: 'Test' },
        }),
        '/form/v1',
        '/forms/:id',
      );

      config.applyCustomAttributesOnSpan(span as unknown as Span, request, response);

      expect(span.updateName).toHaveBeenCalledWith('GET /form/v1/forms/:id');
      expect(span.setAttribute).toHaveBeenCalledWith('http.status_code', 200);
      expect(span.setAttributes).toHaveBeenCalledWith({
        'http.route': '/form/v1/forms/:id',
        'adsp.tenant.id': 'urn:ads:platform:tenant-service:v2:/tenants/test',
        'adsp.tenant.name': 'Test',
      });
    });

    it('names a request no route matched as unmatched instead of by its path', () => {
      const span = createSpan();
      const request = routeThroughHandler(createIncomingRequest({ url: '/.env' }));

      config.applyCustomAttributesOnSpan(span as unknown as Span, request, response);

      expect(span.updateName).toHaveBeenCalledWith('GET <unmatched>');
      expect(span.setAttributes).toHaveBeenCalledWith({});
    });

    it('keeps the instrumentation name for requests that never reached the trace handler', () => {
      const span = createSpan();
      const request = createIncomingRequest({ url: '/socket.io/?EIO=4&transport=polling' });

      config.applyCustomAttributesOnSpan(span as unknown as Span, request, response);

      expect(span.updateName).not.toHaveBeenCalled();
      expect(span.setAttribute).toHaveBeenCalledWith('http.status_code', 200);
    });

    it('records the attributes the collector filters health checks on', () => {
      const request = createIncomingRequest({ url: '/health?verbose=true' });

      expect(config.startIncomingSpanHook(request)).toEqual({ 'http.method': 'GET', 'http.target': '/health' });
    });
  });

  describe('client spans', () => {
    it('names the span by method and host, not path', () => {
      const span = createSpan();
      const request = Object.assign(Object.create(ClientRequest.prototype), {
        method: 'GET',
        host: 'keycloak',
        getHeader: () => 'keycloak:8080',
      });

      config.applyCustomAttributesOnSpan(span as unknown as Span, request, { statusCode: 503 } as IncomingMessage);

      expect(span.updateName).toHaveBeenCalledWith('GET keycloak:8080');
      expect(span.setAttribute).toHaveBeenCalledWith('http.status_code', 503);
    });

    it.each([
      ['traceparent', true],
      ['TraceParent', true],
      ['authorization', false],
    ])('ignores requests already traced by the SDK axios interceptor (header %s)', (header, ignored) => {
      const options: RequestOptions = { headers: { [header]: 'value' } };

      expect(config.ignoreOutgoingRequestHook(options)).toBe(ignored);
    });
  });
});
