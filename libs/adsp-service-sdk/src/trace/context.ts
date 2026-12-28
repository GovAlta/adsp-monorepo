import { AsyncLocalStorage } from 'async_hooks';
import type { Request } from 'express';
import { context as otelContext, isSpanContextValid, trace as otelTrace } from '@opentelemetry/api';
import type { SpanContext } from '@opentelemetry/api';

export const TRACE_PARENT_HEADER = 'traceparent';
// W3C Trace Context Level 2: the trace and server span of a response, in the traceparent format.
export const TRACE_RESPONSE_HEADER = 'traceresponse';

export const requestLogContext = new AsyncLocalStorage<{ request?: Request; traceId?: string }>();

export function getActiveSpanContext() {
  const span = otelTrace.getSpan(otelContext.active())?.spanContext();
  return span && isSpanContextValid(span) ? span : undefined;
}

export function formatTraceParent({ traceId, spanId, traceFlags }: SpanContext): string {
  return `00-${traceId}-${spanId}-${traceFlags.toString(16).padStart(2, '0')}`;
}

/**
 * Trace ID of the current request or job, for a caller or support to look the trace up by. Without a local span, it's
 * the trace ID of the request's incoming traceparent.
 */
export function getTraceId(): string | undefined {
  return getActiveSpanContext()?.traceId ?? requestLogContext.getStore()?.traceId;
}

export function getContextTrace(): { toString(): string } | null {
  const spanContext = getActiveSpanContext();
  if (!spanContext) {
    return null;
  }

  const traceparent = formatTraceParent(spanContext);

  return {
    toString: () => traceparent,
  };
}
