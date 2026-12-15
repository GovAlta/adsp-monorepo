// POC (CS-5541): realistic multi-service traces with diagnostic entries, made with the real OTel SDK for both: traces
// with the trace SDK, entries with the OTel logs API (one exporter per tenant), so the POC "Service logs" UI has something to search by trace ID and correlation ID.
// Started by the harness wrapper (runs/logs-spike/poc/scenarios.mjs), which opens the port-forward and runs
//   npx tsx --tsconfig tsconfig.base.json tools/poc/diagnostics-scenarios.ts
// with OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318, DEMO_TENANTS={"autotest":"<urn>","platform":"<urn>"} and
// DEMO_RUN_ID=<run id>. Every service name, form and webhook below is made up.
import { randomUUID } from 'node:crypto';
import { context, Span, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { SeverityNumber } from '@opentelemetry/api-logs';
import type { LoggerProvider } from '@opentelemetry/sdk-logs';
import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import type { Logger } from 'winston';
import { createDiagnosticsLoggerProvider, DiagnosticAttributes } from '../../libs/adsp-service-sdk/src/diagnostics';
import { toTenantMetricLabel } from '../../libs/adsp-service-sdk/src/metrics';
import { AdspId } from '../../libs/adsp-service-sdk/src/utils';
import { createLogger } from '../../libs/adsp-service-sdk/src/utils/logger';

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const tenants: Record<string, string> = JSON.parse(process.env.DEMO_TENANTS);
const runId = process.env.DEMO_RUN_ID;

context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
delete process.env.OTEL_SERVICE_NAME;

interface Service {
  name: string;
  provider: BasicTracerProvider;
  tracer: ReturnType<BasicTracerProvider['getTracer']>;
  logs: LoggerProvider;
  staff: Logger;
}

// One tracer provider per simulated service, so each span carries its own service name, as in the cluster.
function service(name: string): Service {
  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': name }),
    spanProcessors: [new SimpleSpanProcessor(new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }))],
  });
  return {
    name,
    provider,
    tracer: provider.getTracer(name),
    logs: createDiagnosticsLoggerProvider({ serviceName: name, url: `${endpoint}/v1/logs` }),
    staff: createLogger(name, 'info'),
  };
}

interface Diagnostic {
  tenantId: AdspId;
  code: string;
  message: string;
  resource?: string;
  correlationId?: string;
  detail?: Record<string, unknown>;
  error?: Error;
}

// What a service does on a failure its tenant can act on: the full line in its own log for ADSP staff, as today, and
// a short entry for the tenant through the standard OTel logs API. The active span's trace ID is added by the SDK.
function diagnose(svc: Service, { tenantId, code, message, resource, correlationId, detail, error }: Diagnostic) {
  svc.staff.error(`${code}: ${message}`, { context: 'Diagnostics', tenant: tenantId.toString(), detail, error: error?.message });
  svc.logs.getLogger(svc.name).emit({
    severityNumber: SeverityNumber.ERROR,
    severityText: 'ERROR',
    body: message,
    attributes: {
      [DiagnosticAttributes.diagnostic]: 'true',
      [DiagnosticAttributes.tenantId]: toTenantMetricLabel(tenantId),
      [DiagnosticAttributes.code]: code,
      ...(resource ? { [DiagnosticAttributes.resource]: resource } : {}),
      ...(correlationId ? { [DiagnosticAttributes.correlationId]: correlationId } : {}),
    },
  });
}

const services = {
  form: service('form-service'),
  pdf: service('pdf-service'),
  event: service('event-service'),
  notification: service('notification-service'),
  push: service('push-service'),
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class StepError extends Error {}

// A span around fn; a thrown StepError marks the span failed and propagates.
function step<T>(svc: Service, name: string, kind: SpanKind, fn: (span: Span) => Promise<T>): Promise<T> {
  return svc.tracer.startActiveSpan(name, { kind }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      throw err;
    } finally {
      span.end();
    }
  });
}

const failing = (ms: number, message: string) => async () => {
  await sleep(ms);
  throw new StepError(message);
};
// Fails after ms; the entry is written inside the failing span, so it carries that span's ID.
const failingWithEntry = (ms: number, message: string, report: (err: Error) => void) => async () => {
  await sleep(ms);
  const err = new StepError(message);
  report(err);
  throw err;
};
const work = (ms: number) => () => sleep(ms);
const ignore = () => undefined;
const currentTraceId = () => trace.getActiveSpan()?.spanContext().traceId;

