import type { Span } from '@opentelemetry/api';
import type { HttpInstrumentationConfig } from '@opentelemetry/instrumentation-http';
import type { Request } from 'express';
import { ClientRequest, IncomingMessage, OutgoingHttpHeaders, RequestOptions, ServerResponse } from 'http';
import { getCapturedRouteTemplate, isRouteCaptured } from '../utils/route';
import { applyServerRouteAttributes } from './attributes';
import { TRACE_PARENT_HEADER } from './context';

function hasTraceParent(headers: OutgoingHttpHeaders | readonly string[] | undefined): boolean {
  return (
    !!headers && !Array.isArray(headers) && Object.keys(headers).some((key) => key.toLowerCase() === TRACE_PARENT_HEADER)
  );
}

/**
 * SDK middleware (the trace or metrics handler) marks the requests that reach Express. Requests
 * that never reach it, such as socket.io polling, keep the instrumentation's own method-only name.
 */
function reachedExpress(request: IncomingMessage): request is IncomingMessage & Request {
  return isRouteCaptured(request as Request);
}

function applyServerSpanAttributes(span: Span, request: IncomingMessage, response: ServerResponse) {
  // The collector's service graph and span metrics use these pre-stable attribute names as
  // dimensions, and the instrumentation only records the stable ones.
  span.setAttribute('http.status_code', response.statusCode);

  if (reachedExpress(request)) {
    applyServerRouteAttributes(span, request, getCapturedRouteTemplate(request));
  }
}

function applyClientSpanAttributes(span: Span, request: ClientRequest, response: IncomingMessage) {
  // Same naming as the SDK's axios client spans: method and host, never the path, which carries
  // resource IDs into the span name and from there into span metrics labels.
  const host = request.getHeader('host') ?? request.host;
  span.updateName(host ? `${request.method} ${host}` : request.method);
  span.setAttribute('http.status_code', response.statusCode);
}

/**
 * Configuration for the HTTP auto-instrumentation.
 *
 * The instrumentation owns server spans and client spans for HTTP clients other than the SDK's
 * axios interceptor. These hooks keep the span names and attributes the SDK's own spans used, so
 * dashboards, the collector filter and span metrics keep working.
 */
export function createHttpInstrumentationConfig(): HttpInstrumentationConfig {
  return {
    enabled: false,
    // Requests from the SDK's axios interceptor already carry a traceparent from their own client
    // span; tracing them again would put two client spans on every call.
    ignoreOutgoingRequestHook: (options: RequestOptions) => hasTraceParent(options.headers),
    // Background traffic such as socket.io polling or JWKS refreshes would otherwise start a new
    // root trace on every request.
    requireParentforOutgoingSpans: true,
    startIncomingSpanHook: (request: IncomingMessage) => ({
      'http.method': request.method,
      'http.target': request.url?.split('?')[0],
    }),
    startOutgoingSpanHook: (options: RequestOptions) => ({
      'http.method': options.method || 'GET',
    }),
    applyCustomAttributesOnSpan: (span, request, response) => {
      if (request instanceof IncomingMessage) {
        applyServerSpanAttributes(span, request, response as ServerResponse);
      } else {
        applyClientSpanAttributes(span, request, response as IncomingMessage);
      }
    },
  };
}
