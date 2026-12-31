import axios from 'axios';
import { createRealmReaderFactory, describeKeycloakError } from './keycloak';

jest.mock('axios', () => {
  const actual = jest.requireActual('axios');
  return { __esModule: true, default: { ...actual.default, get: jest.fn(), post: jest.fn() } };
});
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('realm reader', () => {
  const createReader = createRealmReaderFactory({
    keycloakRootUrl: 'https://access.test/',
    clientId: 'tenant-realm-permissions-monitor',
    clientSecret: 'secret-value',
    scopePrefix: 'realm-permissions-monitor-',
    pageSize: 2,
    retryDelayMs: 0,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    axiosMock.post.mockResolvedValue({ data: { access_token: 'token', expires_in: 300 } });
  });

  it("signs in to master asking only for the realm's scope", async () => {
    await createReader('acme');

    expect(axiosMock.post).toHaveBeenCalledTimes(1);
    const [url, body] = axiosMock.post.mock.calls[0];
    expect(url).toBe('https://access.test/auth/realms/master/protocol/openid-connect/token');
    expect(Object.fromEntries(new URLSearchParams(body as string))).toEqual({
      grant_type: 'client_credentials',
      client_id: 'tenant-realm-permissions-monitor',
      client_secret: 'secret-value',
      scope: 'realm-permissions-monitor-acme',
    });
  });

  it('reads every page of a list', async () => {
    axiosMock.get
      .mockResolvedValueOnce({ data: [{ id: '1' }, { id: '2' }] })
      .mockResolvedValueOnce({ data: [{ id: '3' }] });
    const reader = await createReader('acme');

    const users = await reader.listRealmRoleUsers('ops admin');

    expect(users.map(({ id }) => id)).toEqual(['1', '2', '3']);
    expect(axiosMock.get).toHaveBeenLastCalledWith(
      'https://access.test/auth/admin/realms/acme/roles/ops%20admin/users',
      {
        headers: { Authorization: 'Bearer token' },
        params: { briefRepresentation: false, first: 2, max: 2 },
        timeout: 30_000,
      },
    );
  });

  it('retries a transient error', async () => {
    const unavailable = Object.assign(new axios.AxiosError('Service Unavailable'), { response: { status: 503 } });
    axiosMock.get.mockRejectedValueOnce(unavailable).mockResolvedValueOnce({ data: [] });
    const reader = await createReader('acme');

    await expect(reader.listClients()).resolves.toEqual([]);
    expect(axiosMock.get).toHaveBeenCalledTimes(2);
  });

  it('fails when the realm representation has no default role, as without view-realm', async () => {
    axiosMock.get.mockResolvedValueOnce({ data: { realm: 'acme' } });
    const reader = await createReader('acme');

    await expect(reader.getDefaultRole()).rejects.toThrow('the scope may lack view-realm');
  });

  it('describes a Keycloak error by status, error and path, without the request body', () => {
    const err = Object.assign(new axios.AxiosError('Request failed'), {
      response: { status: 400, data: { error: 'invalid_scope' } },
      config: {
        method: 'post',
        url: 'https://access.test/auth/realms/master/protocol/openid-connect/token',
        data: 'client_secret=secret-value',
      },
    });

    const description = describeKeycloakError(err);

    expect(description).toBe('400 invalid_scope (POST /auth/realms/master/protocol/openid-connect/token)');
    expect(description).not.toContain('secret-value');
  });

  it('describes an error with a relative request URL instead of throwing', () => {
    const err = Object.assign(new axios.AxiosError('Request failed'), {
      response: { status: 403, data: {} },
      config: { method: 'get', url: '/file/v1/types/report?tenantId=x' },
    });

    expect(describeKeycloakError(err)).toBe('403 (GET /file/v1/types/report)');
  });

  it('describes a network error, which has no response, by its code and message', () => {
    const err = Object.assign(new axios.AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'), {
      config: { method: 'get', url: 'https://access.test/auth/admin/realms/acme/clients' },
    });

    expect(describeKeycloakError(err)).toBe('ECONNREFUSED connect ECONNREFUSED (GET /auth/admin/realms/acme/clients)');
  });
});
