import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DAY_START_UTC_HOURS = 6;
export const RULE_FILE_KEY = 'tenant-usage-rollups.yml';
export const TEMPLATE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../.openshift/observability/observability-stack.yml',
);

const COUNTER = 'counter';
const GAUGE = 'gauge';
const MAX_GAUGE = 'max';
const HISTOGRAM = 'histogram';

export const SERVICES = [
  {
    service: 'event-service',
    metrics: [
      { name: 'adsp_event_events_issued_total', kind: COUNTER, labels: ['event_class', 'event_type'] },
      { name: 'adsp_event_submissions_failed_total', kind: COUNTER, labels: ['reason'] },
    ],
  },
  {
    service: 'file-service',
    metrics: [
      { name: 'adsp_file_uploads_total', kind: COUNTER, labels: ['file_type_id', 'source'] },
      { name: 'adsp_file_upload_bytes_total', kind: COUNTER, labels: ['file_type_id', 'source'] },
      { name: 'adsp_file_upload_failures_total', kind: COUNTER, labels: ['file_type_id', 'reason'] },
      { name: 'adsp_file_downloads_total', kind: COUNTER, labels: ['file_type_id'] },
      { name: 'adsp_file_download_bytes_total', kind: COUNTER, labels: ['file_type_id'] },
      { name: 'adsp_file_deletions_total', kind: COUNTER, labels: ['file_type_id', 'reason'] },
      { name: 'adsp_file_deletion_bytes_total', kind: COUNTER, labels: ['file_type_id', 'reason'] },
      { name: 'adsp_file_stored_files', kind: GAUGE, labels: ['file_type_id'] },
      { name: 'adsp_file_stored_bytes', kind: GAUGE, labels: ['file_type_id'] },
    ],
  },
  {
    service: 'form-service',
    metrics: [
      {
        name: 'adsp_form_forms_created_total',
        kind: COUNTER,
        labels: ['applicant', 'definition_id', 'submitted_on_create'],
      },
      { name: 'adsp_form_submissions_total', kind: COUNTER, labels: ['applicant', 'definition_id'] },
      { name: 'adsp_form_drafts_deleted_total', kind: COUNTER, labels: ['applicant', 'reason'] },
      { name: 'adsp_form_drafts_outstanding', kind: GAUGE, labels: ['applicant', 'state'] },
    ],
  },
  {
    service: 'notification-service',
    metrics: [
      { name: 'adsp_notification_requested_total', kind: COUNTER, labels: ['channel', 'notification_type_id'] },
      { name: 'adsp_notification_sent_total', kind: COUNTER, labels: ['channel', 'notification_type_id'] },
      {
        name: 'adsp_notification_send_failures_total',
        kind: COUNTER,
        labels: ['channel', 'notification_type_id', 'terminal'],
      },
      { name: 'adsp_notification_processing_duration_seconds', kind: HISTOGRAM, labels: ['channel'] },
      { name: 'adsp_notification_processing_duration_max_seconds', kind: MAX_GAUGE, labels: ['channel'] },
    ],
  },
  {
    service: 'pdf-service',
    metrics: [
      { name: 'adsp_pdf_generation_requested_total', kind: COUNTER, labels: ['template_id'] },
      { name: 'adsp_pdf_generation_completed_total', kind: COUNTER, labels: ['template_id', 'outcome'] },
      { name: 'adsp_pdf_generation_duration_seconds', kind: HISTOGRAM, labels: ['outcome'] },
      { name: 'adsp_pdf_generation_duration_max_seconds', kind: MAX_GAUGE, labels: ['outcome'] },
    ],
  },
];

export const PERIODS = [
  {
    suffix: '1h',
    group: 'tenant-usage-hourly',
    interval: '5m',
    range: '1h',
    windowOffset: '',
    beforeOffset: '1h',
    subqueryOffset: '',
  },
  {
    suffix: '1d',
    group: 'tenant-usage-daily',
    interval: '15m',
    range: '1d',
    windowOffset: `-${DAY_START_UTC_HOURS}h`,
    beforeOffset: `${24 - DAY_START_UTC_HOURS}h`,
    subqueryOffset: `${DAY_START_UTC_HOURS}h`,
  },
];

const QUERY_OFFSET = '1m';

const offset = (value) => (value ? ` offset ${value}` : '');

function indent(text, spaces) {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');
}

function selector(name, service) {
  return `${name}{service_name="${service}"}`;
}

function by(metric) {
  return ['adsp_tenant_id', 'service_name', ...metric.labels].join(', ');
}

