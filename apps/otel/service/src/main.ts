// IMPORTANT: telemetry MUST be the first import — it patches require() for auto-instrumentation
import { setupTelemetry, createHttpSpanMiddleware } from './telemetry';

const { tracer, meter, shutdown } = setupTelemetry({
  serviceName: process.env['OTEL_SERVICE_NAME'] || 'adsp-otel-demo',
  serviceVersion: process.env['OTEL_SERVICE_VERSION'] || '1.0.0',
  otlpEndpoint: process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] || 'http://localhost:4318',
  environment: process.env['NODE_ENV'] || 'development',
  exportIntervalMs: parseInt(process.env['OTEL_EXPORT_INTERVAL_MS'] || '10000', 10),
  sampleRate: parseFloat(process.env['OTEL_SAMPLE_RATE'] || '1.0'),
});

// All other imports come AFTER telemetry setup
import express from 'express';
import cors from 'cors';
import { healthRouter } from './routes/health.router';
import { tracesRouter } from './routes/traces.router';
import { createMetricsRouter } from './routes/metrics.router';
import { createBusinessRouter } from './routes/business.router';
import { createBusinessMetrics } from './metrics/business.metrics';

const app = express();
const PORT = parseInt(process.env['PORT'] || '3100', 10);

app.use(cors());
app.use(express.json());

// HTTP span middleware — creates a SERVER span for every request except /health
app.use((req, res, next) => {
  if (req.path === '/health' || req.path === '/ready') return next();
  return createHttpSpanMiddleware(tracer)(req, res, next);
});

// Routes
const businessMetrics = createBusinessMetrics(meter);

app.use('/', healthRouter);
app.use('/traces', tracesRouter);
app.use('/metrics', createMetricsRouter(businessMetrics));
app.use('/business', createBusinessRouter(businessMetrics));

// API index
app.get('/', (_req, res) => {
  res.json({
    service: 'adsp-otel-demo',
    description: 'OpenTelemetry demo for ADSP monorepo',
    version: process.env['OTEL_SERVICE_VERSION'] || '1.0.0',
    endpoints: {
      health: 'GET /health',
      traces: {
        simple: 'GET /traces/simple',
        nested: 'GET /traces/nested',
        db: 'GET /traces/db?tenant=<id>',
        slowQuery: 'GET /traces/slow-query',
        distributed: 'GET /traces/distributed',
        error: 'GET /traces/error?fail=true',
        tenant: 'GET /traces/tenant/:tenantId',
        external: 'GET /traces/external',
      },
      metrics: {
        formSubmit: 'POST /metrics/form-submit',
        pdfGenerate: 'POST /metrics/pdf-generate',
        eventPublish: 'POST /metrics/event-publish',
        notificationSend: 'POST /metrics/notification-send',
        fileUpload: 'POST /metrics/file-upload',
        scriptRun: 'POST /metrics/script-run',
      },
      business: {
        formSubmit: 'POST /business/form-submit',
        notify: 'POST /business/notify',
        script: 'POST /business/script',
        tenantSummary: 'GET /business/tenant-summary/:tenantId',
        loadTest: 'POST /business/load?rps=5&duration=3',
      },
    },
  });
});

const server = app.listen(PORT, () => {
  console.log(`adsp-otel-demo listening on :${PORT}`);
  console.log(`OTLP endpoint: ${process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] || 'http://localhost:4318'}`);
});

process.once('SIGTERM', async () => {
  server.close();
  await shutdown();
  process.exit(0);
});

process.once('SIGINT', async () => {
  server.close();
  await shutdown();
  process.exit(0);
});

export default app;
