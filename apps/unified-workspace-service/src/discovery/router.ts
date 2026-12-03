import { Router } from 'express';
import { adspGet } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface DirectoryEntry {
  namespace: string;
  service: string;
  url: string;
  urn: string;
}

const PLATFORM_SERVICES = [
  {
    id: 'urn:ads:platform:form-service:v1',
    name: 'Form Service',
    description: 'Build and manage digital forms',
    url: 'https://form-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v1',
    category: 'data-capture',
  },
  {
    id: 'urn:ads:platform:file-service:v1',
    name: 'File Service',
    description: 'Secure file storage and retrieval',
    url: 'https://file-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v1',
    category: 'storage',
  },
  {
    id: 'urn:ads:platform:notification-service:v1',
    name: 'Notification Service',
    description: 'Multi-channel notifications',
    url: 'https://notification-service.adsp.alberta.ca',
    status: 'degraded',
    version: 'v1',
    category: 'communication',
  },
  {
    id: 'urn:ads:platform:pdf-service:v1',
    name: 'PDF Service',
    description: 'Generate PDFs from templates',
    url: 'https://pdf-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v1',
    category: 'documents',
  },
  {
    id: 'urn:ads:platform:event-service:v2',
    name: 'Event Service',
    description: 'Domain event routing and logging',
    url: 'https://event-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v2',
    category: 'platform',
  },
  {
    id: 'urn:ads:platform:status-service:v1',
    name: 'Status Service',
    description: 'Application status and health tracking',
    url: 'https://status-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v1',
    category: 'platform',
  },
  {
    id: 'urn:ads:platform:tenant-service:v2',
    name: 'Tenant Service',
    description: 'Multi-tenant management',
    url: 'https://tenant-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v2',
    category: 'platform',
  },
  {
    id: 'urn:ads:platform:directory-service:v2',
    name: 'Directory Service',
    description: 'Service discovery and registration',
    url: 'https://directory-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v2',
    category: 'platform',
  },
  {
    id: 'urn:ads:platform:configuration-service:v2',
    name: 'Configuration Service',
    description: 'Tenant-scoped configuration storage',
    url: 'https://configuration-service.adsp.alberta.ca',
    status: 'healthy',
    version: 'v2',
    category: 'platform',
  },
];

export function createDiscoveryRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    if (req.query.source === 'real') {
      try {
        const entries = await adspGet<DirectoryEntry[]>(
          `${serviceUrl('directory-service')}/directory/v2/namespaces/platform/entries`,
        );
        const services = entries.map((e) => ({
          id: e.urn,
          name: e.service.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
          description: `${e.namespace}:${e.service}`,
          url: e.url,
          status: 'unknown',
          version: e.service.includes(':') ? e.service.split(':')[1] : 'v1',
          category: 'platform',
          urn: e.urn,
        }));
        return res.json({ services, total: services.length, healthy: 0, degraded: 0, source: 'real' });
      } catch (err) {
        return res.status(502).json({ error: 'Failed to fetch real services', detail: (err as Error).message });
      }
    }

    return res.json({
      services: PLATFORM_SERVICES,
      total: PLATFORM_SERVICES.length,
      healthy: PLATFORM_SERVICES.filter((s) => s.status === 'healthy').length,
      degraded: PLATFORM_SERVICES.filter((s) => s.status === 'degraded').length,
    });
  });

  router.get('/:id', (req, res) => {
    const svc = PLATFORM_SERVICES.find((s) => s.id === decodeURIComponent(req.params.id));
    if (!svc) return res.status(404).json({ error: 'Service not found' });
    return res.json(svc);
  });

  return router;
}
