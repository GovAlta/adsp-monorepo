class MockHttpRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class MockServiceNotInDirectoryError extends Error {}

jest.mock('@abgov/adsp-cli', () => ({
  getServiceUrls: jest.fn(),
  HttpRequestError: MockHttpRequestError,
  ServiceNotInDirectoryError: MockServiceNotInDirectoryError,
}));

import { getServiceUrls } from '@abgov/adsp-cli';
import { createTenantServiceClient } from './tenantService';

const mockGetServiceUrls = getServiceUrls as jest.Mock;
const TENANT_SERVICE_URL = 'https://tenant.example.test/api/tenant/v2';
const TENANT_URN = 'urn:ads:platform:tenant-service:v2:/tenants/64f0c0ffee';

let fetchSpy: jest.SpyInstance;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function requestAt(index: number): { url: URL; init: RequestInit } {
  const [url, init] = fetchSpy.mock.calls[index];
  return { url: new URL(String(url)), init: init ?? {} };
}

const client = () => createTenantServiceClient('https://directory.example.test');

beforeEach(() => {
  mockGetServiceUrls.mockResolvedValue({ 'urn:ads:platform:tenant-service:v2': TENANT_SERVICE_URL });
  fetchSpy = jest.spyOn(global, 'fetch');
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

describe('isNameFree', () => {
  it('looks the name up without a token', async () => {
    fetchSpy.mockResolvedValue(json({ results: [] }));

    await expect(client().isNameFree('Child Care')).resolves.toBe(true);

    const { url, init } = requestAt(0);
    expect(url.href).toBe(`${TENANT_SERVICE_URL}/tenants?name=Child+Care`);
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  });

  it('is false when a tenant already has the name', async () => {
    fetchSpy.mockResolvedValue(json({ results: [{ id: TENANT_URN, name: 'Child Care', realm: 'abc' }] }));

    await expect(client().isNameFree('child care')).resolves.toBe(false);
  });

  it('throws the status when tenant-service fails', async () => {
    fetchSpy.mockResolvedValue(json({}, 503));

    await expect(client().isNameFree('Child Care')).rejects.toMatchObject({ status: 503 });
  });

  it('throws ServiceNotInDirectoryError when the directory has no tenant-service', async () => {
    mockGetServiceUrls.mockResolvedValue({});

    await expect(client().isNameFree('Child Care')).rejects.toBeInstanceOf(MockServiceNotInDirectoryError);
  });
});

describe('create', () => {
  it('posts only the name, with the token, and returns the raw tenant id', async () => {
    fetchSpy.mockResolvedValue(json({ id: TENANT_URN, name: 'Child Care', status: 'provisioning' }, 202));

    await expect(client().create('server-token', 'Child Care')).resolves.toEqual({
      id: '64f0c0ffee',
      name: 'Child Care',
      status: 'provisioning',
    });

    const { url, init } = requestAt(0);
    expect(url.href).toBe(`${TENANT_SERVICE_URL}/tenants`);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-token');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Child Care' });
  });

  it("throws the status and tenant-service's message when it refuses", async () => {
    fetchSpy.mockResolvedValue(json({ errorMessage: 'This tenant name has already been used.' }, 400));

    await expect(client().create('server-token', 'Child Care')).rejects.toMatchObject({
      status: 400,
      message: 'This tenant name has already been used.',
    });
  });

  it('throws the status alone when the refusal has no body', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 401 }));

    await expect(client().create('server-token', 'Child Care')).rejects.toMatchObject({ status: 401 });
  });
});

describe('get', () => {
  it('reads the tenant by id with the token', async () => {
    fetchSpy.mockResolvedValue(json({ id: TENANT_URN, name: 'Child Care', realm: 'f00d', status: 'active' }));

    await expect(client().get('server-token', '64f0c0ffee')).resolves.toEqual({
      id: '64f0c0ffee',
      name: 'Child Care',
      realm: 'f00d',
      status: 'active',
    });

    const { url, init } = requestAt(0);
    expect(url.href).toBe(`${TENANT_SERVICE_URL}/tenants/64f0c0ffee`);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-token');
  });

  it('is undefined on a 404, which means provisioning failed and the tenant was rolled back', async () => {
    fetchSpy.mockResolvedValue(json({}, 404));

    await expect(client().get('server-token', '64f0c0ffee')).resolves.toBeUndefined();
  });

  it('throws other failures with their status', async () => {
    fetchSpy.mockResolvedValue(json({}, 401));

    await expect(client().get('server-token', '64f0c0ffee')).rejects.toMatchObject({ status: 401 });
  });
});

describe('getCreationLimit', () => {
  it("reads the caller's creation limit with the token", async () => {
    fetchSpy.mockResolvedValue(json({ limit: 2, used: 1, remaining: 1 }));

    await expect(client().getCreationLimit('server-token')).resolves.toEqual({ limit: 2, used: 1, remaining: 1 });

    const { url, init } = requestAt(0);
    expect(url.href).toBe(`${TENANT_SERVICE_URL}/creation-limit`);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer server-token');
  });

  it('is undefined on a 404, from a tenant-service that predates the endpoint', async () => {
    fetchSpy.mockResolvedValue(json({}, 404));

    await expect(client().getCreationLimit('server-token')).resolves.toBeUndefined();
  });

  it('throws other failures with their status', async () => {
    fetchSpy.mockResolvedValue(json({}, 401));

    await expect(client().getCreationLimit('server-token')).rejects.toMatchObject({ status: 401 });
  });
});
