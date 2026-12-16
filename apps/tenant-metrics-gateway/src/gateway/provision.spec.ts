import * as express from 'express';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createTenantProvisionRouter, TENANT_SERVICE_CLIENT_ID } from './provision';

describe('tenant provisioning', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const ensureTenant = jest.fn();

  // Stands in for the core realm strategy: the caller's client is the token's azp.
  const authenticate: express.RequestHandler = (req, res, next) => {
    const azp = req.get('x-test-azp');
    if (!azp) {
      res.sendStatus(401);
      return;
    }
    req.user = { isCore: req.get('x-test-realm') !== 'tenant', token: { azp } } as never;
    next();
  };

  const app = () =>
    express().use(
      '/gateway/tenants',
      createTenantProvisionRouter({
        logger: loggerMock,
        lifecycle: { ensureTenant },
        gatewayUrl: 'https://metrics.example/',
        authenticate,
      }),
    );

  beforeEach(() => {
    jest.clearAllMocks();
    ensureTenant.mockResolvedValue({ teamId: 7, folderUrl: 'https://metrics.example/dashboards/f/tenant-a1/' });
  });

  it("sets up the tenant's team and folder for tenant service and returns their links", async () => {
    const res = await request(app())
      .put('/gateway/tenants/a1')
      .set('x-test-azp', TENANT_SERVICE_CLIENT_ID)
      .send({ name: 'Acme' })
      .expect(200);

    expect(ensureTenant).toHaveBeenCalledWith({ tenantId: 'a1', name: 'Acme' });
    expect(res.body).toEqual({
      tenantId: 'a1',
      folderUrl: 'https://metrics.example/dashboards/f/tenant-a1/',
      dashboardUrl: 'https://metrics.example/gateway/open?tenant=a1',
    });
  });

  it('refuses callers other than tenant service in the core realm', async () => {
    await request(app()).put('/gateway/tenants/a1').send({ name: 'Acme' }).expect(401);
    await request(app())
      .put('/gateway/tenants/a1')
      .set('x-test-azp', 'urn:ads:platform:form-service')
      .send({ name: 'Acme' })
      .expect(403);
    await request(app())
      .put('/gateway/tenants/a1')
      .set('x-test-azp', TENANT_SERVICE_CLIENT_ID)
      .set('x-test-realm', 'tenant')
      .send({ name: 'Acme' })
      .expect(403);

    expect(ensureTenant).not.toHaveBeenCalled();
  });

  it.each([
    ['a tenant URN', 'urn:ads:platform:tenant-service:v2:%2Ftenants%2Fa1', { name: 'Acme' }],
    ['no name', 'a1', {}],
    ['a blank name', 'a1', { name: '  ' }],
    ['a name that is not text', 'a1', { name: ['Acme'] }],
  ])('refuses %s', async (_case, tenantId, body) => {
    await request(app())
      .put(`/gateway/tenants/${tenantId}`)
      .set('x-test-azp', TENANT_SERVICE_CLIENT_ID)
      .send(body)
      .expect(400);

    expect(ensureTenant).not.toHaveBeenCalled();
  });

  it('answers 502 when tenant Grafana fails, so tenant service can carry on', async () => {
    ensureTenant.mockRejectedValueOnce(new Error('Grafana unavailable'));

    await request(app())
      .put('/gateway/tenants/a1')
      .set('x-test-azp', TENANT_SERVICE_CLIENT_ID)
      .send({ name: 'Acme' })
      .expect(502);
    expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining('Grafana unavailable'), expect.anything());
  });
});