function counterDelta(series, labels, period) {
  const last = `max without (instance) (last_over_time(${series}[${period.range}]${offset(period.windowOffset)}))`;
  const before = `max without (instance) (last_over_time(${series}[5m]${offset(period.beforeOffset)}))`;
  return [
    `sum by (${labels}) (`,
    '  (',
    '    (',
    `      ${last}`,
    `      - (${before} or ${last} * 0)`,
    '    ) >= 0',
    '  )',
    `  or ${last}`,
    ')',
  ].join('\n');
}

function endValue(series, labels, period) {
  return `max by (${labels}) (last_over_time(${series}[5m]${offset(period.windowOffset)}))`;
}

function periodMax(series, labels, period) {
  return `max by (${labels}) (max_over_time(${series}[${period.range}]${offset(period.windowOffset)}))`;
}

function lastCompleted(inner, period) {
  return [
    'last_over_time(',
    '  (',
    indent(inner, 4),
    `  )[${period.range}:${period.range}]${offset(period.subqueryOffset)}`,
    ')',
  ].join('\n');
}

function rollups(service, metric, period) {
  const series = (name) => selector(name, service);
  const labels = by(metric);
  switch (metric.kind) {
    case COUNTER:
      return [[metric.name, 'delta', counterDelta(series(metric.name), labels, period)]];
    case HISTOGRAM:
      return ['_sum', '_count'].map((suffix) => [
        `${metric.name}${suffix}`,
        'delta',
        counterDelta(series(`${metric.name}${suffix}`), labels, period),
      ]);
    case GAUGE:
      return [[metric.name, 'last', endValue(series(metric.name), labels, period)]];
    case MAX_GAUGE:
      return [[metric.name, 'max', periodMax(series(metric.name), labels, period)]];
    default:
      throw new Error(`Unknown metric kind ${metric.kind}`);
  }
}

function availability(period) {
  const names = SERVICES.flatMap(({ metrics }) =>
    metrics.map(({ name, kind }) => (kind === HISTOGRAM ? `${name}_count` : name)),
  );
  const services = SERVICES.map(({ service }) => service);
  const series = `{__name__=~"${names.join('|')}", service_name=~"${services.join('|')}"}`;
  const inner = `clamp_max(count by (service_name) (last_over_time(${series}[${period.range}]${offset(
    period.windowOffset,
  )})), 1)`;
  return lastCompleted(inner, period);
}

export function rollupGroups() {
  return PERIODS.map((period) => ({
    name: period.group,
    interval: period.interval,
    query_offset: QUERY_OFFSET,
    rules: [
      ...SERVICES.flatMap(({ service, metrics }) =>
        metrics.flatMap((metric) =>
          rollups(service, metric, period).map(([name, operation, inner]) => ({
            record: `tenant:${name}:${operation}${period.suffix}`,
            expr: lastCompleted(inner, period),
          })),
        ),
      ),
      { record: `service:adsp_tenant_usage:available${period.suffix}`, expr: availability(period) },
    ],
  }));
}

export function renderRules() {
  const lines = ['groups:'];
  for (const group of rollupGroups()) {
    lines.push(
      `  - name: ${group.name}`,
      `    interval: ${group.interval}`,
      `    query_offset: ${group.query_offset}`,
      '    rules:',
    );
    for (const rule of group.rules) {
      lines.push(`      - record: ${rule.record}`, '        expr: |', indent(rule.expr, 10));
    }
  }
  return `${lines.join('\n')}\n`;
}

const BLOCK_INDENT = 8;

export function embedRules(template, rules = renderRules()) {
  const eol = template.includes('\r\n') ? '\r\n' : '\n';
  const lines = template.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `      ${RULE_FILE_KEY}: |`);
  if (start < 0) {
    throw new Error(`${RULE_FILE_KEY} is not in the template's prometheus ConfigMap`);
  }
  let end = start + 1;
  while (end < lines.length && (lines[end] === '' || /^ {8}/.test(lines[end]))) {
    end++;
  }
  while (end > start + 1 && lines[end - 1] === '') {
    end--;
  }
  const block = indent(rules.trimEnd(), BLOCK_INDENT).split('\n');
  return [...lines.slice(0, start + 1), ...block, ...lines.slice(end)].join(eol);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  const updated = embedRules(template);
  if (process.argv.includes('--write')) {
    writeFileSync(TEMPLATE_PATH, updated);
    console.log(`Wrote ${RULE_FILE_KEY} into ${TEMPLATE_PATH}`);
  } else if (process.argv.includes('--print')) {
    process.stdout.write(renderRules());
  } else if (updated !== template) {
    console.error(`${RULE_FILE_KEY} in ${TEMPLATE_PATH} is out of date; run node ${process.argv[1]} --write`);
    process.exit(1);
  } else {
    console.log(`${RULE_FILE_KEY} is up to date`);
  }
}
