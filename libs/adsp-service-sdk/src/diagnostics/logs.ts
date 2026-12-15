import type { Context } from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider, LogRecordProcessor, SdkLogRecord } from '@opentelemetry/sdk-logs';

/**
 * Header that names the tenant of an export request. The collector copies it into Loki's tenant header, so each
 * ADSP tenant is its own Loki tenant without a collector pipeline per tenant.
 */
export const DIAGNOSTICS_TENANT_HEADER = 'x-adsp-tenant-id';

/**
 * Attribute names of a diagnostic entry, written with the OTel logs API. The collector passes only records with
 * `adsp.diagnostic` = 'true' (a string), and keeps only these attributes.
 */
export const DiagnosticAttributes = {
  diagnostic: 'adsp.diagnostic',
  /** Bare tenant ID (`toTenantMetricLabel`); also decides which tenant's exporter sends the record. */
  tenantId: 'adsp_tenant_id',
  /** Stable code tenants filter on, e.g. `pdf-template-not-found`. */
  code: 'adsp.code',
  /** The tenant's resource the entry is about, e.g. the PDF template URN. */
  resource: 'adsp.resource',
  /** Same meaning as on the service's domain events, e.g. the form URN or the PDF job ID. */
  correlationId: 'adsp.correlation_id',
} as const;

const TENANT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Sends each tenant's log records through its own processor and exporter, created on the tenant's first record.
 * One exporter would mix tenants in a request, and Loki takes the tenant once per request. A record without a valid
 * tenant goes through an exporter with no tenant header, which the collector routes to 'adsp-unrouted'.
 */
export class TenantRoutingLogRecordProcessor implements LogRecordProcessor {
  private readonly processors = new Map<string, LogRecordProcessor>();

  constructor(
    private readonly createProcessor: (tenantId: string | undefined) => LogRecordProcessor,
    private readonly maxTenants = 1000
  ) {}

  onEmit(logRecord: SdkLogRecord, context?: Context): void {
    const value = logRecord.attributes[DiagnosticAttributes.tenantId];
    const tenantId = typeof value === 'string' && TENANT_ID.test(value) ? value : undefined;
    const key = tenantId ?? '';
    let processor = this.processors.get(key);
    if (!processor) {
      if (this.processors.size >= this.maxTenants) {
        return;
      }
      processor = this.createProcessor(tenantId);
      this.processors.set(key, processor);
    }
    processor.onEmit(logRecord, context);
  }

  async forceFlush(): Promise<void> {
    await Promise.all([...this.processors.values()].map((processor) => processor.forceFlush()));
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.processors.values()].map((processor) => processor.shutdown()));
  }
}

function defaultLogsUrl(): string | undefined {
  const logsEndpoint = process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim();
  if (logsEndpoint) {
    return logsEndpoint;
  }
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  return endpoint ? `${endpoint.replace(/\/$/, '')}/v1/logs` : undefined;
}

export interface DiagnosticsLoggerProviderOptions {
  serviceName: string;
  /** OTLP/HTTP logs URL. Defaults to the standard OTel environment variables. */
  url?: string;
}

/**
 * An OTel LoggerProvider for diagnostic entries (CS-5541 POC): standard batching and OTLP export, with one exporter
 * per tenant so the tenant travels in a request header. Undefined when no OTLP endpoint is configured.
 */
export function createDiagnosticsLoggerProvider({
  serviceName,
  url = defaultLogsUrl(),
}: DiagnosticsLoggerProviderOptions): LoggerProvider | undefined {
  if (!url) {
    return undefined;
  }
  return new LoggerProvider({
    resource: resourceFromAttributes({ 'service.name': serviceName }),
    processors: [
      new TenantRoutingLogRecordProcessor(
        (tenantId) =>
          new BatchLogRecordProcessor({
            exporter: new OTLPLogExporter({ url, headers: tenantId ? { [DIAGNOSTICS_TENANT_HEADER]: tenantId } : {} }),
            scheduledDelayMillis: 2000,
            maxQueueSize: 1000,
          })
      ),
    ],
  });
}
