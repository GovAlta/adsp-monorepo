import { AsyncLocalStorage } from 'async_hooks';
import type { Request } from 'express';
import { context as otelContext, isSpanContextValid, trace as otelTrace } from '@opentelemetry/api';

export const TRACE_PARENT_HEADER = 'traceparent';

export const requestLogContext = new AsyncLocalStorage<{ request?: Request; traceId?: string }>();

export function getActiveSpanContext() {
  const span = otelTrace.getSpan(otelContext.active())?.spanContext();
  return span && isSpanContextValid(span) ? span : undefined;
}

export function getContextTrace(): { toString(): string } | null {
  const spanContext = getActiveSpanContext();
  if (!spanContext) {
    return null;
  }

  const flags = spanContext.traceFlags.toString(16).padStart(2, '0');
  const traceparent = `00-${spanContext.traceId}-${spanContext.spanId}-${flags}`;

  return {
    toString: () => traceparent,
  };
}
