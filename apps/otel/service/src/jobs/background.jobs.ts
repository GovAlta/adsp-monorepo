/**
 * background.jobs.ts
 *
 * Demonstrates the ADSP SDK's instrumentJob() pattern for background work.
 * Each job creates a root span (no parent) so it appears as its own trace in Jaeger
 * and its duration + error rate are captured in Prometheus.
 */

import { trace, SpanStatusCode, metrics } from '@opentelemetry/api';
import type { AdspBusinessMetrics } from '../metrics/business.metrics';

const tracer = trace.getTracer('adsp-otel-demo');
const meter = metrics.getMeter('adsp-otel-demo');

const jobsRunningCounter = meter.createUpDownCounter('adsp.jobs.running', {
  description: 'Currently executing background jobs',
});
const jobDurationHistogram = meter.createHistogram('adsp.jobs.duration', {
  description: 'Background job execution duration',
  unit: 'ms',
});
const jobFailureCounter = meter.createCounter('adsp.jobs.failures', {
  description: 'Background job failures',
});

export interface JobResult {
  jobName: string;
  success: boolean;
  durationMs: number;
  itemsProcessed?: number;
  error?: string;
}

/** Wraps a job function with standard OTel instrumentation (mirrors ADSP SDK instrumentJob). */
async function runJob<T>(
  jobName: string,
  tenantId: string,
  fn: () => Promise<T>,
): Promise<{ result: T; meta: JobResult }> {
  const attrs = { 'adsp.job.name': jobName, 'adsp.tenant_id': tenantId };
  jobsRunningCounter.add(1, attrs);
  const start = Date.now();

  return tracer.startActiveSpan(`job:${jobName}`, { attributes: attrs }, async (span) => {
    try {
      const result = await fn();
      const durationMs = Date.now() - start;
      span.setAttribute('adsp.job.duration_ms', durationMs);
      span.setStatus({ code: SpanStatusCode.OK });
      jobDurationHistogram.record(durationMs, attrs);
      return { result, meta: { jobName, success: true, durationMs } };
    } catch (err) {
      const durationMs = Date.now() - start;
      const error = err instanceof Error ? err.message : String(err);
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error });
      jobFailureCounter.add(1, attrs);
      jobDurationHistogram.record(durationMs, attrs);
      return { result: null as unknown as T, meta: { jobName, success: false, durationMs, error } };
    } finally {
      span.end();
      jobsRunningCounter.add(-1, attrs);
    }
  });
}

/** Simulates ADSP's PDF generation job. */
export async function runPdfGenerationJob(tenantId: string, batchSize = 5): Promise<JobResult> {
  const { meta } = await runJob('pdf.generate-batch', tenantId, async () => {
    for (let i = 0; i < batchSize; i++) {
      await tracer.startActiveSpan(
        `pdf.render[${i}]`,
        { attributes: { 'adsp.pdf.page_index': i } },
        async (childSpan) => {
          await sleep(50 + Math.random() * 150);
          childSpan.setStatus({ code: SpanStatusCode.OK });
          childSpan.end();
        },
      );
    }
    return batchSize;
  });
  return { ...meta, itemsProcessed: batchSize };
}

/** Simulates ADSP's notification dispatch job. */
export async function runNotificationJob(tenantId: string, recipientCount = 10): Promise<JobResult> {
  const { meta } = await runJob('notification.dispatch', tenantId, async () => {
    let sent = 0;
    for (let i = 0; i < recipientCount; i++) {
      const channel = ['email', 'sms', 'push'][i % 3];
      await tracer.startActiveSpan(
        `notification.send[${channel}]`,
        { attributes: { 'adsp.notification.channel': channel, 'adsp.notification.index': i } },
        async (childSpan) => {
          await sleep(20 + Math.random() * 50);
          if (Math.random() < 0.08) {
            childSpan.addEvent('delivery_failed', { reason: 'invalid_address' });
          } else {
            sent++;
          }
          childSpan.setAttribute('adsp.notification.sent', sent);
          childSpan.setStatus({ code: SpanStatusCode.OK });
          childSpan.end();
        },
      );
    }
    return sent;
  });
  return { ...meta, itemsProcessed: recipientCount };
}

/** Simulates ADSP's script execution job. */
export async function runScriptJob(tenantId: string, scriptId: string): Promise<JobResult> {
  const shouldFail = Math.random() < 0.1;
  const { meta } = await runJob('script.execute', tenantId, async () => {
    await sleep(100 + Math.random() * 400);
    if (shouldFail) {
      throw new Error(`Script ${scriptId} exceeded execution timeout`);
    }
    return { scriptId, exitCode: 0 };
  });
  return meta;
}

/** Simulates ADSP's cache invalidation sweep. */
export async function runCacheInvalidationJob(tenantId: string): Promise<JobResult> {
  const { meta } = await runJob('cache.invalidate-tenant', tenantId, async () => {
    const keysInvalidated = Math.floor(Math.random() * 500) + 10;
    await sleep(30 + Math.random() * 70);
    return keysInvalidated;
  });
  return meta;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
