import { DEFAULT_APPROVED_METRICS, parseApprovedMetrics } from './approved';

describe('approved', () => {
  it('uses the built-in usage metrics without a setting', () => {
    expect(parseApprovedMetrics('')).toEqual(new Set(DEFAULT_APPROVED_METRICS));
  });

  it('leaves platform metrics out of the built-in list, even those with adsp_tenant_id', () => {
    const platform = DEFAULT_APPROVED_METRICS.filter((name) =>
      /^(http_server_|adsp_benchmark_|adsp_cache_|adsp_job_|platform_)/.test(name),
    );

    expect(platform).toEqual([]);
  });

  it('uses the names in the setting instead', () => {
    expect(parseApprovedMetrics(' adsp_form_submissions_total, adsp_file_uploads_total ')).toEqual(
      new Set(['adsp_form_submissions_total', 'adsp_file_uploads_total']),
    );
  });

  it('refuses a setting with something other than metric names', () => {
    expect(() => parseApprovedMetrics('adsp_form_submissions_total,adsp_.*')).toThrow(/adsp_\.\*/);
  });
});
