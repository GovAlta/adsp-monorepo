/**
 * business.metrics.ts
 *
 * Defines all ADSP platform business metrics using the OTel Metrics API.
 * Each metric maps to a real ADSP service operation, enabling cross-service
 * SLO dashboards from a single Grafana instance.
 *
 * Metric naming convention: adsp.<service>.<operation>.<unit>
 *   - Counters:     suffix omitted (count implied)
 *   - Histograms:   suffix = .duration (ms) or .bytes
 *   - UpDownCounters: suffix = .active or .count
 */

import type { Meter } from '@opentelemetry/api';

export interface AdspBusinessMetrics {
  // ── form-service ──────────────────────────────────────────────────────────
  formSubmissions: ReturnType<Meter['createCounter']>;
  formSubmissionDuration: ReturnType<Meter['createHistogram']>;
  formDrafts: ReturnType<Meter['createUpDownCounter']>;

  // ── pdf-service ───────────────────────────────────────────────────────────
  pdfGenerationsQueued: ReturnType<Meter['createCounter']>;
  pdfGenerationsCompleted: ReturnType<Meter['createCounter']>;
  pdfGenerationsFailed: ReturnType<Meter['createCounter']>;
  pdfGenerationDuration: ReturnType<Meter['createHistogram']>;

  // ── event-service ─────────────────────────────────────────────────────────
  eventsPublished: ReturnType<Meter['createCounter']>;
  eventsRouted: ReturnType<Meter['createCounter']>;
  eventQueueDepth: ReturnType<Meter['createUpDownCounter']>;

  // ── notification-service ──────────────────────────────────────────────────
  notificationsSent: ReturnType<Meter['createCounter']>;
  notificationsFailed: ReturnType<Meter['createCounter']>;
  notificationDeliveryDuration: ReturnType<Meter['createHistogram']>;

  // ── file-service ──────────────────────────────────────────────────────────
  fileUploads: ReturnType<Meter['createCounter']>;
  fileUploadBytes: ReturnType<Meter['createHistogram']>;
  fileDownloads: ReturnType<Meter['createCounter']>;

  // ── script-service ────────────────────────────────────────────────────────
  scriptExecutions: ReturnType<Meter['createCounter']>;
  scriptExecutionDuration: ReturnType<Meter['createHistogram']>;
  scriptFailures: ReturnType<Meter['createCounter']>;

  // ── push-service (WebSocket gateway) ─────────────────────────────────────
  wsConnections: ReturnType<Meter['createUpDownCounter']>;
  wsMessagesDelivered: ReturnType<Meter['createCounter']>;

  // ── tenant-service ────────────────────────────────────────────────────────
  activeTenants: ReturnType<Meter['createUpDownCounter']>;
  tenantRequests: ReturnType<Meter['createCounter']>;

  // ── Cross-cutting: HTTP RED metrics ───────────────────────────────────────
  httpRequestDuration: ReturnType<Meter['createHistogram']>;
  httpRequestErrors: ReturnType<Meter['createCounter']>;

  // ── Background jobs ───────────────────────────────────────────────────────
  jobDuration: ReturnType<Meter['createHistogram']>;
  jobFailures: ReturnType<Meter['createCounter']>;
  jobsRunning: ReturnType<Meter['createUpDownCounter']>;
}

const PDF_DURATION_BUCKETS = [100, 500, 1000, 2000, 5000, 10000, 30000, 60000];
const HTTP_DURATION_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const FILE_BYTES_BUCKETS = [1_024, 10_240, 102_400, 1_048_576, 10_485_760, 104_857_600];

