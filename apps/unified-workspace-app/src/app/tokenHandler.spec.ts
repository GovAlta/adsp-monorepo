import { apiFetch, getTokenHandlerSession, signInUrl, signOut, SIGN_OUT_URL, tenantFetch } from './tokenHandler';

const tenantId = 'urn:ads:platform:tenant-service:v2:/tenants/abc123';

describe('tokenHandler', () => {
  let fetchMock: jest.Mock;
  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    global.fetch = fetchMock;
    document.cookie = 'XSRF-TOKEN=csrf-1';
  });

  it('builds the sign-in URL for a tenant, returning to the multi-tenant callback on this site', () => {
    expect(signInUrl(tenantId, 'https://w.example.ca')).toBe(
      '/token-handler/v1/multi-tenant/clients/unified-workspace/auth?tenant=' +
        encodeURIComponent(tenantId) +
        '&callbackUrl=' +
        encodeURIComponent('https://w.example.ca/token-handler/v1/multi-tenant/clients/unified-workspace/callback'),
    );
  });

  it('signs out by ending the Token Handler session', () => {
    const win = { location: { assign: jest.fn() } } as unknown as Window;

    signOut(win);

    expect(SIGN_OUT_URL).toBe('/token-handler/v1/multi-tenant/logout');
    expect(win.location.assign).toHaveBeenCalledWith(SIGN_OUT_URL);
  });

  it('sends the CSRF token on requests that change data, and not on reads', async () => {
    await apiFetch('/api/announcements', { method: 'POST' });
    await apiFetch('/api/announcements');

    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('X-XSRF-TOKEN')).toBe('csrf-1');
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get('X-XSRF-TOKEN')).toBeNull();
  });

  it('calls a tenant target with the tenant ID encoded as one path segment', async () => {
    await tenantFetch(tenantId, 'form-service', '/form/v1/forms?top=1');

    expect(fetchMock.mock.calls[0][0]).toBe(
      `/token-handler/v1/multi-tenant/tenants/${encodeURIComponent(tenantId)}/targets/form-service/form/v1/forms?top=1`,
    );
  });

  it('reads no Token Handler session as signed out', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });

    await expect(getTokenHandlerSession()).resolves.toBeNull();
  });
});
