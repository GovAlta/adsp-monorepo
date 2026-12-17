import { renderHook } from '@testing-library/react';
import {
  FEEDBACK_READER_ROLE,
  FORM_ADMIN_ROLE,
  fetchTenantFeedback,
  fetchTenantForms,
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

  it('maps feedback to items', async () => {
    jest.mocked(tenantFetch).mockReturnValue(
      respond({
        feedback: [
          {
            timestamp: 't',
            context: { site: 'site-a', view: 'home', includesComment: true, includesTechnicalIssue: false },
            value: { rating: 'Good', ratingValue: 4, comment: 'Nice', technicalIssue: '' },
          },
        ],
      }),
    );

    const items = await fetchTenantFeedback(alpha, 200);

    expect(items).toEqual([expect.objectContaining({ site: 'site-a', rating: 4, comment: 'Nice', status: 'new' })]);
    expect(tenantFetch).toHaveBeenCalledWith(alpha.id, 'feedback-service', '/feedback/v1/feedback?top=200');
  });

  it('maps forms to definitions with the tenant they belong to', async () => {
    jest
      .mocked(tenantFetch)
      .mockReturnValue(
        respond({ results: [{ id: 'f1', name: 'Intake', status: 'draft', submissionCount: 3, created: 'c' }] }),
      );

    const { forms } = await fetchTenantForms([beta]);

    expect(forms).toEqual([
      expect.objectContaining({ id: 'f1', name: 'Intake', tenantName: 'Beta', tenantId: 'beta', status: 'draft' }),
    ]);
    expect(tenantFetch).toHaveBeenCalledWith(beta.id, 'form-service', '/form/v1/forms?top=100');
  });
});
