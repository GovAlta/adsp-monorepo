import axios from 'axios';
import { createRealmReaderFactory, describeKeycloakError } from './keycloak';

jest.mock('axios', () => {
  const actual = jest.requireActual('axios');
  return { __esModule: true, default: { ...actual.default, get: jest.fn(), post: jest.fn() } };
});
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('realm reader', () => {
  const getToken = jest.fn();
  const createReader = createRealmReaderFactory({
    keycloakRootUrl: 'https://access.test/',
    getToken,
    pageSize: 2,
    retryDelayMs: 0,
  });
  const jwt = (exp: number) =>
    `header.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`;

  beforeEach(() => {
    jest.resetAllMocks();
    getToken.mockResolvedValue('token');
  });

  it("gets a token for the realm from the tenant realm admin's scoped sign-in", async () => {
    await createReader('acme');

    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith('acme');
    expect(axiosMock.post).not.toHaveBeenCalled();
  });

  it('gets a new token when the current one is about to expire', async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    getToken.mockResolvedValueOnce(jwt(nowSeconds + 5)).mockResolvedValueOnce(jwt(nowSeconds + 300));
    axiosMock.get.mockResolvedValue({ data: [] });
    const reader = await createReader('acme');

    await reader.listClients();

    expect(getToken).toHaveBeenCalledTimes(2);
    expect(axiosMock.get.mock.calls[0][1].headers).toEqual({ Authorization: `Bearer ${jwt(nowSeconds + 300)}` });
  });

  it('fails a sign-in that does not finish, so a hung Keycloak cannot hold the run open', async () => {
    const hangingReader = createRealmReaderFactory({
      keycloakRootUrl: 'https://access.test',
      getToken: () => new Promise(() => undefined),
      signInTimeoutMs: 10,
    });

    await expect(hangingReader('acme')).rejects.toThrow('Sign-in timed out after 10 ms');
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

  it('describes a Keycloak admin client error by its status and Keycloak error', () => {
    const err = Object.assign(new Error('Network response was not OK.'), {
      name: 'NetworkError',
      response: { status: 400 },
      responseData: { error: 'invalid_scope', error_description: 'Invalid scopes: realm-acme-view' },
    });

    expect(describeKeycloakError(err)).toBe('NetworkError: Network response was not OK. (400 invalid_scope)');
  });

  it('describes a network error, which has no response, by its code and message', () => {
    const err = Object.assign(new axios.AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'), {
      config: { method: 'get', url: 'https://access.test/auth/admin/realms/acme/clients' },
    });

    expect(describeKeycloakError(err)).toBe('ECONNREFUSED connect ECONNREFUSED (GET /auth/admin/realms/acme/clients)');
  });
});
