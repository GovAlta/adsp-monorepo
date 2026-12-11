/**
 * Tenant usage metrics, by their Prometheus names, that tenants may query. These are the counters, gauges and
 * histograms services record for tenant usage reports; platform metrics (HTTP, benchmarks, caches, jobs) are left out
 * even though many carry adsp_tenant_id. Which metrics are shown to tenants is a product decision (CS-6054); override
 * the list with APPROVED_METRICS.
 */
export const DEFAULT_APPROVED_METRICS = [
  'adsp_event_events_issued_total',
  'adsp_event_submissions_failed_total',
  'adsp_file_uploads_total',
  'adsp_file_upload_bytes_total',
  'adsp_file_upload_failures_total',
  'adsp_file_downloads_total',
  'adsp_file_download_bytes_total',
  'adsp_file_deletions_total',
  'adsp_file_deletion_bytes_total',
  'adsp_file_stored_files',
  'adsp_file_stored_bytes',
  'adsp_form_forms_created_total',
  'adsp_form_submissions_total',
  'adsp_form_drafts_deleted_total',
  'adsp_form_drafts_outstanding',
  'adsp_notification_requested_total',
  'adsp_notification_sent_total',
  'adsp_notification_send_failures_total',
  'adsp_notification_processing_duration_seconds_bucket',
  'adsp_notification_processing_duration_seconds_count',
  'adsp_notification_processing_duration_seconds_sum',
  'adsp_notification_processing_duration_max_seconds',
  'adsp_pdf_generation_requested_total',
  'adsp_pdf_generation_completed_total',
  'adsp_pdf_generation_duration_seconds_bucket',
  'adsp_pdf_generation_duration_seconds_count',
  'adsp_pdf_generation_duration_seconds_sum',
  'adsp_pdf_generation_duration_max_seconds',
];

const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;

// The APPROVED_METRICS setting, or the built-in list when it's empty.
export function parseApprovedMetrics(setting: string): Set<string> {
  const names = setting
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const invalid = names.filter((name) => !METRIC_NAME.test(name));
  if (invalid.length > 0) {
    throw new Error(`APPROVED_METRICS has names that aren't Prometheus metric names: ${invalid.join(', ')}`);
  }
  return new Set(names.length > 0 ? names : DEFAULT_APPROVED_METRICS);
}
