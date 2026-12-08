import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace-base';

// Pre-stable and stable semantic convention names for the database statement.
const STATEMENT_ATTRIBUTES = ['db.statement', 'db.query.text'];

/**
 * Span processor that removes database statements before spans are exported.
 *
 * Statements can carry tenant data, including personal information. The PostgreSQL
 * instrumentation has no option to leave them out, and removing them here also covers any
 * instrumentation added later. The operation, collection and table attributes stay on the span.
 */
export class StatementRedactionSpanProcessor implements SpanProcessor {
  onStart(): void {
    // Statements are only removed once the span is complete.
  }

  onEnding(span: Span): void {
    for (const key of STATEMENT_ATTRIBUTES) {
      delete span.attributes[key];
    }
  }

  onEnd(): void {
    // Removal happens in onEnding, while the span is still writable.
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
