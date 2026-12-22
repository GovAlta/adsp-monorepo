import { parseExportRequest } from './exportRequest';

const valid = {
  tenantId: 'urn:t1',
  occurredFrom: '2026-12-09T00:00:00.000Z',
  occurredTo: '2026-12-16T00:00:00.000Z',
  sites: ['https://a.example'],
  status: 'success',
  recordCount: 3,
};

describe('parseExportRequest', () => {
  it('accepts a request and normalizes its dates', () => {
    expect(parseExportRequest({ ...valid, occurredFrom: '2026-12-09' })).toEqual({
      request: { ...valid, occurredFrom: '2026-12-09T00:00:00.000Z' },
    });
  });

  it('treats missing sites as all sites and a missing count as unknown', () => {
    const rest = { ...valid } as Partial<typeof valid>;
    delete rest.sites;
    delete rest.recordCount;

    expect(parseExportRequest(rest)).toEqual({ request: { ...rest, sites: [] } });
  });

  it.each([
    ['no tenant', { ...valid, tenantId: '' }],
    ['more than one tenant', { ...valid, tenantId: ['urn:t1', 'urn:t2'] }],
    ['more than 12 months', { ...valid, occurredFrom: '2025-12-01T00:00:00.000Z' }],
    ['a start after the end', { ...valid, occurredFrom: valid.occurredTo, occurredTo: valid.occurredFrom }],
    ['a date that is not one', { ...valid, occurredTo: 'soon' }],
    ['sites that are not a list', { ...valid, sites: 'https://a.example' }],
    ['a site that is not text', { ...valid, sites: [1] }],
    ['too many sites', { ...valid, sites: Array.from({ length: 101 }, (_, n) => `https://${n}.example`) }],
    ['an unknown status', { ...valid, status: 'pending' }],
    ['a negative count', { ...valid, recordCount: -1 }],
    ['a count that is not whole', { ...valid, recordCount: 1.5 }],
  ])('refuses %s', (_case, body) => {
    expect(parseExportRequest(body)).toEqual({ error: expect.any(String) });
  });

  it('refuses no body', () => {
    expect(parseExportRequest(undefined)).toEqual({ error: expect.any(String) });
  });
});
