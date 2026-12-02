/**
 * business.router.ts
 *
 * End-to-end ADSP business use case scenarios.
 * Each endpoint triggers a realistic multi-step flow with spans + metrics.
 */

import { Router } from 'express';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import type { AdspBusinessMetrics } from '../metrics/business.metrics';
import { simulatePgQuery, simulateMongoFind } from '../simulators/db.simulator';
import { simulateEventPublish } from '../simulators/queue.simulator';
import { runPdfGenerationJob, runNotificationJob, runScriptJob } from '../jobs/background.jobs';

const tracer = trace.getTracer('adsp-otel-demo');

export function createBusinessRouter(m: AdspBusinessMetrics): Router {
  const router = Router();

  // ── 1. Form submission workflow ────────────────────────────────────────────
  // form-service → pdf-service → notification-service
  router.post('/form-submit', async (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const formId = (req.body?.formId as string) || `form-${Date.now()}`;

    await tracer.startActiveSpan(
      'workflow:form-submit',
      {
        attributes: { 'adsp.tenant_id': tenantId, 'adsp.form_id': formId, 'adsp.workflow': 'form-submit' },
      },
      async (workflowSpan) => {
        // Step 1: validate + save form
        await tracer.startActiveSpan('form-service:save', async (saveSpan) => {
          const [formConfig] = await Promise.all([
            simulatePgQuery('form_definitions', tenantId, 15),
            simulateMongoFind('submissions', tenantId, 10),
          ]);
          saveSpan.setAttribute('adsp.config.version', (formConfig.rows[0]?.created_at as string) ?? '');
          saveSpan.setStatus({ code: SpanStatusCode.OK });
          saveSpan.end();
        });

        // Step 2: publish domain event
        const event = await simulateEventPublish('form-service', 'form-submitted', tenantId, { formId });

        // Step 3: trigger PDF generation (async via queue — simulated inline)
        const pdfJob = await runPdfGenerationJob(tenantId, 3);

        // Record metrics
        m.formSubmissions.add(1, { 'adsp.tenant_id': tenantId });
        m.eventsPublished.add(1, { 'adsp.tenant_id': tenantId, 'adsp.event.name': 'form-submitted' });
        if (pdfJob.success) m.pdfGenerationsCompleted.add(1, { 'adsp.tenant_id': tenantId });

        workflowSpan.setAttribute('adsp.form_id', formId);
        workflowSpan.setAttribute('adsp.event.message_id', event.messageId);
        workflowSpan.setStatus({ code: SpanStatusCode.OK });
        workflowSpan.end();

        res.json({
          message: 'Form submission workflow complete',
          formId,
          eventMessageId: event.messageId,
          pdfJob: { success: pdfJob.success, duration: pdfJob.durationMs },
          traceId: event.traceId,
        });
      },
    );
  });

  // ── 2. Notification dispatch scenario ─────────────────────────────────────
  router.post('/notify', async (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const recipientCount = parseInt((req.body?.recipients as string) || '5', 10);

    const job = await runNotificationJob(tenantId, recipientCount);
    m.notificationsSent.add(job.itemsProcessed ?? 0, { 'adsp.tenant_id': tenantId });

    res.json({ message: 'Notification job complete', ...job });
  });

  // ── 3. Script execution (SLO: p99 < 2s) ───────────────────────────────────
  router.post('/script', async (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const scriptId = (req.body?.scriptId as string) || `script-${Date.now()}`;

    const job = await runScriptJob(tenantId, scriptId);
    m.scriptExecutions.add(1, { 'adsp.tenant_id': tenantId, 'adsp.script_id': scriptId });
    if (!job.success) m.scriptFailures.add(1, { 'adsp.tenant_id': tenantId });

    res.status(job.success ? 200 : 500).json({ message: 'Script execution recorded', ...job });
  });

  // ── 4. Tenant activity summary (uses multiple DB calls) ───────────────────
  router.get('/tenant-summary/:tenantId', async (req, res) => {
    const { tenantId } = req.params;

    await tracer.startActiveSpan(
      'tenant-summary',
      {
        attributes: { 'adsp.tenant_id': tenantId, 'adsp.operation': 'summary' },
      },
      async (span) => {
        const [forms, files, scripts] = await Promise.all([
          simulatePgQuery('forms', tenantId, 20),
          simulatePgQuery('files', tenantId, 15),
          simulatePgQuery('scripts', tenantId, 12),
        ]);

        m.tenantRequests.add(1, { 'adsp.tenant_id': tenantId, 'adsp.operation': 'tenant-summary' });

        span.setAttributes({
          'adsp.forms.count': forms.rowCount,
          'adsp.files.count': files.rowCount,
          'adsp.scripts.count': scripts.rowCount,
        });
        span.setStatus({ code: SpanStatusCode.OK });
        span.end();

        res.json({ tenantId, forms: forms.rowCount, files: files.rowCount, scripts: scripts.rowCount });
      },
    );
  });

  // ── 5. RED metrics load test helper ───────────────────────────────────────
  // POST /business/load?rps=10&duration=5 — fires N requests over T seconds
  router.post('/load', async (req, res) => {
    const rps = Math.min(parseInt((req.query['rps'] as string) || '5', 10), 20);
    const durationSec = Math.min(parseInt((req.query['duration'] as string) || '3', 10), 10);
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';

    let success = 0;
    let errors = 0;
    const total = rps * durationSec;

    for (let i = 0; i < total; i++) {
      const latency = 20 + Math.random() * 180;
      const isError = Math.random() < 0.05;

      m.httpRequestDuration.record(latency, {
        'adsp.tenant_id': tenantId,
        'http.method': 'GET',
        'http.route': '/api/forms',
        'http.status_class': isError ? '5xx' : '2xx',
      });
      if (isError) {
        m.httpRequestErrors.add(1, { 'adsp.tenant_id': tenantId, 'http.status_code': '500' });
        errors++;
      } else {
        success++;
      }

      await sleep(1000 / rps);
    }

    res.json({ message: 'Load test complete', total, success, errors, rps, durationSec });
  });

  return router;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
