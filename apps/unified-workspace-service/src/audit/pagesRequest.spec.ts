import { parsePagesRequest } from './pagesRequest';

const range = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const valid = { tenants: [{ id: 'urn:t1' }, { id: 'urn:t2' }], query: range, top: 25 };

describe('parsePagesRequest', () => {
  it('accepts a valid request with a cursor and keeps only the known query fields', () => {
    const result = parsePagesRequest({
      ...valid,
      after: 'cursor-2',
      query: { ...range, namespace: 'form-service', status: 'failure', severity: 'warning', extra: 'dropped' },
    });

    expect(result).toEqual({
      request: {
        tenantIds: ['urn:t1', 'urn:t2'],
        query: { ...range, namespace: 'form-service', status: 'failure', severity: 'warning' },
        top: 25,
        after: 'cursor-2',
      },
    });
  });

  it('accepts 1000 tenants', () => {
    const tenants = Array.from({ length: 1000 }, (_, i) => ({ id: `urn:t${i}` }));

    expect(parsePagesRequest({ ...valid, tenants })).toHaveProperty('request');
  });

  it('accepts a range of exactly 31 days', () => {
    const query = { occurredFrom: '2026-11-01T00:00:00.000Z', occurredTo: '2026-12-02T00:00:00.000Z' };

    expect(parsePagesRequest({ ...valid, query })).toHaveProperty('request');
  });

  it('passes the actions to leave out, and whose, through to audit-service', () => {
    const excludeActions = 'audit-service:events.list-all,audit-service:events.list';

    expect(
      parsePagesRequest({ ...valid, query: { ...range, excludeActions, excludeActionsBy: 'workspace-account' } }),
    ).toMatchObject({
      request: { query: { excludeActions, excludeActionsBy: 'workspace-account' } },
    });
  });

  it.each([
    ['no body', undefined],
    ['no tenants', { ...valid, tenants: [] }],
    ['1001 tenants', { ...valid, tenants: Array.from({ length: 1001 }, (_, i) => ({ id: `urn:t${i}` })) }],
    ['a tenant without an id', { ...valid, tenants: [{}] }],
    ['a cursor that is not text', { ...valid, after: 5 }],
    ['top over 50', { ...valid, top: 51 }],
    ['top of 0', { ...valid, top: 0 }],
    ['no time range', { ...valid, query: {} }],
    [
      'an end before the start',
      { ...valid, query: { occurredFrom: range.occurredTo, occurredTo: range.occurredFrom } },
    ],
    [
      'more than 31 days',
      { ...valid, query: { occurredFrom: '2026-11-01T00:00:00.000Z', occurredTo: '2026-12-02T00:00:01.000Z' } },
    ],
    ['an unknown status', { ...valid, query: { ...range, status: 'done' } }],
    ['an unknown severity', { ...valid, query: { ...range, severity: 'high' } }],
    ['an unknown category', { ...valid, query: { ...range, category: 'other' } }],
    ['an action over 256 characters', { ...valid, query: { ...range, action: 'a'.repeat(257) } }],
    ['actions to leave out over 256 characters', { ...valid, query: { ...range, excludeActions: 'a'.repeat(257) } }],
    ['an actor to leave out over 256 characters', { ...valid, query: { ...range, excludeActionsBy: 'a'.repeat(257) } }],
  ])('rejects %s', (_case, body) => {
    expect(parsePagesRequest(body)).toEqual({ error: expect.any(String) });
  });
});
