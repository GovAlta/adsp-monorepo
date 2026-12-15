import { context, trace } from '@opentelemetry/api';
import { logs as logsApi, SeverityNumber } from '@opentelemetry/api-logs';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import type { LogRecordProcessor, ReadableLogRecord, SdkLogRecord } from '@opentelemetry/sdk-logs';
import {
  createDiagnosticsLoggerProvider,
  DIAGNOSTICS_TENANT_HEADER,
  DiagnosticAttributes,
  TenantRoutingLogRecordProcessor,
} from './logs';

// The real exporter sends with Node's http module, loaded by a dynamic import that Jest can't run. The POC proves the
// HTTP path against the collector in dev.
const mockExported: { tenant: string; records: ReadableLogRecord[] }[] = [];
jest.mock('@opentelemetry/exporter-logs-otlp-http', () => ({
  OTLPLogExporter: jest.fn().mockImplementation((config: { headers: Record<string, string> }) => ({
    export: (records: ReadableLogRecord[], done: (result: { code: number }) => void) => {
      mockExported.push({ tenant: config.headers['x-adsp-tenant-id'], records });
      done({ code: 0 });
    },
    forceFlush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  })),
}));

const record = (attributes: Record<string, unknown>) => ({ attributes }) as unknown as SdkLogRecord;

function fakeProcessor(): jest.Mocked<LogRecordProcessor> {
  return { onEmit: jest.fn(), forceFlush: jest.fn().mockResolvedValue(undefined), shutdown: jest.fn().mockResolvedValue(undefined) };
}

describe('TenantRoutingLogRecordProcessor', () => {
  it('sends each tenant through its own processor', () => {
    const created: Record<string, jest.Mocked<LogRecordProcessor>> = {};
    const routing = new TenantRoutingLogRecordProcessor((tenantId) => (created[tenantId] = fakeProcessor()));

    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-a' }));
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-b' }));
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-a' }));

    expect(Object.keys(created)).toEqual(['tenant-a', 'tenant-b']);
    expect(created['tenant-a'].onEmit).toHaveBeenCalledTimes(2);
    expect(created['tenant-b'].onEmit).toHaveBeenCalledTimes(1);
  });

  it('sends a record without a valid tenant through the processor with no tenant', () => {
    const createProcessor = jest.fn(() => fakeProcessor());
    const routing = new TenantRoutingLogRecordProcessor(createProcessor);

    routing.onEmit(record({}));
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'urn:ads:platform:tenant-service:v2:/tenants/a' }));

    expect(createProcessor).toHaveBeenCalledTimes(1);
    expect(createProcessor).toHaveBeenCalledWith(undefined);
  });

  it('drops records for new tenants past the limit', () => {
    const created: jest.Mocked<LogRecordProcessor>[] = [];
    const routing = new TenantRoutingLogRecordProcessor(() => {
      const processor = fakeProcessor();
      created.push(processor);
      return processor;
    }, 1);

    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-a' }));
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-b' }));

    expect(created).toHaveLength(1);
    expect(created[0].onEmit).toHaveBeenCalledTimes(1);
  });

  it('flushes and shuts down every tenant processor', async () => {
    const created: jest.Mocked<LogRecordProcessor>[] = [];
    const routing = new TenantRoutingLogRecordProcessor(() => {
      const processor = fakeProcessor();
      created.push(processor);
      return processor;
    });
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-a' }));
    routing.onEmit(record({ [DiagnosticAttributes.tenantId]: 'tenant-b' }));

    await routing.forceFlush();
    await routing.shutdown();

    for (const processor of created) {
      expect(processor.forceFlush).toHaveBeenCalled();
      expect(processor.shutdown).toHaveBeenCalled();
    }
  });
});

describe('createDiagnosticsLoggerProvider', () => {
  const contextManager = new AsyncLocalStorageContextManager();

  beforeAll(() => {
    context.setGlobalContextManager(contextManager.enable());
  });

  afterAll(() => {
    contextManager.disable();
    context.disable();
  });

  beforeEach(() => {
    mockExported.length = 0;
    jest.mocked(OTLPLogExporter).mockClear();
  });

  it('is undefined without an OTLP endpoint', () => {
    delete process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    expect(createDiagnosticsLoggerProvider({ serviceName: 'form-service' })).toBeUndefined();
  });

  it('exports each tenant through its own exporter, with the tenant header and the active trace', async () => {
    const provider = createDiagnosticsLoggerProvider({ serviceName: 'form-service', url: 'http://collector/v1/logs' });
    const logger = provider.getLogger('form-service');
    const tracer = new BasicTracerProvider().getTracer('test');
    let traceId: string;

    tracer.startActiveSpan('request', (span) => {
      traceId = span.spanContext().traceId;
      for (const tenantId of ['tenant-a', 'tenant-b', 'tenant-a']) {
        logger.emit({
          severityNumber: SeverityNumber.ERROR,
          severityText: 'ERROR',
          body: `PDF failed for ${tenantId}`,
          attributes: {
            [DiagnosticAttributes.diagnostic]: 'true',
            [DiagnosticAttributes.tenantId]: tenantId,
            [DiagnosticAttributes.code]: 'pdf-template-not-found',
          },
        });
      }
      span.end();
    });
    await provider.forceFlush();
    await provider.shutdown();

    expect(jest.mocked(OTLPLogExporter).mock.calls.map(([config]) => config)).toEqual([
      { url: 'http://collector/v1/logs', headers: { [DIAGNOSTICS_TENANT_HEADER]: 'tenant-a' } },
      { url: 'http://collector/v1/logs', headers: { [DIAGNOSTICS_TENANT_HEADER]: 'tenant-b' } },
    ]);
    const tenantA = mockExported.filter(({ tenant }) => tenant === 'tenant-a').flatMap(({ records }) => records);
    const tenantB = mockExported.filter(({ tenant }) => tenant === 'tenant-b').flatMap(({ records }) => records);
    expect(tenantA.map((r) => r.body)).toEqual(['PDF failed for tenant-a', 'PDF failed for tenant-a']);
    expect(tenantB.map((r) => r.body)).toEqual(['PDF failed for tenant-b']);
    expect(tenantB[0].spanContext?.traceId).toBe(traceId);
    expect(tenantB[0].resource.attributes['service.name']).toBe('form-service');
  });

  it('works through the global OTel logs API', async () => {
    const provider = createDiagnosticsLoggerProvider({ serviceName: 'pdf-service', url: 'http://collector/v1/logs' });
    logsApi.setGlobalLoggerProvider(provider);
    logsApi.getLogger('pdf-service').emit({
      body: 'Template missing',
      attributes: { [DiagnosticAttributes.diagnostic]: 'true', [DiagnosticAttributes.tenantId]: 'tenant-c' },
    });
    await provider.forceFlush();
    await provider.shutdown();
    logsApi.disable();

    expect(mockExported).toHaveLength(1);
    expect(mockExported[0].tenant).toBe('tenant-c');
  });
});
