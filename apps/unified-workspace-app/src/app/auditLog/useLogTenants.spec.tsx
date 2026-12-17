import { renderHook, waitFor } from '@testing-library/react';
import { getTokenHandlerSession } from '../tokenHandler';
import { useTenantConnections } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { useLogTenants } from './useLogTenants';
import type { AuditTenantList } from './useLogTenants';

jest.mock('../tokenHandler');
jest.mock('../TenantConnectionsContext');

const VALUE_READER = 'urn:ads:platform:value-service:value-reader';
const tenantList: AuditTenantList = {
  data: {
    tenants: [
      { id: 'urn:t1', name: 'Alpha', status: 'active' },
      { id: 'urn:t2', name: 'Beta', status: 'active' },
    ],
  },
  loading: false,
  error: null,
  reload: jest.fn(),
};

describe('useLogTenants', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest
      .mocked(useTenantConnections)
      .mockReturnValue({ states: {}, ready: true, connect: jest.fn(), connectAll: jest.fn() });
  });

  it('gives a non-admin the tenants where their token holds the role it is asked about', async () => {
    jest.mocked(getTokenHandlerSession).mockResolvedValue({
      tenants: [
        { tenantId: 'urn:t1', roles: ['urn:ads:platform:audit-service:audit-reader'] },
        { tenantId: 'urn:t2', roles: [VALUE_READER] },
      ],
    });

    const { result } = renderHook(() =>
      useLogTenants({ platformRole: 'operator' } as SessionResponse, tenantList, VALUE_READER),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tenants).toEqual([{ id: 'urn:t2', name: 'Beta' }]);
    expect(result.current.admin).toBe(false);
  });

  it('says a platform admin reads every active tenant', () => {
    const { result } = renderHook(() =>
      useLogTenants({ platformRole: 'admin' } as SessionResponse, tenantList, VALUE_READER),
    );

    expect(result.current.admin).toBe(true);
    expect(result.current.tenants).toHaveLength(2);
  });
});
