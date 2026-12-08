import { adspId, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { createWorkspaceClientRegistrar } from './workspaceClient';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('createWorkspaceClientRegistrar', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/61f2e3a8c9b1d2e3f4a5b6c7`;
  const directoryMock = {
    getServiceUrl: jest.fn(async () => new URL('https://token-handler.example.ca')),
    getResourceUrl: jest.fn(),
  } as unknown as ServiceDirectory;
  const tokenProviderMock = { getAccessToken: jest.fn(async () => 'service-token') } as unknown as TokenProvider;
  const createInitialAccessToken = jest.fn();

  const registrar = createWorkspaceClientRegistrar({
    clientId: 'workspace',
    directory: directoryMock,
    tokenProvider: tokenProviderMock,
    createInitialAccessToken,
  });

  beforeEach(() => {
    axiosMock.post.mockReset();
    axiosMock.get.mockReset();
    createInitialAccessToken.mockReset();
  });

  it("registers the client through token handler with a one-use token for the tenant's realm", async () => {
    createInitialAccessToken.mockResolvedValueOnce('initial-access');
    axiosMock.post.mockResolvedValueOnce({ data: { registered: true } });

    await registrar.register({ id: tenantId, realm: 'tenant-realm' });

    expect(createInitialAccessToken).toHaveBeenCalledWith('tenant-realm');
    expect(axiosMock.post).toHaveBeenCalledWith(
      `https://token-handler.example.ca/token-handler/v1/multi-tenant/clients/workspace/registrations?tenantId=${encodeURIComponent(tenantId.toString())}`,
      { registrationToken: 'initial-access' },
      { headers: { Authorization: 'Bearer service-token' } },
    );
  });

  it("doesn't call token handler when the realm's token can't be created", async () => {
    createInitialAccessToken.mockRejectedValueOnce(new Error('403 Forbidden'));

    await expect(registrar.register({ id: tenantId, realm: 'tenant-realm' })).rejects.toThrow('403 Forbidden');
    expect(axiosMock.post).not.toHaveBeenCalled();
  });

  it("can tell whether the client is registered in the tenant's realm", async () => {
    axiosMock.get.mockResolvedValueOnce({ data: { registered: true } });

    expect(await registrar.isRegistered({ id: tenantId, realm: 'tenant-realm' })).toBe(true);
    expect(axiosMock.get).toHaveBeenCalledWith(
      `https://token-handler.example.ca/token-handler/v1/multi-tenant/clients/workspace/registrations?tenantId=${encodeURIComponent(tenantId.toString())}`,
      { headers: { Authorization: 'Bearer service-token' } },
    );
    expect(createInitialAccessToken).not.toHaveBeenCalled();
  });
});
