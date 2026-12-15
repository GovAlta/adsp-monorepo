// POC (CS-5541): runs form-service's real PdfServiceImpl failure path, which writes its entry with the OTel logs API,
// inside a real OTel span, against diag-collector in adsp-dev. The PDF request fails on purpose (pdf-service isn't reachable).
// Started by the harness wrapper (runs/logs-spike/poc/sdk-demo.mjs), which opens the port-forward and runs
//   npx tsx --tsconfig tsconfig.base.json tools/poc/diagnostics-demo.ts
// with OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318, DEMO_TENANT_URN=<tenant URN> and DEMO_RUN_ID=<run id>.
import { context, trace, SpanStatusCode } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { logs } from '@opentelemetry/api-logs';
import { createDiagnosticsLoggerProvider } from '../../libs/adsp-service-sdk/src/diagnostics';
import { AdspId } from '../../libs/adsp-service-sdk/src/utils';
import { createLogger } from '../../libs/adsp-service-sdk/src/utils/logger';
import { createPdfService } from '../../apps/form-service/src/pdf';

async function main() {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const tenantId = AdspId.parse(process.env.DEMO_TENANT_URN);
  const runId = process.env.DEMO_RUN_ID;

  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'form-service' }),
    spanProcessors: [new SimpleSpanProcessor(new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }))],
  });
  trace.setGlobalTracerProvider(provider);

  // The same logger and wiring as form-service's main.ts.
  const logger = createLogger('form-service', 'info');
  const diagnosticsLogs = createDiagnosticsLoggerProvider({ serviceName: 'form-service' });
  logs.setGlobalLoggerProvider(diagnosticsLogs);
  const directory = {
    getServiceUrl: async () => new URL('http://127.0.0.1:9/'), // nothing listens here, so the request fails
    getResourceUrl: async () => new URL('http://127.0.0.1:9/'),
  };
  const tokenProvider = { getAccessToken: async () => 'not-a-real-token' };
  const pdfService = createPdfService(logger, directory, tokenProvider);

  const form = {
    id: runId,
    tenantId,
    definition: { id: 'grant-application', name: 'Grant application', dataSchema: null, uiSchema: null },
  };

  const tracer = trace.getTracer('poc');
  let traceId: string;
  await tracer.startActiveSpan('form-service: generate submission PDF', async (span) => {
    traceId = span.spanContext().traceId;
    const jobId = await pdfService.generateFormPdf(form as never);
    span.setStatus({ code: jobId ? SpanStatusCode.OK : SpanStatusCode.ERROR, message: 'PDF request failed' });
    span.end();
  });

  await diagnosticsLogs.forceFlush();
  await provider.forceFlush();
  console.log(`DEMO_RESULT ${JSON.stringify({ traceId, runId })}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
