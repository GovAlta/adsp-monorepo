import * as winston from 'winston';
import { parseTraceParent } from '@opentelemetry/core';
import { TENANT_METRIC_LABEL, toTenantMetricLabel } from '../metrics/attributes';
import { getActiveSpanContext, getContextTrace, requestLogContext } from '../trace/context';
import { AdspId } from './adspId';
import { safeErrorFormat } from './errorFormat';

export const addTraceFormat = winston.format((info) => {
  const trace = getContextTrace();
  if (trace && !info.trace) {
    info.trace = trace.toString();
  }
  return info;
});

function tenantLabel(value: unknown): string | undefined {
  return typeof value === 'string' || value instanceof AdspId ? toTenantMetricLabel(value) : undefined;
}

const addLogContext = winston.format((info) => {
  const requestContext = requestLogContext.getStore();
  const req = requestContext?.request;
  const explicitTrace = typeof info.trace === 'string' && parseTraceParent(info.trace);
  const span = explicitTrace || getActiveSpanContext();
  if (explicitTrace) {
    delete info.trace;
  }
  if (!info.trace_id && !info.span_id) {
    const traceId = span?.traceId ?? requestContext?.traceId;
    if (traceId) info.trace_id = traceId;
    if (span) info.span_id = span.spanId;
  }

  const tenantId =
    tenantLabel(info[TENANT_METRIC_LABEL]) ??
    tenantLabel(info.tenantId) ??
    tenantLabel(info.tenant) ??
    toTenantMetricLabel(req?.tenant?.id ?? req?.user?.tenantId);
  if (tenantId) info[TENANT_METRIC_LABEL] = tenantId;
  return info;
});

export function isLocalLogging(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'local';
}

export function createLogFormat() {
  if (isLocalLogging()) {
    return winston.format.combine(
      safeErrorFormat(),
      addTraceFormat(),
      winston.format.timestamp(),
      winston.format.colorize(),
      winston.format.simple(),
    );
  }
  return winston.format.combine(
    winston.format.errors(),
    safeErrorFormat(),
    addLogContext(),
    winston.format.timestamp(),
    winston.format.json(),
  );
}

export const createLogger = (service: string, level?: string): winston.Logger =>
  winston.createLogger({
    level: level || 'info',
    format: createLogFormat(),
    defaultMeta: { service: service },
    transports: [new winston.transports.Console()],
  });
