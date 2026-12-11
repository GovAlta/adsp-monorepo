import { tenantFetch } from './tokenHandler';
import { fetchPerTenant } from './tenantFetchAll';

jest.mock('./tokenHandler');

const tenants = [
  { id: 'urn:t1', name: 'Tenant One' },
  { id: 'urn:t2', name: 'Tenant Two' },
  { id: 'urn:t3', name: 'Tenant Three' },
];

describe('fetchPerTenant', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('aggregates results parsed from each tenant', async () => {
    jest
      .mocked(tenantFetch)
      .mockImplementation(
        async (tenantId: string) =>
          ({ ok: true, status: 200, json: async () => ({ id: tenantId }) }) as unknown as Response,
      );

    const { results, failures } = await fetchPerTenant(
      tenants,
      'notification-service',
      '/subscription/v1/types',
      async (res) => [(await res.json()).id],
    );

    expect(results).toEqual(['urn:t1', 'urn:t2', 'urn:t3']);
    expect(failures).toEqual([]);
  });

  test('treats a 404 as no results, not a failure', async () => {
    jest
      .mocked(tenantFetch)
      .mockResolvedValue({ ok: false, status: 404, json: async () => ({}) } as unknown as Response);

    const { results, failures } = await fetchPerTenant(tenants, 'notification-service', '/path', async () => [1]);

    expect(results).toEqual([]);
    expect(failures).toEqual([]);
  });

  test('treats a 401 as no results, not a failure', async () => {
    jest
      .mocked(tenantFetch)
      .mockResolvedValue({ ok: false, status: 401, json: async () => ({}) } as unknown as Response);

    const { results, failures } = await fetchPerTenant(tenants, 'notification-service', '/path', async () => [1]);

    expect(results).toEqual([]);
    expect(failures).toEqual([]);
  });

  test('treats a 403 as no results, not a failure', async () => {
    jest
      .mocked(tenantFetch)
      .mockResolvedValue({ ok: false, status: 403, json: async () => ({}) } as unknown as Response);

    const { results, failures } = await fetchPerTenant(tenants, 'notification-service', '/path', async () => [1]);

    expect(results).toEqual([]);
    expect(failures).toEqual([]);
  });

  test('treats any other non-OK status as a failure for that tenant', async () => {
    jest
      .mocked(tenantFetch)
      .mockImplementation(
        async (tenantId: string) =>
          ({
            ok: tenantId !== 'urn:t2',
            status: tenantId === 'urn:t2' ? 500 : 200,
            json: async () => ({}),
          }) as unknown as Response,
      );
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const { results, failures } = await fetchPerTenant(tenants, 'notification-service', '/path', async () => [1]);

    expect(results).toEqual([1, 1]);
    expect(failures).toEqual([{ tenantId: 'urn:t2', tenantName: 'Tenant Two', status: 500 }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Tenant Two'));
  });

  test('treats a thrown error as a failure for that tenant', async () => {
    jest.mocked(tenantFetch).mockImplementation(async (tenantId: string) => {
      if (tenantId === 'urn:t3') throw new Error('network down');
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const { results, failures } = await fetchPerTenant(tenants, 'notification-service', '/path', async () => [1]);

    expect(results).toEqual([1, 1]);
    expect(failures).toEqual([{ tenantId: 'urn:t3', tenantName: 'Tenant Three', status: 'error' }]);
  });
});
