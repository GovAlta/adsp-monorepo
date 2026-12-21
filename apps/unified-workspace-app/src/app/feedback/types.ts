import type { AuditTimeRange, LogRow, LogSource } from '../auditLog/types';

export interface FeedbackQuery extends AuditTimeRange {
  site?: string;
}

export interface FeedbackRow extends LogRow {
  site: string;
  view: string;
  rating: string;
  ratingValue: number;
  comment: string;
  technicalIssue: string;
}

export type FeedbackSource = LogSource<FeedbackRow, FeedbackQuery>;
