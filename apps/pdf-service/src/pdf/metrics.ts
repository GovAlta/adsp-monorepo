import type { Attributes, Meter, ObservableGauge } from '@opentelemetry/api';

export type PdfGenerationOutcome = 'success' | 'failure';

export interface PdfMetrics {
  recordRequested(tenantId: string, templateId: string): void;
  /** queuedAt is the work item timestamp; it arrives as an ISO string after the work queue round trip. */
  recordCompleted(tenantId: string, templateId: string, outcome: PdfGenerationOutcome, queuedAt: Date | string): void;
}

export const PDF_GENERATION_DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600];

// Trailing id segment of the tenant URN: stable per tenant and free of the slashes that break Grafana regex filters.
function toTenantLabel(tenantId: string): string {
  return tenantId.split('/').pop() || tenantId;
}

function toDurationSeconds(queuedAt: Date | string, now: number): number | undefined {
  const queuedTime = new Date(queuedAt).getTime();
  if (Number.isNaN(queuedTime)) {
    return undefined;
  }
  // Clock skew between the API and job pods must not produce a negative duration.
  return Math.max(now - queuedTime, 0) / 1000;
}

/**
 * Creates the PDF generation business metrics. Every series carries adsp_tenant_id.
 * Without a meter (telemetry disabled) recording is a no-op.
 */
export function createPdfMetrics(meter: Meter | undefined, now: () => number = Date.now): PdfMetrics {
  const requested = meter?.createCounter('adsp.pdf.generation.requested', {
    description: 'PDF generation jobs enqueued.',
    unit: '{job}',
  });
  const completed = meter?.createCounter('adsp.pdf.generation.completed', {
    description: 'PDF generation jobs completed with success or terminal failure; retried attempts are not counted.',
    unit: '{job}',
  });
  const duration = meter?.createHistogram('adsp.pdf.generation.duration', {
    description: 'Time from PDF generation job enqueue to completion.',
    unit: 's',
    advice: { explicitBucketBoundaries: PDF_GENERATION_DURATION_BUCKETS },
  });
  const recordMax = trackWindowMax(
    meter?.createObservableGauge('adsp.pdf.generation.duration.max', {
      description:
        'Maximum PDF generation duration since the previous collection; 0 when no job completed in the window.',
      unit: 's',
    }),
  );

  return {
    recordRequested: (tenantId, templateId) => {
      requested?.add(1, { adsp_tenant_id: toTenantLabel(tenantId), template_id: templateId });
    },
    recordCompleted: (tenantId, templateId, outcome, queuedAt) => {
      const tenant = toTenantLabel(tenantId);
      completed?.add(1, { adsp_tenant_id: tenant, template_id: templateId, outcome });

      const seconds = toDurationSeconds(queuedAt, now());
      if (seconds === undefined) {
        return;
      }
      const attributes = { adsp_tenant_id: tenant, outcome };
      duration?.record(seconds, attributes);
      recordMax(`${tenant}|${outcome}`, attributes, seconds);
    },
  };
}

/**
 * Reports the maximum value per series since the previous collection, then resets it.
 * Series stay known after their first value so idle windows report 0: with cumulative temporality the SDK
 * would otherwise keep exporting the last observed (stale) maximum of an unobserved series.
 */
function trackWindowMax(
  gauge: ObservableGauge | undefined,
): (key: string, attributes: Attributes, value: number) => void {
  const windowMax = new Map<string, { attributes: Attributes; value: number }>();
  gauge?.addCallback((result) => {
    windowMax.forEach((entry) => {
      result.observe(entry.value, entry.attributes);
      entry.value = 0;
    });
  });

  return (key, attributes, value) => {
    if (!gauge) {
      return;
    }
    const entry = windowMax.get(key);
    if (entry) {
      entry.value = Math.max(entry.value, value);
    } else {
      windowMax.set(key, { attributes, value });
    }
  };
}
