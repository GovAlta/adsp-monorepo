import { ServiceDirectory } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { createMembershipsClient } from './memberships';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('memberships', () => {
  const directoryMock = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };

  it('reads memberships with the user token and the gateway client, for its effective roles', async () => {
    directoryMock.getServiceUrl.mockResolvedValueOnce(new URL('https://tenant.example/api/tenant/v2'));
    const results = [{ id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'A', realm: 'a', roles: [] }];
    axiosMock.get.mockResolvedValueOnce({ data: { results } });
    const client = createMembershipsClient({
      directory: directoryMock as unknown as ServiceDirectory,
      clientId: 'urn:ads:platform:tenant-metrics-gateway',
    });

    expect(await client.findMemberships('user-token')).toEqual(results);
    expect(directoryMock.getServiceUrl).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'tenant-service', api: 'v2' }),
    );
    expect(axiosMock.get).toHaveBeenCalledWith('https://tenant.example/api/tenant/v2/memberships', {
      params: { client: 'urn:ads:platform:tenant-metrics-gateway' },
      headers: { Authorization: 'Bearer user-token' },
      timeout: 10000,
    });
  });
});
