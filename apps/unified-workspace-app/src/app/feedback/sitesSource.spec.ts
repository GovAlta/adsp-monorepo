import { bySite, siteTenant } from './sitesSource';
import type { FeedbackRow, FeedbackSource } from './types';

const tenant = { id: 'urn:t1', name: 'Alpha' };
const query = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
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

describe('bySite', () => {
  it('reads the tenant filtered to the site named by each request, and answers under the same name', async () => {
    const source: FeedbackSource = jest
      .fn()
      .mockImplementation(async ([{ tenant: read }]) => [
        { tenantId: read.id, status: 'ok', rows: [rowOf(1)], next: 'MQ==' },
      ]);
    const pseudo = siteTenant(tenant, 'https://a.example');

    const pages = await bySite(source)([{ tenant: pseudo, after: 'MA==' }], query, 25);

    expect(source).toHaveBeenCalledWith(
      [{ tenant, after: 'MA==' }],
      { ...query, site: 'https://a.example' },
      25,
      undefined,
    );
    expect(pages).toEqual([
      {
        tenantId: pseudo.id,
        status: 'ok',
        rows: [{ ...rowOf(1), id: 'https://a.example|:1' }],
        next: 'MQ==',
      },
    ]);
  });

  it('keeps rows of different sites apart even when their positions on a page are the same', async () => {
    const source: FeedbackSource = jest
      .fn()
      .mockImplementation(async ([{ tenant: read }]) => [{ tenantId: read.id, status: 'ok', rows: [rowOf(0)] }]);

    const pages = await bySite(source)(
      [{ tenant: siteTenant(tenant, 'https://a.example') }, { tenant: siteTenant(tenant, 'https://b.example') }],
      query,
      25,
    );

    const ids = pages.flatMap((page) => (page.status === 'ok' ? page.rows.map((row) => row.id) : []));
    expect(new Set(ids).size).toBe(2);
  });

  it('reports a site that could not be read as failed, without failing the others', async () => {
    const source: FeedbackSource = jest
      .fn()
      .mockImplementation(async (_requests, { site }) => [
        site === 'https://a.example'
          ? { tenantId: tenant.id, status: 'error' }
          : { tenantId: tenant.id, status: 'ok', rows: [] },
      ]);
    const a = siteTenant(tenant, 'https://a.example');
    const b = siteTenant(tenant, 'https://b.example');

    const pages = await bySite(source)([{ tenant: a }, { tenant: b }], query, 25);

    expect(pages).toEqual([
      { tenantId: a.id, status: 'error' },
      { tenantId: b.id, status: 'ok', rows: [], next: undefined },
    ]);
  });
});
