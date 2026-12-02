/**
 * traces.router.ts
 *
 * Demo endpoints that illustrate the 10 ADSP OTel use cases related to tracing.
 */

import { Router } from 'express';
import { trace, SpanStatusCode, SpanKind } from '@opentelemetry/api';
import { simulatePgQuery, simulateMongoFind, simulateSlowQuery } from '../simulators/db.simulator';
import { simulateEventPublish, simulateEventConsume } from '../simulators/queue.simulator';

export const tracesRouter = Router();
const tracer = trace.getTracer('adsp-otel-demo');

// ── 1. Simple HTTP span (created by middleware in main.ts) ────────────────────
tracesRouter.get('/simple', async (_req, res) => {
  await sleep(10);
  res.json({ message: 'Simple span — check the middleware span in Jaeger', traceId: getCurrentTraceId() });
});

// ── 2. Nested spans (child spans within a parent) ────────────────────────────
tracesRouter.get('/nested', async (_req, res) => {
  const result = await tracer.startActiveSpan('validate-request', async (validateSpan) => {
    await sleep(5);
    validateSpan.setAttribute('adsp.validation.passed', true);
    validateSpan.setStatus({ code: SpanStatusCode.OK });
    validateSpan.end();

    return tracer.startActiveSpan('fetch-config', async (configSpan) => {
      configSpan.setAttribute('adsp.config.service', 'configuration-service');
      await sleep(15);
      configSpan.setStatus({ code: SpanStatusCode.OK });
      configSpan.end();

      return tracer.startActiveSpan('process-business-logic', async (bizSpan) => {
        await sleep(20);
        bizSpan.setAttribute('adsp.items_processed', 42);
        bizSpan.setStatus({ code: SpanStatusCode.OK });
        bizSpan.end();
        return { processed: 42 };
      });
    });
  });

  res.json({ ...result, traceId: getCurrentTraceId() });
});

// ── 3. Database tracing (PostgreSQL + MongoDB) ───────────────────────────────
tracesRouter.get('/db', async (req, res) => {
  const tenantId = (req.query['tenant'] as string) || 'tenant-demo';

  const [pgResult, mongoResult] = await Promise.all([
    simulatePgQuery('forms', tenantId),
    simulateMongoFind('submissions', tenantId),
  ]);

  res.json({
    postgres: { rowCount: pgResult.rowCount, duration: pgResult.duration },
    mongo: { rowCount: mongoResult.rowCount, duration: mongoResult.duration },
    traceId: getCurrentTraceId(),
  });
});

// ── 4. Slow query detection ───────────────────────────────────────────────────
tracesRouter.get('/slow-query', async (req, res) => {
  const tenantId = (req.query['tenant'] as string) || 'tenant-demo';
  const result = await simulateSlowQuery('audit_logs', tenantId);
  res.json({
    message: 'Slow query simulated — check Jaeger for the slow_query_detected event',
    duration: result.duration,
  });
});

// ── 5. Distributed tracing (producer → consumer) ─────────────────────────────
tracesRouter.get('/distributed', async (req, res) => {
  const tenantId = (req.query['tenant'] as string) || 'tenant-demo';

  const publishResult = await simulateEventPublish('form-service', 'form-submitted', tenantId, {
    formId: 'form-abc',
    submittedBy: 'user-123',
  });

  // Simulate a downstream consumer (notification-service) picking up the event
  await simulateEventConsume('notification-service-queue', 'form-service', 'form-submitted', tenantId, {
    traceparent: `00-${publishResult.traceId}-${publishResult.messageId.slice(0, 16)}-01`,
  });

  res.json({
    message: 'Distributed trace: form-service → notification-service',
    messageId: publishResult.messageId,
    traceId: publishResult.traceId,
  });
});

// ── 6. Error tracking ─────────────────────────────────────────────────────────
tracesRouter.get('/error', async (req, res) => {
  const shouldFail = req.query['fail'] !== 'false';

  await tracer.startActiveSpan('risky-operation', async (span) => {
    try {
      await sleep(10);
      if (shouldFail) {
        throw new Error('Downstream service timed out after 5000ms');
      }
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();
      res.json({ message: 'Operation succeeded', traceId: span.spanContext().traceId });
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.setAttribute('error.type', 'TimeoutError');
      span.end();
      res.status(500).json({
        error: (err as Error).message,
        traceId: span.spanContext().traceId,
        hint: 'Check Jaeger — this span has error=true and the exception event',
      });
    }
  });
});

// ── 7. Tenant-scoped tracing ──────────────────────────────────────────────────
tracesRouter.get('/tenant/:tenantId', async (req, res) => {
  const { tenantId } = req.params;

  await tracer.startActiveSpan(
    'tenant-operation',
    {
      attributes: { 'adsp.tenant_id': tenantId, 'adsp.operation': 'list-forms' },
    },
    async (span) => {
      const [forms, drafts] = await Promise.all([
        simulatePgQuery('forms', tenantId, 10),
        simulatePgQuery('form_drafts', tenantId, 8),
      ]);
      span.setAttribute('adsp.forms.count', forms.rowCount);
      span.setAttribute('adsp.drafts.count', drafts.rowCount);
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      res.json({ tenantId, forms: forms.rowCount, drafts: drafts.rowCount, traceId: getCurrentTraceId() });
    },
  );
});

// ── 8. External service call (simulated) ─────────────────────────────────────
tracesRouter.get('/external', async (_req, res) => {
  await tracer.startActiveSpan(
    'call-keycloak-token',
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'http.method': 'POST',
        'http.url': 'https://keycloak.example.com/realms/platform/protocol/openid-connect/token',
        'net.peer.name': 'keycloak',
        'net.peer.port': 443,
      },
    },
    async (span) => {
      await sleep(30 + Math.random() * 50);
      span.setAttribute('http.status_code', 200);
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();
    },
  );

  res.json({ message: 'External Keycloak call simulated', traceId: getCurrentTraceId() });
});

function getCurrentTraceId(): string {
  const span = trace.getActiveSpan();
  return span?.spanContext().traceId ?? 'no-active-span';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
