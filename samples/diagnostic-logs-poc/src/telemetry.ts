import { LoggerProvider, BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { SeverityNumber } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';

// Two simulated tenants for the PoC. In production the tenant URN comes from the JWT.
const TENANT_URNS: Record<string, string> = {
  'tenant-a': 'urn:ads:platform:tenant-service:v2:/tenants/tenant-a',
  'tenant-b': 'urn:ads:platform:tenant-service:v2:/tenants/tenant-b',
};

// One LoggerProvider per tenant so each carries the right resource attributes
// (adsp.tenant_id on the resource, not on individual log records). The collector
// reads resource.adsp.tenant_id and injects it as X-Scope-OrgID for Loki.
// In production you would set adsp.tenant_id as a log attribute per request and
// handle this in the SDK or collector without a provider per tenant.
const providers = new Map<string, LoggerProvider>();

function getProvider(tenant: string): LoggerProvider {
  if (!providers.has(tenant)) {
    const exporter = new OTLPLogExporter({
      url: `${process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://otel-collector:4318'}/v1/logs`,
    });
    const provider = new LoggerProvider({
      resource: resourceFromAttributes({
        'service.name': 'diagnostic-logs-poc',
        'adsp.tenant_id': TENANT_URNS[tenant] ?? tenant,
      }),
      processors: [new BatchLogRecordProcessor({ exporter })],
    });
    providers.set(tenant, provider);
  }
  return providers.get(tenant)!;
}

export interface DiagnosticEntry {
  level: 'info' | 'warn' | 'error';
  code: string;
  message: string;
  operation: string;
  metadata?: Record<string, string>;
}

export function writeDiagnostic(tenant: string, entry: DiagnosticEntry): void {
  const severityMap: Record<string, SeverityNumber> = {
    info: SeverityNumber.INFO,
    warn: SeverityNumber.WARN,
    error: SeverityNumber.ERROR,
  };

  const logger = getProvider(tenant).getLogger('diagnostic-logs-poc', '0.1.0');
  logger.emit({
    severityNumber: severityMap[entry.level],
    severityText: entry.level.toUpperCase(),
    body: entry.message,
    attributes: {
      // adsp.diagnostic=true is the filter key: the collector drops any log record
      // without this attribute so only intentional diagnostic entries reach Loki.
      'adsp.diagnostic': 'true',
      'adsp.code': entry.code,
      'adsp.operation': entry.operation,
      ...(entry.metadata ?? {}),
    },
  });
}

export async function shutdown(): Promise<void> {
  await Promise.all([...providers.values()].map((p) => p.shutdown()));
}