async function formSubmissionPdfFails(tenantKey: string, formName: string) {
  const tenantId = AdspId.parse(tenants[tenantKey]);
  const formId = `${runId}-${tenantKey}-application`;
  // Each service uses the correlation ID it already puts on its own events: form-service the form URN,
  // pdf-service the job ID (a UUID). The trace ID ties the two together.
  const correlationId = `urn:ads:platform:form-service:v1:/forms/${formId}`;
  const jobId = randomUUID();
  const { form, pdf, event } = services;

  let traceId: string;
  let requestContext = context.active();
  let jobContext = context.active();
  await step(form, 'POST /form/v1/forms/:id/submit', SpanKind.SERVER, async () => {
    traceId = currentTraceId();
    requestContext = context.active();
    await step(form, 'mongodb update forms', SpanKind.CLIENT, work(14));
    await step(form, 'POST event-service /event/v1/events (form-submitted)', SpanKind.CLIENT, () =>
      step(event, 'POST /event/v1/events', SpanKind.SERVER, work(9)),
    );
    await step(form, 'POST pdf-service /pdf/v1/jobs', SpanKind.CLIENT, () =>
      step(pdf, 'POST /pdf/v1/jobs', SpanKind.SERVER, work(11)),
    );
    await sleep(6);
  });

  // The PDF job runs from the queue, in the same trace (context travels with the message).
  await context.with(requestContext, () =>
    step(pdf, 'pdf-service job generate', SpanKind.CONSUMER, async () => {
      jobContext = context.active();
      await step(
        pdf,
        'load template submitted-form',
        SpanKind.INTERNAL,
        failingWithEntry(23, "Template 'submitted-form' not found", (err) =>
          diagnose(pdf, {
            tenantId,
            code: 'pdf-template-not-found',
            message: `PDF template 'submitted-form' was not found, so the PDF for "${formName}" wasn't generated. Add the template in PDF service, then regenerate.`,
            resource: 'urn:ads:platform:pdf-service:v1:/templates/submitted-form',
            correlationId: jobId,
            detail: { templateId: 'submitted-form', formId, jobId },
            error: err,
          }),
        ),
      ).catch(ignore);
      await step(pdf, 'POST event-service /event/v1/events (pdf-generation-failed)', SpanKind.CLIENT, () =>
        step(event, 'POST /event/v1/events', SpanKind.SERVER, work(8)),
      );
    }),
  );

  await context.with(jobContext, () =>
    step(form, 'form-service handle pdf-generation-failed', SpanKind.CONSUMER, async () => {
      await sleep(5);
      diagnose(form, {
        tenantId,
        code: 'form-submission-pdf-failed',
        message: `The submission PDF for "${formName}" wasn't generated, so the submission has no PDF attached.`,
        resource: correlationId,
        correlationId,
      });
    }),
  );

  return { traceId, correlationId, pdfJobId: jobId };
}

// A later, separate request about the same form: a new trace, the same correlation ID.
async function confirmationEmailFails(tenantKey: string, correlationId: string) {
  const tenantId = AdspId.parse(tenants[tenantKey]);
  const { notification } = services;
  let traceId: string;
  await step(notification, 'notification-service handle form-submitted', SpanKind.CONSUMER, async () => {
    traceId = currentTraceId();
    await step(notification, 'render template form-submitted', SpanKind.INTERNAL, work(7));
    await step(
      notification,
      'POST email provider /v2/notifications/email',
      SpanKind.CLIENT,
      failingWithEntry(42, 'Provider returned 400', (err) =>
        diagnose(notification, {
          tenantId,
          code: 'notification-send-failed',
          message:
            "The submission confirmation email wasn't sent: the email provider rejected the address. Check the applicant's email address on the form.",
          resource: correlationId,
          correlationId,
          detail: { provider: 'email', status: 400 },
          error: err,
        }),
      ),
    ).catch(ignore);
  });
  return { traceId, correlationId };
}

async function webhookDeliveryFails(tenantKey: string) {
  const tenantId = AdspId.parse(tenants[tenantKey]);
  // push-service copies the correlation ID of the event that triggered the webhook.
  const correlationId = randomUUID();
  const { push } = services;
  let traceId: string;
  await step(push, 'push-service deliver webhook case-updates', SpanKind.CONSUMER, async () => {
    traceId = currentTraceId();
    for (const [attempt, backoff] of [
      [1, 40],
      [2, 80],
      [3, 0],
    ]) {
      await step(
        push,
        `POST webhook target (attempt ${attempt})`,
        SpanKind.CLIENT,
        failing(35, 'Target returned 503'),
      ).catch(ignore);
      await sleep(backoff);
    }
    diagnose(push, {
      tenantId,
      code: 'webhook-delivery-failed',
      message:
        "Webhook 'case-updates' wasn't delivered after 3 attempts: the target returned 503. Check the target is up.",
      resource: 'urn:ads:platform:push-service:v1:/webhooks/case-updates',
      correlationId,
      detail: { attempts: 3, status: 503 },
    });
  });
  return { traceId, correlationId };
}

async function main() {
  const autotestPdf = await formSubmissionPdfFails('autotest', 'Grant application');
  const autotestEmail = await confirmationEmailFails('autotest', autotestPdf.correlationId);
  const autotestWebhook = await webhookDeliveryFails('autotest');
  const platformPdf = await formSubmissionPdfFails('platform', 'Licence renewal');

  await Promise.all(Object.values(services).map((s) => s.logs.forceFlush()));
  await Promise.all(Object.values(services).map((s) => s.provider.forceFlush()));

  console.log(
    `DEMO_RESULT ${JSON.stringify({
      runId,
      scenarios: [
        { tenant: 'autotest', title: 'Form submission: PDF template missing (2 entries, 1 trace)', ...autotestPdf },
        { tenant: 'autotest', title: 'Same form, later: confirmation email rejected (new trace)', ...autotestEmail },
        { tenant: 'autotest', title: 'Webhook case-updates failed after 3 attempts', ...autotestWebhook },
        { tenant: 'platform', title: 'Form submission: PDF template missing', ...platformPdf },
      ],
    })}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
