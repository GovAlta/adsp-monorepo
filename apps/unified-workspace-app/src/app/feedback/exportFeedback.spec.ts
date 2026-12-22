import { apiFetch } from '../tokenHandler';
import {
  collectFeedback,
  EXPORT_PAGE_SIZE,
  FeedbackExportError,
  MAX_EXPORT_ROWS,
  recordFeedbackExport,
} from './exportFeedback';
import type { FeedbackRow, FeedbackSource } from './types';

jest.mock('../tokenHandler');

const tenant = { id: 'urn:t1', name: 'Alpha' };
const range = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const rowOf = (n: number): FeedbackRow => ({
  id: `:${n}`,
  tenantId: tenant.id,
  occurredAt: '2026-12-15T10:00:00.000Z',
  site: 'https://a.example',
  view: '/apply',
  rating: 'good',
  ratingValue: 4,
  comment: `Comment ${n}`,
  technicalIssue: '',
});

describe('collectFeedback', () => {
  it('reads every page of the tenant without a site filter when no site is chosen', async () => {
    const source: FeedbackSource = jest
      .fn()
      .mockResolvedValueOnce([{ tenantId: tenant.id, status: 'ok', rows: [rowOf(1)], next: 'MQ==' }])
      .mockResolvedValueOnce([{ tenantId: tenant.id, status: 'ok', rows: [rowOf(2)] }]);
    const onProgress = jest.fn();

    const result = await collectFeedback({ source, tenant, sites: [], range, onProgress });

    expect(result).toEqual({ rows: [rowOf(1), rowOf(2)], truncated: false });
    expect(source).toHaveBeenNthCalledWith(
      1,
      [{ tenant, after: undefined }],
      { ...range, site: undefined },
      EXPORT_PAGE_SIZE,
      undefined,
    );
    expect(source).toHaveBeenNthCalledWith(
      2,
      [{ tenant, after: 'MQ==' }],
      { ...range, site: undefined },
      EXPORT_PAGE_SIZE,
      undefined,
    );
    expect(onProgress).toHaveBeenLastCalledWith(2);
  });

  it('reads each chosen site in turn', async () => {
    const source: FeedbackSource = jest
      .fn()
      .mockResolvedValueOnce([{ tenantId: tenant.id, status: 'ok', rows: [rowOf(1)] }])
      .mockResolvedValueOnce([{ tenantId: tenant.id, status: 'ok', rows: [rowOf(2)] }]);

    const result = await collectFeedback({ source, tenant, sites: ['https://a.example', 'https://b.example'], range });

    expect(result.rows).toHaveLength(2);
    expect(jest.mocked(source).mock.calls.map(([, query]) => query.site)).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('fails when a page cannot be read, rather than exporting a partial file', async () => {
    const source: FeedbackSource = jest.fn().mockResolvedValue([{ tenantId: tenant.id, status: 'error' }]);

    await expect(collectFeedback({ source, tenant, sites: [], range })).rejects.toBeInstanceOf(FeedbackExportError);
  });

  it('stops at the row limit and says the export was cut short', async () => {
    const rows = Array.from({ length: MAX_EXPORT_ROWS }, (_, n) => rowOf(n));
    const source: FeedbackSource = jest
      .fn()
      .mockResolvedValue([{ tenantId: tenant.id, status: 'ok', rows, next: 'MQ==' }]);

    const result = await collectFeedback({ source, tenant, sites: [], range });

    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(MAX_EXPORT_ROWS);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('refuses to read without a tenant', async () => {
    const source: FeedbackSource = jest.fn();

    await expect(collectFeedback({ source, tenant: { id: '', name: '' }, sites: [], range })).rejects.toBeInstanceOf(
      FeedbackExportError,
    );
    expect(source).not.toHaveBeenCalled();
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const source: FeedbackSource = jest.fn();

    await expect(
      collectFeedback({ source, tenant, sites: [], range, signal: controller.signal }),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(source).not.toHaveBeenCalled();
  });
});

describe('recordFeedbackExport', () => {
  beforeEach(() => jest.resetAllMocks());

  it('tells the workspace service what was exported', async () => {
    await recordFeedbackExport({
      tenantId: tenant.id,
      range,
      sites: ['https://a.example'],
      status: 'success',
      recordCount: 3,
    });

    expect(apiFetch).toHaveBeenCalledWith('/api/feedback-exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: tenant.id,
        ...range,
        sites: ['https://a.example'],
        status: 'success',
        recordCount: 3,
      }),
    });
  });

  it('never fails the export when it cannot be recorded', async () => {
    jest.mocked(apiFetch).mockRejectedValue(new Error('offline'));

    await expect(
      recordFeedbackExport({ tenantId: tenant.id, range, sites: [], status: 'failure' }),
    ).resolves.toBeUndefined();
  });
});
