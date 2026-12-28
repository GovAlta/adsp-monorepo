import axios, { InternalAxiosRequestConfig } from 'axios';
import type { Request, RequestHandler, Response } from 'express';
import type { Logger } from 'winston';
import {
  context as otelContext,
  isSpanContextValid,
  trace as otelTrace,
  propagation,
  SpanKind,
  SpanStatusCode,
} from '@opentelemetry/api';
import type { Span, Tracer } from '@opentelemetry/api';
import type { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { getRPCMetadata, parseTraceParent, RPCType } from '@opentelemetry/core';
import { toTenantMetricLabel } from '../metrics/attributes';
import { isLocalLogging } from '../utils/logger';
import { getCapturedRouteLabel } from '../utils/route';
import {
  formatTraceParent,
  getActiveSpanContext,
  requestLogContext,
  TRACE_PARENT_HEADER,
  TRACE_RESPONSE_HEADER,
} from './context';
import { createHttpServerTraceHandler } from './instrument';

interface TraceHandlerOptions {
  logger: Logger;
  tracerProvider?: NodeTracerProvider;
}

const HEALTH_PROBE_PATHS = new Set(['/health', '/health/live', '/health/ready']);
const CORRELATION_ID_HEADER = 'x-correlation-id';
const CORRELATION_ID_ATTRIBUTE = 'adsp.correlation.id';
// The caller chooses the correlation ID, so a long one is cut rather than copied onto the span whole.
const MAX_CORRELATION_ID_LENGTH = 128;

interface AxiosConfigWithSpan extends InternalAxiosRequestConfig {
  _otelClientSpan?: Span;
  _otelSuppressTracing?: boolean;
}

function describeClientTarget(url: string | undefined): { host?: string; target?: string } {
  if (!url) {
    return {};
  }

  try {
    const parsed = new URL(url);
    return { host: parsed.host, target: `${parsed.pathname}${parsed.search}` };
  } catch {
    // Relative URL resolved against an axios baseURL: there is no host to report and the path
    // is all we have.
    return { target: url };
  }
}

function endClientSpan(span: Span | undefined, status: number, error?: unknown) {
  if (!span) {
    return;
  }

  span.setAttributes({
    'http.status_code': status,
  });

  if (error || status >= 400) {
    if (error) {
      span.recordException(error instanceof Error ? error : String(error));
    }
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : `HTTP ${status}`,
    });
  } else {
    span.setStatus({ code: SpanStatusCode.OK });
  }

  span.end();
}

export function traceRequestInterceptor(config: InternalAxiosRequestConfig, tracer?: Tracer) {
  const configWithSpan = config as AxiosConfigWithSpan;
  const suppressTracing = !!configWithSpan._otelSuppressTracing;

  // Allow callers to opt out of tracing for deferred/background requests that should not
  // inherit active request spans (e.g., throttled service-metrics writes). This is an
  // in-process signal only and never sent on the wire.
  if (suppressTracing) {
    delete configWithSpan._otelSuppressTracing;
    return config;
  }

  const method = (config.method || 'GET').toUpperCase();

  const hasTraceparent =
    typeof config.headers?.has === 'function'
      ? config.headers.has(TRACE_PARENT_HEADER)
      : !!(config.headers as Record<string, unknown>)?.[TRACE_PARENT_HEADER];

  const parentSpan = otelTrace.getActiveSpan();
  const parentContext = parentSpan ? otelTrace.setSpan(otelContext.active(), parentSpan) : otelContext.active();

  if (tracer && !configWithSpan._otelClientSpan) {
    const { host, target } = describeClientTarget(config.url);

    // Name by method and host only. There is no route template available on the client side, so
    // the full URL would put resource IDs into the span name and, downstream, into the
    // spanmetrics label set. The URL and path stay on attributes, which are not aggregated.
    const clientSpan = tracer.startSpan(
      host ? `${method} ${host}` : method,
      {
        kind: SpanKind.CLIENT,
        attributes: {
          'http.method': method,
          'http.url': config.url,
          ...(host ? { 'http.host': host } : {}),
          ...(target ? { 'http.target': target } : {}),
        },
      },
      parentContext,
    );

    configWithSpan._otelClientSpan = clientSpan;
  }

  const contextWithSpan = configWithSpan._otelClientSpan
    ? otelTrace.setSpan(parentContext, configWithSpan._otelClientSpan)
    : parentContext;

  if (!hasTraceparent) {
    const carrier = config.headers || {};

    propagation.inject(contextWithSpan, carrier, {
      set: (headerCarrier, key, value) => {
        if (typeof (headerCarrier as InternalAxiosRequestConfig['headers'])?.set === 'function') {
          (headerCarrier as InternalAxiosRequestConfig['headers']).set(key, value);
        } else {
          (headerCarrier as Record<string, unknown>)[key] = value;
        }
      },
    });
    config.headers = carrier as InternalAxiosRequestConfig['headers'];
  }

  if (configWithSpan._otelClientSpan) {
    configWithSpan._otelClientSpan.addEvent('http.client.request', {
      'http.method': method,
      'http.url': config.url,
    });
  } else if (parentSpan) {
    parentSpan.addEvent('http.client.request', {
      'http.method': method,
      'http.url': config.url,
    });
  }

  return config;
}

