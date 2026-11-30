import { Router } from 'express';
import { adspGet, getServiceToken, TENANT_SERVICE_URL } from '../adsp/client';
import { getUserRolesInRealm } from '../keycloak/admin';

interface TenantServiceResult {
  id: string;
  name: string;
  realm: string;
  status: string;
  adminEmail?: string;
}
interface TenantServiceResponse {
  results: TenantServiceResult[];
  page?: { size: number };
}

const MOCK_TENANTS = [
  {
    id: 'urn:ads:platform:tenant-service:v2:/tenants/health-link',
    name: 'Health Link Alberta',
    realm: 'health-link',
    status: 'active',
    roles: ['tenant:admin'],
    serviceCount: 6,
    openUrl: 'https://adsp.alberta.ca/health-link',
    createdAt: '2023-03-15T00:00:00Z',
  },
  {
    id: 'urn:ads:platform:tenant-service:v2:/tenants/municipal-connect',
    name: 'Municipal Connect',
    realm: 'municipal-connect',
    status: 'active',
    roles: ['tenant:member'],
    serviceCount: 4,
    openUrl: 'https://adsp.alberta.ca/municipal-connect',
    createdAt: '2023-07-20T00:00:00Z',
  },
  {
    id: 'urn:ads:platform:tenant-service:v2:/tenants/land-titles',
    name: 'Land Titles',
    realm: 'land-titles',
    status: 'active',
    roles: ['tenant:admin'],
    serviceCount: 7,
    openUrl: 'https://adsp.alberta.ca/land-titles',
    createdAt: '2022-11-10T00:00:00Z',
  },
  {
    id: 'urn:ads:platform:tenant-service:v2:/tenants/revenue-services',
    name: 'Revenue Services',
    realm: 'revenue-services',
    status: 'active',
    roles: ['tenant:member'],
    serviceCount: 3,
    openUrl: 'https://adsp.alberta.ca/revenue-services',
    createdAt: '2024-01-05T00:00:00Z',
  },
  {
    id: 'urn:ads:platform:tenant-service:v2:/tenants/seniors-care',
    name: 'Seniors and Care Facilities',
    realm: 'seniors-care',
    status: 'inactive',
    roles: ['tenant:member'],
    serviceCount: 2,
    openUrl: 'https://adsp.alberta.ca/seniors-care',
    createdAt: '2023-05-22T00:00:00Z',
  },
];

const TENANT_SERVICES: Record<string, object[]> = {
  'health-link': [
    {
      serviceId: 'urn:ads:platform:form-service:v1',
      name: 'Form Service',
      url: 'https://form-service.adsp.alberta.ca',
    },
    {
      serviceId: 'urn:ads:platform:file-service:v1',
      name: 'File Service',
      url: 'https://file-service.adsp.alberta.ca',
    },
    {
      serviceId: 'urn:ads:platform:notification-service:v1',
      name: 'Notification Service',
      url: 'https://notification-service.adsp.alberta.ca',
    },
  ],
  'land-titles': [
    {
      serviceId: 'urn:ads:platform:form-service:v1',
      name: 'Form Service',
      url: 'https://form-service.adsp.alberta.ca',
    },
    { serviceId: 'urn:ads:platform:pdf-service:v1', name: 'PDF Service', url: 'https://pdf-service.adsp.alberta.ca' },
  ],
};

export function createTenantsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { search, status, page = '1', pageSize = '25', source } = req.query;
    const pageNum = parseInt(String(page), 10);
    const size = parseInt(String(pageSize), 10);

    if (source === 'real') {
      try {
        const token = await getServiceToken();
        const data = await adspGet<TenantServiceResponse>(`${TENANT_SERVICE_URL}/tenants`, token);
        const userRoles: string[] = req.session?.user?.roles ?? [];
        let tenants = data.results.map((t) => ({
          id: t.id,
          name: t.name,
          realm: t.realm,
          status: (t.status || 'active').toLowerCase().trim(),
          adminEmail: t.adminEmail,
          roles: userRoles,
          serviceCount: 0,
          openUrl: `https://adsp-dev.gov.ab.ca/admin?realm=${t.realm}`,
          createdAt: '',
          services: [],
        }));
        if (search) tenants = tenants.filter((t) => t.name.toLowerCase().includes(String(search).toLowerCase()));
        if (status && status !== 'all') tenants = tenants.filter((t) => t.status === status);
        const start = (pageNum - 1) * size;
        res.set('Cache-Control', 'no-store');
        return res.json({
          tenants: tenants.slice(start, start + size),
          total: tenants.length,
          page: pageNum,
          pageSize: size,
        });
      } catch (err) {
        const msg = (err as Error).message;
        return res.status(502).json({ error: 'Failed to fetch real tenants', detail: msg });
      }
    }

    let tenants = [...MOCK_TENANTS];
    if (search) tenants = tenants.filter((t) => t.name.toLowerCase().includes(String(search).toLowerCase()));
    if (status && status !== 'all') tenants = tenants.filter((t) => t.status === status);
    const start = (pageNum - 1) * size;
    return res.json({
      tenants: tenants.slice(start, start + size),
      total: tenants.length,
      page: pageNum,
      pageSize: size,
    });
  });

  router.get('/roles/:realm', async (req, res) => {
    const { realm } = req.params;
    const email = req.session?.user?.email;
    if (!email) return res.status(401).json({ error: 'authentication required' });
    const roles = await getUserRolesInRealm(realm, email);
    if (!roles) return res.status(503).json({ error: 'roles unavailable' });
    return res.json(roles);
  });

  router.get('/:id/services', (req, res) => {
    const { id } = req.params;
    const realm = id.split('/').pop() ?? id;
    const services = TENANT_SERVICES[realm] ?? [];
    res.json({ services });
  });

  return router;
}