export function createBusinessMetrics(meter: Meter): AdspBusinessMetrics {
  return {
    // ── form-service ────────────────────────────────────────────────────────
    formSubmissions: meter.createCounter('adsp.form.submissions', {
      description: 'Number of form submissions received',
      unit: '{submission}',
    }),
    formSubmissionDuration: meter.createHistogram('adsp.form.submission.duration', {
      description: 'Duration of form submission processing',
      unit: 'ms',
      advice: { explicitBucketBoundaries: HTTP_DURATION_BUCKETS },
    }),
    formDrafts: meter.createUpDownCounter('adsp.form.drafts.active', {
      description: 'Number of form drafts currently in progress',
      unit: '{draft}',
    }),

    // ── pdf-service ─────────────────────────────────────────────────────────
    pdfGenerationsQueued: meter.createCounter('adsp.pdf.generations.queued', {
      description: 'Number of PDF generation jobs queued',
      unit: '{job}',
    }),
    pdfGenerationsCompleted: meter.createCounter('adsp.pdf.generations.completed', {
      description: 'Number of PDF generation jobs completed successfully',
      unit: '{job}',
    }),
    pdfGenerationsFailed: meter.createCounter('adsp.pdf.generations.failed', {
      description: 'Number of PDF generation jobs that failed',
      unit: '{job}',
    }),
    pdfGenerationDuration: meter.createHistogram('adsp.pdf.generation.duration', {
      description: 'PDF generation time from queue to completion',
      unit: 'ms',
      advice: { explicitBucketBoundaries: PDF_DURATION_BUCKETS },
    }),

    // ── event-service ───────────────────────────────────────────────────────
    eventsPublished: meter.createCounter('adsp.events.published', {
      description: 'Number of domain events published',
      unit: '{event}',
    }),
    eventsRouted: meter.createCounter('adsp.events.routed', {
      description: 'Number of domain events successfully routed via RabbitMQ',
      unit: '{event}',
    }),
    eventQueueDepth: meter.createUpDownCounter('adsp.events.queue.depth', {
      description: 'Current RabbitMQ queue depth for domain events',
      unit: '{message}',
    }),

    // ── notification-service ────────────────────────────────────────────────
    notificationsSent: meter.createCounter('adsp.notifications.sent', {
      description: 'Number of notifications successfully sent',
      unit: '{notification}',
    }),
    notificationsFailed: meter.createCounter('adsp.notifications.failed', {
      description: 'Number of notifications that failed delivery',
      unit: '{notification}',
    }),
    notificationDeliveryDuration: meter.createHistogram('adsp.notifications.delivery.duration', {
      description: 'Time from notification creation to delivery',
      unit: 'ms',
      advice: { explicitBucketBoundaries: HTTP_DURATION_BUCKETS },
    }),

    // ── file-service ────────────────────────────────────────────────────────
    fileUploads: meter.createCounter('adsp.files.uploads', {
      description: 'Number of files uploaded',
      unit: '{file}',
    }),
    fileUploadBytes: meter.createHistogram('adsp.files.upload.bytes', {
      description: 'Size of uploaded files',
      unit: 'By',
      advice: { explicitBucketBoundaries: FILE_BYTES_BUCKETS },
    }),
    fileDownloads: meter.createCounter('adsp.files.downloads', {
      description: 'Number of file download requests',
      unit: '{request}',
    }),

    // ── script-service ──────────────────────────────────────────────────────
    scriptExecutions: meter.createCounter('adsp.scripts.executions', {
      description: 'Number of script executions',
      unit: '{execution}',
    }),
    scriptExecutionDuration: meter.createHistogram('adsp.scripts.execution.duration', {
      description: 'Script execution duration',
      unit: 'ms',
      advice: { explicitBucketBoundaries: PDF_DURATION_BUCKETS },
    }),
    scriptFailures: meter.createCounter('adsp.scripts.failures', {
      description: 'Number of script execution failures',
      unit: '{failure}',
    }),

    // ── push-service ────────────────────────────────────────────────────────
    wsConnections: meter.createUpDownCounter('adsp.push.ws.connections', {
      description: 'Currently active WebSocket connections',
      unit: '{connection}',
    }),
    wsMessagesDelivered: meter.createCounter('adsp.push.messages.delivered', {
      description: 'WebSocket messages delivered to clients',
      unit: '{message}',
    }),

    // ── tenant-service ──────────────────────────────────────────────────────
    activeTenants: meter.createUpDownCounter('adsp.tenants.active', {
      description: 'Number of active tenants in the platform',
      unit: '{tenant}',
    }),
    tenantRequests: meter.createCounter('adsp.tenants.requests', {
      description: 'API requests by tenant',
      unit: '{request}',
    }),

    // ── HTTP RED metrics ────────────────────────────────────────────────────
    httpRequestDuration: meter.createHistogram('adsp.http.request.duration', {
      description: 'HTTP request duration across all ADSP services',
      unit: 'ms',
      advice: { explicitBucketBoundaries: HTTP_DURATION_BUCKETS },
    }),
    httpRequestErrors: meter.createCounter('adsp.http.request.errors', {
      description: 'HTTP requests that resulted in an error (4xx/5xx)',
      unit: '{request}',
    }),

    // ── Background jobs ─────────────────────────────────────────────────────
    jobDuration: meter.createHistogram('adsp.jobs.duration', {
      description: 'Background job execution duration',
      unit: 'ms',
      advice: { explicitBucketBoundaries: PDF_DURATION_BUCKETS },
    }),
    jobFailures: meter.createCounter('adsp.jobs.failures', {
      description: 'Background job failures',
      unit: '{failure}',
    }),
    jobsRunning: meter.createUpDownCounter('adsp.jobs.running', {
      description: 'Currently executing background jobs',
      unit: '{job}',
    }),
  };
}
