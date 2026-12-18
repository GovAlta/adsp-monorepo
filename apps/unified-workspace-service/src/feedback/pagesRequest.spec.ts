import { parsePagesRequest } from './pagesRequest';

const range = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const valid = { tenants: [{ id: 'urn:t1' }, { id: 'urn:t2', after: 'MjU=' }], query: range, top: 25 };

describe('parsePagesRequest', () => {
  it('accepts a valid request and keeps only the known query fields', () => {
    expect(parsePagesRequest({ ...valid, query: { ...range, site: 'https://a.example', extra: 'dropped' } })).toEqual({
      request: {
        tenants: [{ id: 'urn:t1' }, { id: 'urn:t2', after: 'MjU=' }],
        query: { ...range, site: 'https://a.example' },
        top: 25,
      },
    });
  });

  it('accepts a range of up to 366 days, so 12 months of custom dates fit', () => {
    const query = { occurredFrom: '2025-12-17T07:00:00.000Z', occurredTo: '2026-12-18T07:00:00.000Z' };

    expect(parsePagesRequest({ ...valid, query })).toHaveProperty('request');
  });

  it.each([
    ['no body', undefined],
    ['no tenants', { ...valid, tenants: [] }],
    ['101 tenants', { ...valid, tenants: Array.from({ length: 101 }, (_, i) => ({ id: `urn:t${i}` })) }],
    ['a tenant without an id', { ...valid, tenants: [{}] }],
    ['a cursor that is not text', { ...valid, tenants: [{ id: 'urn:t1', after: 5 }] }],
    ['top over 50', { ...valid, top: 51 }],
    ['top of 0', { ...valid, top: 0 }],
    ['no time range', { ...valid, query: {} }],
    [
      'an end before the start',
      { ...valid, query: { occurredFrom: range.occurredTo, occurredTo: range.occurredFrom } },
    ],
    [
      'more than 366 days',
      { ...valid, query: { occurredFrom: '2025-12-17T07:00:00.000Z', occurredTo: '2026-12-18T07:00:01.000Z' } },
    ],
    ['a site over 256 characters', { ...valid, query: { ...range, site: 'a'.repeat(257) } }],
    ['a site that is not text', { ...valid, query: { ...range, site: 7 } }],
  ])('rejects %s', (_case, body) => {
    expect(parsePagesRequest(body)).toEqual({ error: expect.any(String) });
  });
});