function withRequestLogging(req: Request, res: Response, logger: Logger, next: () => void) {
  const span = getActiveSpanContext();
  const parent = req.headers[TRACE_PARENT_HEADER];
  const traceId = span?.traceId ?? (typeof parent === 'string' ? parseTraceParent(parent)?.traceId : undefined);
  const context = { request: req, traceId };
  const isHealthProbe = req.method === 'GET' && HEALTH_PROBE_PATHS.has(req.path);

  const complete = () => {
    res.removeListener('finish', complete);
    res.removeListener('close', complete);
    context.request = undefined;
    context.traceId = undefined;
    const message = res.writableFinished ? 'HTTP request completed' : 'HTTP request aborted';
    const metadata = {
      method: req.method,
      route: getCapturedRouteLabel(req),
      statusCode: res.statusCode,
      trace_id: traceId,
      span_id: span?.spanId,
      adsp_tenant_id: toTenantMetricLabel(req.tenant?.id ?? req.user?.tenantId),
    };
    const successfulProbe = isHealthProbe && res.writableFinished && res.statusCode >= 200 && res.statusCode < 300;
    if (traceId && !successfulProbe) logger.info(message, metadata);
    else logger.debug(message, metadata);
  };
  res.once('finish', complete);
  res.once('close', complete);
  requestLogContext.run(context, next);
}

// The request's server span: the HTTP auto-instrumentation's, or the SDK's own when that is off. With the Express
// instrumentation, the active span here is the middleware's, not the server's.
function getServerSpan(): Span | undefined {
  const rpcMetadata = getRPCMetadata(otelContext.active());
  return rpcMetadata?.type === RPCType.HTTP && rpcMetadata.span ? rpcMetadata.span : otelTrace.getActiveSpan();
}

/**
 * Tells the caller the request's trace in a traceresponse header, and records the caller's x-correlation-id on the
 * server span, so either one finds the other.
 */
function annotateServerSpan(req: Request, res: Response) {
  const span = getServerSpan();
  const spanContext = span?.spanContext();
  if (!span || !spanContext || !isSpanContextValid(spanContext)) {
    return;
  }

  const header = req.headers?.[CORRELATION_ID_HEADER];
  const correlationId = Array.isArray(header) ? header[0] : header;
  if (correlationId) {
    span.setAttribute(CORRELATION_ID_ATTRIBUTE, correlationId.slice(0, MAX_CORRELATION_ID_LENGTH));
  }
  if (!res.headersSent) {
    res.setHeader(TRACE_RESPONSE_HEADER, formatTraceParent(spanContext));
  }
}

export function createTraceHandler({ logger, tracerProvider }: TraceHandlerOptions): RequestHandler {
  const tracer = tracerProvider?.getTracer('adsp-service-sdk');

  // Use an axios interceptor to inject trace context into outbound request headers.
  axios.interceptors.request.use((config) => traceRequestInterceptor(config, tracer));
  axios.interceptors.response.use(
    (response) => {
      const config = response.config as AxiosConfigWithSpan;
      const clientSpan = config?._otelClientSpan;
      if (clientSpan) {
        clientSpan.setAttributes({
          'http.client.status': response.status,
        });
      }
      endClientSpan(clientSpan, response.status);
      return response;
    },
    (error) => {
      const config = error?.config as AxiosConfigWithSpan | undefined;
      const clientSpan = config?._otelClientSpan;
      endClientSpan(clientSpan, error?.response?.status || 0, error);
      return Promise.reject(error);
    },
  );

  const requestMiddleware = tracerProvider
    ? createHttpServerTraceHandler(tracerProvider)
    : (_req, _res, next) => next();
  const local = isLocalLogging();

  return function (req, res, next) {
    requestMiddleware(req, res, (err: unknown) => {
      if (!err) {
        annotateServerSpan(req, res);
      }
      if (!err && !local) {
        return withRequestLogging(req, res, logger, () => next(err));
      }
      if (!err && req.originalUrl?.length > 1) {
        logger.debug(`${req.method}: ${req.originalUrl} from ${req.ip}`);
      }

      next(err);
    });
  };
}
