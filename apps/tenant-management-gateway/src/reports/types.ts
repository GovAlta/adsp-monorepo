export type ReportSectionId = 'summary' | 'trends' | 'topResources' | 'insights' | 'apiDrilldown';

export interface ReportPeriod {
  from: string;
  to: string;
}

export interface ReportSectionResponse<T = unknown> {
  serviceId: string;
  sectionId: ReportSectionId;
  period: ReportPeriod;
  data: T | null;
}

export interface ReportHandlerContext {
  serviceId: string;
  sectionId: ReportSectionId;
  period: ReportPeriod;
  token: string;
}

export type ReportHandler = (context: ReportHandlerContext) => Promise<unknown | null>;

export type ReportCatalog = Record<string, Partial<Record<ReportSectionId, ReportHandler>>>;

export interface MetricIntervalValue {
  interval: string;
  sum?: string | number;
  avg?: string | number;
  min?: string | number;
  max?: string | number;
  count?: string | number;
}

export interface MetricResult {
  name: string;
  values: MetricIntervalValue[];
}

/** A value's metrics keyed by metric name, as value-service returns them. */
export type ValueMetrics = Record<string, MetricResult>;

/**
 * One row of a `topResources` section, e.g. an agent or a template. The section's data is an array of these, most
 * used first, so a period without usage is an empty array. `values` keys are named by the service (e.g. `tokens`,
 * `calls`) and match the columns of its TMW descriptor.
 */
export interface TopResource {
  id: string;
  label: string;
  values: Record<string, number>;
}
