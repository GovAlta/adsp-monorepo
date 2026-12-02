/**
 * telemetry.ts
 *
 * MUST be the FIRST import in main.ts so providers are registered before any
 * HTTP/DB/queue library is loaded.  The ADSP SDK (`initializePlatform`) does
 * the same thing internally — this file mirrors that pattern for services that
 * don't use the SDK.
 *
 * Required packages (already in root package.json):
 *   @opentelemetry/api
 *   @opentelemetry/sdk-trace-node
 *   @opentelemetry/sdk-trace-base
 *   @opentelemetry/sdk-metrics
 *   @opentelemetry/exporter-trace-otlp-http
 *   @opentelemetry/exporter-metrics-otlp-http
 *   @opentelemetry/resources
 *   @opentelemetry/semantic-conventions
 *   @opentelemetry/instrumentation
 *   @opentelemetry/instrumentation-pg
 *   @opentelemetry/instrumentation-mongoose
 *
 * Additional packages to install for full HTTP auto-instrumentation:
 *   npm install @opentelemetry/instrumentation-http \
 *               @opentelemetry/instrumentation-express \
 *               @opentelemetry/instrumentation-amqplib \
 *               @opentelemetry/instrumentation-redis-4 \
 *               @opentelemetry/instrumentation-bunyan
 */

import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { BatchSpanProcessor, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { resourceFromAttributes, defaultResource } from '@opentelemetry/resources';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { MongooseInstrumentation } from '@opentelemetry/instrumentation-mongoose';
import { trace, metrics, context, propagation, DiagConsoleLogger, DiagLogLevel, diag } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

if (process.env['NODE_ENV'] !== 'production') {
  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.WARN);
}

export interface TelemetryConfig {
  serviceName: string;
  serviceVersion: string;
  otlpEndpoint: string;
  environment: string;
  exportIntervalMs?: number;
  sampleRate?: number;
}

export interface TelemetryHandles {
  tracer: ReturnType<typeof trace.getTracer>;
  meter: ReturnType<typeof metrics.getMeter>;
  shutdown: () => Promise<void>;
}

let _tracerProvider: NodeTracerProvider | null = null;
let _meterProvider: MeterProvider | null = null;

export function setupTelemetry(config: TelemetryConfig): TelemetryHandles {
  // ── Resource: identifies this service in every signal ─────────────────────
  // v2.x API: resourceFromAttributes() replaces new Resource({})
  const resource = defaultResource().merge(
    resourceFromAttributes({
      'service.name': config.serviceName,
      'service.version': config.serviceVersion,
      'deployment.environment': config.environment,
      'adsp.platform': 'adsp-monorepo',
    }),
  );

  // ── Trace Provider ─────────────────────────────────────────────────────────
  const traceExporter = new OTLPTraceExporter({
    url: `${config.otlpEndpoint}/v1/traces`,
    timeoutMillis: 5_000,
  });

  // v2.x: spanProcessors goes in constructor config (addSpanProcessor removed)
  _tracerProvider = new NodeTracerProvider({
    resource,
    sampler: new TraceIdRatioBasedSampler(config.sampleRate ?? 1.0),
    spanProcessors: [
      new BatchSpanProcessor(traceExporter, {
        maxQueueSize: 2048,
        maxExportBatchSize: 512,
        scheduledDelayMillis: 500,
        exportTimeoutMillis: 10_000,
      }),
    ],
  });

  // W3C TraceContext + Baggage propagation (required for cross-service correlation)
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  _tracerProvider.register();

  // ── Metric Provider ────────────────────────────────────────────────────────
  const metricExporter = new OTLPMetricExporter({
    url: `${config.otlpEndpoint}/v1/metrics`,
    timeoutMillis: 5_000,
  });

  _meterProvider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: metricExporter,
        exportIntervalMillis: config.exportIntervalMs ?? 10_000,
        exportTimeoutMillis: 5_000,
      }),
    ],
  });
  metrics.setGlobalMeterProvider(_meterProvider);

  // ── Auto-Instrumentations ──────────────────────────────────────────────────
  // These patch require() so the libraries emit spans automatically.
  registerInstrumentations({
    tracerProvider: _tracerProvider,
    instrumentations: [
      new PgInstrumentation({
        enhancedDatabaseReporting: true,
        addSqlCommenterCommentToQueries: true,
      }),
      new MongooseInstrumentation({
        dbStatementSerializer: (operation) => JSON.stringify({ op: operation }),
      }),
      // Uncomment after installing additional packages:
      // new HttpInstrumentation({ ignoreIncomingRequestHook: (req) => req.url === '/health' }),
      // new ExpressInstrumentation(),
      // new AmqplibInstrumentation(),
      // new RedisInstrumentation(),
    ],
  });

  const tracer = trace.getTracer(config.serviceName, config.serviceVersion);
  const meter = metrics.getMeter(config.serviceName, config.serviceVersion);

  async function shutdown(): Promise<void> {
    await Promise.allSettled([_tracerProvider?.shutdown(), _meterProvider?.shutdown()]);
  }

  process.once('SIGTERM', async () => {
    await shutdown();
  });
  process.once('SIGINT', async () => {
    await shutdown();
  });

  return { tracer, meter, shutdown };
}

// ── Manual HTTP span middleware (replaces auto-instrumentation-express) ───────
// This mirrors the ADSP SDK's createTraceHandler() pattern.
import type { Request, Response, NextFunction } from 'express';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';

export function createHttpSpanMiddleware(tracer: ReturnType<typeof trace.getTracer>) {
  return function httpSpanMiddleware(req: Request, res: Response, next: NextFunction): void {
    // Extract trace context from inbound headers (W3C traceparent)
    const parentContext = propagation.extract(context.active(), req.headers);

    const span = tracer.startSpan(
      `${req.method} ${req.route?.path ?? req.path}`,
      {
        kind: SpanKind.SERVER,
        attributes: {
          'http.method': req.method,
          'http.url': req.url,
          'http.target': req.path,
          'http.host': req.hostname,
          'http.scheme': req.protocol,
          'http.user_agent': req.headers['user-agent'] ?? '',
          'net.peer.ip': req.ip ?? '',
        },
      },
      parentContext,
    );

    // Inject trace ID into response so clients can correlate
    res.setHeader('x-trace-id', span.spanContext().traceId);

    res.on('finish', () => {
      span.setAttribute('http.status_code', res.statusCode);
      if (res.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${res.statusCode}` });
      }
      span.end();
    });

    // Run route handlers inside this span's context
    context.with(trace.setSpan(parentContext, span), next);
  };
}
