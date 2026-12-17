import type { AuditTimeRange, LogRow, LogSource } from '../auditLog/types';

export interface EventQuery extends AuditTimeRange {
  namespace?: string;
  name?: string;
  correlationId?: string;
}

export interface EventRow extends LogRow {
  namespace: string;
  name: string;
  correlationId?: string;
}

export type EventSource = LogSource<EventRow, EventQuery>;
