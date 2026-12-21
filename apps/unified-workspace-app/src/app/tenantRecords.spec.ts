import { renderHook } from '@testing-library/react';
import {
  FEEDBACK_READER_ROLE,
  FORM_ADMIN_ROLE,
  fetchTenantFormDefinitions,
  fetchWorkspaceFormDefinitions,
  readFormDefinitions,
  useReaderTenants,
} from './tenantRecords';
import { useTenantConnections } from './TenantConnectionsContext';
import { tenantFetch } from './tokenHandler';
import { useApi } from './useApi';

jest.mock('./tokenHandler', () => ({ tenantFetch: jest.fn() }));
jest.mock('./useApi', () => ({ useApi: jest.fn() }));
jest.mock('./TenantConnectionsContext', () => ({ useTenantConnections: jest.fn() }));

const alpha = { id: 'urn:t1', name: 'Alpha', realm: 'alpha', roles: [FEEDBACK_READER_ROLE, FORM_ADMIN_ROLE] };
const beta = { id: 'urn:t2', name: 'Beta', realm: 'beta', roles: [FORM_ADMIN_ROLE] };
const gamma = { id: 'urn:t3', name: 'Gamma', realm: 'gamma', roles: null };

const respond = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);

describe('useReaderTenants', () => {
  const connections = (states: Record<string, string>) =>
    jest.mocked(useTenantConnections).mockReturnValue({ states } as ReturnType<typeof useTenantConnections>);

  beforeEach(() => {
    jest.mocked(useApi).mockReturnValue({
      data: { tenants: [alpha, beta, gamma] },
      loading: false,
      error: null,
      reload: jest.fn(),
    });
  });

  it('lists only the tenants where the user holds the role', () => {
    connections({ [alpha.id]: 'connected', [beta.id]: 'connected' });

    const { result } = renderHook(() => useReaderTenants(FEEDBACK_READER_ROLE, true));

    expect(result.current.tenants.map((t) => t.realm)).toEqual(['alpha']);
  });

  it('reads only the tenants that are connected, and waits for the rest', () => {
    connections({ [alpha.id]: 'connecting', [beta.id]: 'connected' });

    const { result } = renderHook(() => useReaderTenants(FORM_ADMIN_ROLE, true));

    expect(result.current.connected.map((t) => t.realm)).toEqual(['beta']);
    expect(result.current.loading).toBe(true);
  });

  it('reports the missing role when no tenant has it', () => {
    connections({});

    const { result } = renderHook(() => useReaderTenants('urn:ads:platform:value-service:value-reader', true));

    expect(result.current.missingRole).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('does nothing for an admin', () => {
    connections({});

    renderHook(() => useReaderTenants(FEEDBACK_READER_ROLE, false));

    expect(useApi).toHaveBeenCalledWith(null);
  });
});

describe('reading a tenant with its own token', () => {
  beforeEach(() => jest.mocked(tenantFetch).mockReset());

  it('maps form definitions to rows with the tenant they belong to', async () => {
    jest
      .mocked(tenantFetch)
      .mockReturnValue(
        respond({
          results: [
            {
              id: 'intake',
              name: 'Intake',
              description: 'Collects intake.',
              created: '2026-11-18T16:20:00.000Z',
              submissionCount: 3,
              applicantRoles: ['urn:ads:platform:form-service:form-applicant'],
            },
          ],
        }),
      );

    const { definitions } = await fetchTenantFormDefinitions([beta]);

    expect(definitions).toEqual([
      {
        id: 'intake',
        name: 'Intake',
        description: 'Collects intake.',
        tenantName: 'Beta',
        tenantRealm: 'beta',
        submissionCount: 3,
        lastUpdated: '2026-11-18T16:20:00.000Z',
        access: 'signed-in',
        applicantRoles: ['urn:ads:platform:form-service:form-applicant'],
      },
    ]);
    expect(tenantFetch).toHaveBeenCalledWith(beta.id, 'form-service', '/form/v1/definitions?top=100');
  });

  it.each([
    ['anonymous', { anonymousApply: true }],
    ['restricted', { registration: { enabled: true } }],
    ['signed-in', { registration: { enabled: false } }],
    ['signed-in', {}],
  ])('reports a %s form for %j', async (access, settings) => {
    jest.mocked(tenantFetch).mockReturnValue(respond({ results: [{ id: 'intake', name: 'Intake', ...settings }] }));

    const { definitions } = await fetchTenantFormDefinitions([beta]);

    expect(definitions[0].access).toBe(access);
    expect(definitions[0].lastUpdated).toBeNull();
  });

  it('reads every page of a tenant with many definitions', async () => {
    jest
      .mocked(tenantFetch)
      .mockReturnValueOnce(respond({ results: [{ id: 'a', name: 'A' }], page: { next: 'MTAw' } }))
      .mockReturnValueOnce(respond({ results: [{ id: 'b', name: 'B' }], page: { next: 'MjAw' } }))
      .mockReturnValueOnce(respond({ results: [{ id: 'c', name: 'C' }], page: {} }));

    const { definitions, failures } = await fetchTenantFormDefinitions([beta]);

    expect(definitions.map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(failures).toEqual([]);
    expect(tenantFetch).toHaveBeenNthCalledWith(2, beta.id, 'form-service', '/form/v1/definitions?top=100&after=MTAw');
    expect(tenantFetch).toHaveBeenNthCalledWith(3, beta.id, 'form-service', '/form/v1/definitions?top=100&after=MjAw');
  });

  it('reports the tenant as failed when a later page cannot be read', async () => {
    jest
      .mocked(tenantFetch)
      .mockReturnValueOnce(respond({ results: [{ id: 'a', name: 'A' }], page: { next: 'MTAw' } }))
      .mockReturnValueOnce(respond({}, 502));

    const { definitions, failures } = await fetchTenantFormDefinitions([beta]);

    expect(definitions).toEqual([]);
    expect(failures).toEqual([{ tenantId: beta.id, tenantName: 'Beta', status: 'error' }]);
  });

  it('leaves the submission count unknown when form-service does not return one', async () => {
    jest.mocked(tenantFetch).mockReturnValue(respond({ results: [{ id: 'intake', name: 'Intake' }] }));

    const { definitions } = await fetchTenantFormDefinitions([beta]);

    expect(definitions[0].submissionCount).toBeNull();
  });

  it('falls back to the definition ID when it has no name', async () => {
    jest.mocked(tenantFetch).mockReturnValue(respond({ results: [{ id: 'intake', submissionCount: 0 }] }));

    const { definitions } = await fetchTenantFormDefinitions([beta]);

    expect(definitions[0].name).toBe('intake');
  });

  it('reports the tenants whose definitions could not be read, and keeps the rest', async () => {
    jest
      .mocked(tenantFetch)
      .mockReturnValueOnce(respond({}, 500))
      .mockReturnValueOnce(respond({ results: [{ id: 'intake', name: 'Intake', submissionCount: 1 }] }));

    const { definitions, failures } = await fetchTenantFormDefinitions([alpha, beta]);

    expect(definitions.map((d) => d.tenantName)).toEqual(['Beta']);
    expect(failures).toEqual([{ tenantId: alpha.id, tenantName: 'Alpha', status: 500 }]);
  });
});

describe('reading a tenant through the workspace service', () => {
  const definition = {
    id: 'intake',
    name: 'Intake',
    description: '',
    tenantName: 'Alpha',
    tenantRealm: 'alpha',
    submissionCount: 2,
    lastUpdated: null,
    access: 'signed-in' as const,
    applicantRoles: [],
  };

  it('returns the definitions of the tenant', async () => {
    global.fetch = jest.fn().mockReturnValue(respond({ definitions: [definition] })) as unknown as typeof fetch;

    await expect(fetchWorkspaceFormDefinitions(alpha)).resolves.toEqual({ definitions: [definition], failures: [] });
    expect(global.fetch).toHaveBeenCalledWith('/api/form-statistics?tenantRealm=alpha');
  });

  it('fills in the names a definition lacks, so the table can sort it', async () => {
    global.fetch = jest
      .fn()
      .mockReturnValue(respond({ definitions: [{ id: 'intake' }] })) as unknown as typeof fetch;

    const { definitions } = await fetchWorkspaceFormDefinitions(alpha);

    expect(definitions).toEqual([
      expect.objectContaining({ id: 'intake', name: 'intake', tenantName: 'Alpha', tenantRealm: 'alpha' }),
    ]);
  });

  it('reports the tenant as failed when its definitions could not be read', async () => {
    global.fetch = jest.fn().mockReturnValue(respond({}, 502)) as unknown as typeof fetch;

    await expect(fetchWorkspaceFormDefinitions(alpha)).resolves.toEqual({
      definitions: [],
      failures: [{ tenantId: alpha.id, tenantName: 'Alpha', status: 502 }],
    });
  });

  it('reports the tenant as failed when the request cannot be made', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;

    await expect(fetchWorkspaceFormDefinitions(alpha)).resolves.toEqual({
      definitions: [],
      failures: [{ tenantId: alpha.id, tenantName: 'Alpha', status: 'error' }],
    });
  });

  it.each([
    [401, 'Your session has expired. Sign out and sign in again to continue.'],
    [403, 'Platform admin role required.'],
  ])('fails for the whole page on a %s, with the message of the refusal', async (status, message) => {
    global.fetch = jest
      .fn()
      .mockReturnValue(
        Promise.resolve({ ok: false, status, json: async () => ({ error: 'Platform admin role required.' }) }),
      ) as unknown as typeof fetch;

    await expect(fetchWorkspaceFormDefinitions(alpha)).rejects.toThrow(message);
  });
});

describe('readFormDefinitions', () => {
  const tenants = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'].map((id) => ({
    id,
    name: id,
    realm: id,
    roles: [],
  }));
  const batchOf = (tenantName: string) => ({ definitions: [], failures: [{ tenantId: tenantName, tenantName, status: 500 as const }] });

  it('hands over each tenant as soon as it has been read', async () => {
    const received: string[] = [];

    await readFormDefinitions(
      tenants.slice(0, 2),
      async (tenant) => batchOf(tenant.name),
      (batch) => received.push(batch.failures[0].tenantName),
    );

    expect(received.sort()).toEqual(['t1', 't2']);
  });

  it('reads at most six tenants at a time', async () => {
    let running = 0;
    let peak = 0;

    await readFormDefinitions(
      tenants,
      async (tenant) => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return batchOf(tenant.name);
      },
      jest.fn(),
    );

    expect(peak).toBe(6);
  });

  it('shows a fast tenant before a slow one has finished', async () => {
    const received: string[] = [];
    let finishSlow: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (finishSlow = resolve));

    const reading = readFormDefinitions(
      tenants.slice(0, 2),
      async (tenant) => {
        if (tenant.name === 't1') await slow;
        return batchOf(tenant.name);
      },
      (batch) => received.push(batch.failures[0].tenantName),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(received).toEqual(['t2']);
    finishSlow();
    await reading;
    expect(received).toEqual(['t2', 't1']);
  });

  it('reads nothing for no tenants', async () => {
    const onBatch = jest.fn();

    await readFormDefinitions([], jest.fn(), onBatch);

    expect(onBatch).not.toHaveBeenCalled();
  });

  it('fails when a tenant read fails outright', async () => {
    await expect(
      readFormDefinitions(
        tenants.slice(0, 1),
        async () => {
          throw new Error('Platform admin role required.');
        },
        jest.fn(),
      ),
    ).rejects.toThrow('Platform admin role required.');
  });
});
