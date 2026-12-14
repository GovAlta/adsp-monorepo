/**
 * Metrics, by their Prometheus names, that tenants may query: the counters, gauges and histograms services record for
 * tenant usage reports, the SDK's HTTP request metrics for the health of a tenant's own API calls, and the tenant
 * names. Other platform metrics (benchmarks, caches, jobs) are left out even though many carry adsp_tenant_id. Which
 * metrics are shown to tenants is a product decision (CS-6054); override the list with APPROVED_METRICS.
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
  'adsp_feedback_submissions_total',
  // Requests a tenant made to platform APIs, from the SDK; errors are 5xx responses.
  'http_server_request_count_total',
  'http_server_request_errors_total',
  'http_server_request_duration_milliseconds_bucket',
  'http_server_request_duration_milliseconds_count',
  'http_server_request_duration_milliseconds_sum',
  // One series per tenant with its name, from the tenant service, so dashboards can show names instead of ids.
  'adsp_tenant_info',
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
