import { renderHook } from '@testing-library/react';
import {
  AUDIT_READER_ROLE,
  FORM_ADMIN_ROLE,
  fetchAuditRows,
  fetchTenantEvents,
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

const alpha = { id: 'urn:t1', name: 'Alpha', realm: 'alpha', roles: [AUDIT_READER_ROLE, FORM_ADMIN_ROLE] };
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

    const { result } = renderHook(() => useReaderTenants(AUDIT_READER_ROLE, true));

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

    renderHook(() => useReaderTenants(AUDIT_READER_ROLE, false));

    expect(useApi).toHaveBeenCalledWith(null);
  });
});

describe('reading a tenant with its own token', () => {
  beforeEach(() => jest.mocked(tenantFetch).mockReset());

  it('maps audit events to rows and sorts them newest first', async () => {
    jest.mocked(tenantFetch).mockImplementation((tenantId) =>
      respond({
        results: [
          {
            id: tenantId === alpha.id ? 'old' : 'new',
            namespace: 'form-service',
            occurredAt: tenantId === alpha.id ? '2026-12-01T00:00:00Z' : '2026-12-02T00:00:00Z',
            action: 'form.created',
            category: 'x',
            status: tenantId === alpha.id ? 'success' : 'failure',
            severity: 'info',
            actor: { id: 'pat' },
          },
        ],
      }),
    );

    const { rows } = await fetchAuditRows([alpha, beta], { top: 100, namespace: 'form-service' });

    expect(rows.map((r) => [r.id, r.level, r.tenantName])).toEqual([
      ['new', 'error', 'Beta'],
      ['old', 'info', 'Alpha'],
    ]);
    expect(tenantFetch).toHaveBeenCalledWith(alpha.id, 'audit-service', '/audit/v1/events?top=100&namespace=form-service');
  });

  it('skips a tenant that refuses the read and reports one that fails', async () => {
    jest.mocked(tenantFetch).mockImplementation((tenantId) =>
      tenantId === alpha.id ? respond({}, 403) : respond({}, 500),
    );

    const { rows, failures } = await fetchAuditRows([alpha, beta], { top: 10 });

    expect(rows).toEqual([]);
    expect(failures.map((f) => f.tenantName)).toEqual(['Beta']);
  });

  it('reads events from value-service with the time range and maps them', async () => {
    jest.mocked(tenantFetch).mockReturnValue(
      respond({
        'event-service': {
          event: [
            { timestamp: 't', correlationId: 'c1', context: { name: 'n', namespace: 'ns' }, value: { payload: { a: 1 } } },
          ],
        },
      }),
    );

    const { events, page } = await fetchTenantEvents(alpha, {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
      top: 5000,
    });

    expect(events).toEqual([
      expect.objectContaining({ id: 'c1-0', namespace: 'ns', name: 'n', payload: { a: 1 }, correlationId: 'c1' }),
    ]);
    expect(page).toEqual({ after: null, next: null, size: 1 });
    const [, target, path] = jest.mocked(tenantFetch).mock.calls[0];
    expect(target).toBe('value-service');
    expect(path).toContain('timestampMin=2026-12-01T00%3A00%3A00.000Z');
    expect(path).toContain('top=1000');
  });

  it('throws the reason when a tenant refuses the events read', async () => {
    jest.mocked(tenantFetch).mockReturnValue(respond({ error: 'No access' }, 403));

    await expect(fetchTenantEvents(alpha, { top: 50 })).rejects.toThrow('No access');
  });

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
    jest.mocked(tenantFetch).mockReturnValue(
      respond({ results: [{ id: 'f1', name: 'Intake', status: 'draft', submissionCount: 3, created: 'c' }] }),
    );

    const { forms } = await fetchTenantForms([beta]);

    expect(forms).toEqual([
      expect.objectContaining({ id: 'f1', name: 'Intake', tenantName: 'Beta', tenantId: 'beta', status: 'draft' }),
    ]);
    expect(tenantFetch).toHaveBeenCalledWith(beta.id, 'form-service', '/form/v1/forms?top=100');
  });
});
