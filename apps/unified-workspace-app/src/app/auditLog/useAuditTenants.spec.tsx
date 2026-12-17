import { act, renderHook, waitFor } from '@testing-library/react';
import { getTokenHandlerSession } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { adminCatalog, adminSource, tenantTokenCatalog, tenantTokenSource } from './sources';
import { AUDIT_READER_ROLE } from './types';
import { useAuditTenants } from './useAuditTenants';
import type { AuditTenantList } from './useAuditTenants';

jest.mock('../useApi');
jest.mock('../tokenHandler');
jest.mock('../TenantConnectionsContext');

const admin = { platformRole: 'admin' } as SessionResponse;
const operator = { platformRole: 'operator' } as SessionResponse;
const listed = [
  { id: 'urn:t2', name: 'Beta', status: 'active' },
  { id: 'urn:t1', name: 'Alpha', status: 'active' },
  { id: 'urn:t3', name: 'Gamma', status: 'inactive' },
];
const tenantList = (overrides: Partial<AuditTenantList> = {}): AuditTenantList => ({
  data: { tenants: listed },
  loading: false,
  error: null,
  reload: jest.fn(),
  ...overrides,
});

function given(
  states: Record<string, 'connecting' | 'connected'>,
  sessionTenants: Array<{ tenantId: string; roles: string[] }>,
) {
  jest.mocked(useTenantConnections).mockReturnValue({ states, ready: true, connect: jest.fn(), connectAll: jest.fn() });
  jest.mocked(getTokenHandlerSession).mockResolvedValue({ tenants: sessionTenants });
}

describe('useAuditTenants', () => {
  beforeEach(() => jest.resetAllMocks());

  it('uses the tenant list it is given and fetches none of its own', () => {
    given({}, []);

    renderHook(() => useAuditTenants(admin, tenantList()));

    expect(useApi).not.toHaveBeenCalled();
  });

  it('gives a platform admin every active tenant, by name, through the workspace service', () => {
    given({}, []);

    const { result } = renderHook(() => useAuditTenants(admin, tenantList()));

    expect(result.current.tenants).toEqual([
      { id: 'urn:t1', name: 'Alpha' },
      { id: 'urn:t2', name: 'Beta' },
    ]);
    expect(result.current.source).toBe(adminSource);
    expect(result.current.catalog).toBe(adminCatalog);
    expect(getTokenHandlerSession).not.toHaveBeenCalled();
  });

  it("reads only an admin's own readable tenants, with their tenant tokens, when asked for own tenants", async () => {
    given({ 'urn:t1': 'connected' }, [{ tenantId: 'urn:t1', roles: [AUDIT_READER_ROLE] }]);

    const { result } = renderHook(() => useAuditTenants(admin, tenantList(), { ownTenantsOnly: true }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tenants).toEqual([{ id: 'urn:t1', name: 'Alpha' }]);
    expect(result.current.source).toBe(tenantTokenSource);
  });

  it('gives everyone else only the tenants where their token holds audit-reader', async () => {
    given({ 'urn:t1': 'connected', 'urn:t2': 'connected' }, [
      { tenantId: 'core', roles: [AUDIT_READER_ROLE] },
      { tenantId: 'urn:t1', roles: [AUDIT_READER_ROLE] },
      { tenantId: 'urn:t2', roles: ['urn:ads:platform:tenant-service:tenant-admin'] },
    ]);

    const { result } = renderHook(() => useAuditTenants(operator, tenantList()));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tenants).toEqual([{ id: 'urn:t1', name: 'Alpha' }]);
    expect(result.current.source).toBe(tenantTokenSource);
    expect(result.current.catalog).toBe(tenantTokenCatalog);
  });

  it('adds a tenant that finishes connecting after the page opened', async () => {
    given({ 'urn:t1': 'connected', 'urn:t2': 'connecting' }, [{ tenantId: 'urn:t1', roles: [AUDIT_READER_ROLE] }]);
    const list = tenantList();
    const { result, rerender } = renderHook(() => useAuditTenants(operator, list));
    await waitFor(() => expect(result.current.tenants).toHaveLength(1));

    given({ 'urn:t1': 'connected', 'urn:t2': 'connected' }, [
      { tenantId: 'urn:t1', roles: [AUDIT_READER_ROLE] },
      { tenantId: 'urn:t2', roles: [AUDIT_READER_ROLE] },
    ]);
    rerender();

    await waitFor(() => expect(result.current.tenants.map((t) => t.id)).toEqual(['urn:t1', 'urn:t2']));
  });

  it('keeps loading while no tenant is readable yet and some are still connecting', async () => {
    given({ 'urn:t1': 'connecting' }, []);

    const { result } = renderHook(() => useAuditTenants(operator, tenantList()));

    await waitFor(() => expect(getTokenHandlerSession).toHaveBeenCalled());
    expect(result.current.loading).toBe(true);
  });

  it('reports a failed sign-in check instead of loading forever', async () => {
    given({ 'urn:t1': 'connected' }, []);
    jest.mocked(getTokenHandlerSession).mockRejectedValue(new Error('offline'));

    const { result } = renderHook(() => useAuditTenants(operator, tenantList()));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Couldn't check which tenants you can read.");
  });

  it('reports a missing Token Handler session the same way', async () => {
    given({ 'urn:t1': 'connected' }, []);
    jest.mocked(getTokenHandlerSession).mockResolvedValue(null);

    const { result } = renderHook(() => useAuditTenants(operator, tenantList()));

    await waitFor(() => expect(result.current.error).toBe("Couldn't check which tenants you can read."));
  });

  it('checks again on retry', async () => {
    given({ 'urn:t1': 'connected' }, [{ tenantId: 'urn:t1', roles: [AUDIT_READER_ROLE] }]);
    jest.mocked(getTokenHandlerSession).mockRejectedValueOnce(new Error('offline'));
    const list = tenantList();
    const { result } = renderHook(() => useAuditTenants(operator, list));
    await waitFor(() => expect(result.current.error).not.toBeNull());

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.tenants).toEqual([{ id: 'urn:t1', name: 'Alpha' }]));
    expect(result.current.error).toBeNull();
    expect(list.reload).toHaveBeenCalled();
  });

  it('passes on a tenant list error', () => {
    given({}, []);

    const { result } = renderHook(() =>
      useAuditTenants(admin, tenantList({ data: undefined, error: 'Request failed' })),
    );

    expect(result.current.error).toBe('Request failed');
  });
});
