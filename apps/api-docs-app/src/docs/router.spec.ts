import { adspId, AdspId } from '@abgov/adsp-service-sdk';
import * as express from 'express';
import * as request from 'supertest';
import { createDocsRouter } from './router';
import { ServiceDocs } from './serviceDocs';

describe('createDocsRouter', () => {
  const tenant = { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`, name: 'Auto Test', realm: 'auto-test' };

  const tenantServiceMock = {
    getTenant: jest.fn(),
    getTenantByName: jest.fn(),
    getTenants: jest.fn(),
    getTenantByRealm: jest.fn(),
  };

  const serviceDocsMock = {
    getDocs: jest.fn(),
    invalidate: jest.fn(),
    refresh: jest.fn(),
  };

  const doc = (id: AdspId, name: string, docUrl?: string) => ({
    service: { id, name },
    url: 'https://service.test',
    docUrl,
  });

  const getSwaggerUrls = async () => {
    const router = await createDocsRouter({
      accessServiceUrl: new URL('https://access.test'),
      serviceDocs: serviceDocsMock as unknown as ServiceDocs,
      tenantService: tenantServiceMock,
    });
    const app = express();
    app.use(router);

    const response = await request(app).get('/auto-test/swagger-ui-init.js');
    const match = /"swaggerUrls": (\[[\s\S]*?\n\s*\])/.exec(response.text);
    return JSON.parse(match[1]) as { name: string; url: string }[];
  };

  beforeEach(() => {
    serviceDocsMock.getDocs.mockReset();
    tenantServiceMock.getTenantByName.mockReset();
    tenantServiceMock.getTenantByName.mockResolvedValue(tenant);
  });

  it('can list platform and tenant services', async () => {
    serviceDocsMock.getDocs.mockImplementation(async (id: AdspId) =>
      id.namespace === 'platform'
        ? {
            'urn:ads:platform:file-service': doc(
              adspId`urn:ads:platform:file-service`,
              'File service',
              'https://file.test/swagger/docs/v1'
            ),
          }
        : {
            'urn:ads:auto-test:tenant-service': doc(
              adspId`urn:ads:auto-test:tenant-service`,
              'Tenant service',
              'https://tenant.test/swagger/docs/v1'
            ),
          }
    );

    const urls = await getSwaggerUrls();

    expect(urls.map((u) => u.name)).toEqual(['File service', 'Tenant service']);
  });

  it('can exclude tenant service that has the same docs as a platform service', async () => {
    serviceDocsMock.getDocs.mockImplementation(async (id: AdspId) =>
      id.namespace === 'platform'
        ? {
            'urn:ads:platform:file-service': doc(
              adspId`urn:ads:platform:file-service`,
              'File service',
              'https://file.test/swagger/docs/v1'
            ),
          }
        : {
            'urn:ads:auto-test:automatedtest-use-only': doc(
              adspId`urn:ads:auto-test:automatedtest-use-only`,
              'File service',
              'https://file.test/swagger/docs/v1'
            ),
          }
    );

    const urls = await getSwaggerUrls();

    expect(urls).toHaveLength(1);
    expect(urls[0].url).toContain('/docs/platform/file-service');
  });

  it('can keep entries that do not have a docs url', async () => {
    serviceDocsMock.getDocs.mockImplementation(async (id: AdspId) =>
      id.namespace === 'platform'
        ? {
            'urn:ads:platform:a-service': doc(adspId`urn:ads:platform:a-service`, 'A service'),
            'urn:ads:platform:b-service': doc(adspId`urn:ads:platform:b-service`, 'B service'),
          }
        : {}
    );

    const urls = await getSwaggerUrls();

    expect(urls.map((u) => u.name)).toEqual(['A service', 'B service']);
  });
});
