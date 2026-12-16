import { adspId } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { createTenantMetricsProvisioner } from './tenantMetrics';

describe('tenant metrics provisioner', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/61b246f3b81f800011c1478e`;
  const tokenProvider = { getAccessToken: jest.fn().mockResolvedValue('service-token') };
  const provisioner = createTenantMetricsProvisioner({ gatewayUrl: 'https://metrics.example/', tokenProvider });
  let mock: InstanceType<typeof MockAdapter>;

  beforeEach(() => {
    mock = new MockAdapter(axios);
  });

  afterEach(() => mock.restore());

  it("sets up the tenant's team and folder through the gateway, as tenant service", async () => {
    mock.onPut('https://metrics.example/gateway/tenants/61b246f3b81f800011c1478e').reply(200, {});

    await provisioner.provision({ id: tenantId, name: 'Platform' });

    expect(JSON.parse(mock.history.put[0].data)).toEqual({ name: 'Platform' });
    expect(mock.history.put[0].headers.Authorization).toBe('Bearer service-token');
  });

  it('fails when the gateway does', async () => {
    mock.onPut().reply(502);

    await expect(provisioner.provision({ id: tenantId, name: 'Platform' })).rejects.toThrow('502');
  });

  it("links to the tenant's metrics by its bare ID", () => {
    expect(provisioner.dashboardUrl(tenantId)).toBe(
      'https://metrics.example/gateway/open?tenant=61b246f3b81f800011c1478e',
    );
  });
});
