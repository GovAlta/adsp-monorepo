import { TraceFlags } from '@opentelemetry/api';
import { OTLPMetricExporterBase } from '@opentelemetry/exporter-metrics-otlp-http';
import type { OTLPExporterNodeConfigBase } from '@opentelemetry/otlp-exporter-base';
import { convertLegacyHttpOptions, createOtlpHttpExportDelegate } from '@opentelemetry/otlp-exporter-base/node-http';
import { JsonMetricsSerializer, MetricsExporterMetricsHelper } from '@opentelemetry/otlp-transformer';
import type { MeterProvider, ResourceMetrics } from '@opentelemetry/sdk-metrics';
import { getActiveSpanContext } from '../trace/context';

export const HTTP_METER_NAME = 'adsp-service-sdk';
export const HTTP_DURATION = 'http.server.request.duration';
const MAX_SERIES = 2000;

interface Exemplar {
  traceId: string;
  spanId: string;
  timeUnixNano: string;
  asDouble: number;
}

interface HistogramPoint {
  attributes: { key: string; value: { stringValue?: string; intValue?: number } }[];
  exemplars?: Exemplar[];
}

interface OtlpScope {
  scope: { name: string };
  metrics: { name: string; histogram?: { dataPoints: HistogramPoint[] } }[];
}

function seriesKey(attributes: Record<string, string | number>) {
  return JSON.stringify(attributes, Object.keys(attributes).sort());
}

export const httpDurationExemplars = new WeakMap<MeterProvider, HttpDurationExemplars>();

export class HttpDurationExemplars {
  private readonly samples = new Map<string, Exemplar>();

  record(duration: number, attributes: Record<string, string | number>) {
    const span = getActiveSpanContext();
    if (!span || span.isRemote || !(span.traceFlags & TraceFlags.SAMPLED)) {
      return;
    }

    const key = seriesKey(attributes);
    const previous = this.samples.get(key);
    if (previous ? previous.asDouble >= duration : this.samples.size >= MAX_SERIES) {
      return;
    }
    this.samples.set(key, {
      traceId: span.traceId,
      spanId: span.spanId,
      timeUnixNano: `${Date.now()}000000`,
      asDouble: duration,
    });
  }

  createExporter(config: OTLPExporterNodeConfigBase) {
    const delegate = createOtlpHttpExportDelegate(
      convertLegacyHttpOptions(config, 'METRICS', 'v1/metrics', { 'Content-Type': 'application/json' }),
      this,
      'otlp_http_metric_exporter',
      MetricsExporterMetricsHelper,
      undefined,
    );
    return new OTLPMetricExporterBase(delegate);
  }

  readonly deserializeResponse = JsonMetricsSerializer.deserializeResponse;

  serializeRequest(metrics: ResourceMetrics) {
    const bytes = JsonMetricsSerializer.serializeRequest(metrics);
    if (!bytes || !this.samples.size) {
      return bytes;
    }

    const payload: { resourceMetrics: { scopeMetrics: OtlpScope[] }[] } = JSON.parse(new TextDecoder().decode(bytes));
    const scope = payload.resourceMetrics[0].scopeMetrics.find(({ scope }) => scope.name === HTTP_METER_NAME);
    const histogram = scope?.metrics.find(({ name }) => name === HTTP_DURATION)?.histogram;
    for (const point of histogram?.dataPoints ?? []) {
      const attributes = Object.fromEntries(
        point.attributes.map(({ key, value }) => [key, value.stringValue ?? value.intValue]),
      );
      const sample = this.samples.get(seriesKey(attributes));
      if (sample) {
        point.exemplars = [sample];
      }
    }
    this.samples.clear();
    return new TextEncoder().encode(JSON.stringify(payload));
  }
}
