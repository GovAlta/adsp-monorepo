import { Router } from 'express';
import { getMemberships } from '../adsp/memberships';
import { directoryEntries, findServiceUrl } from '../adsp/directory';
import { logger } from '../logger';

export interface Link {
  label: string;
  href: string;
}

export interface LinkGroup {
  id: string;
  label: string;
  icon: string;
  links: Link[];
}

const APPS: Array<[service: string, label: string, requiredRole?: string]> = [
  ['tenant-app', 'Tenant Management', 'urn:ads:platform:tenant-service:tenant-admin'],
  ['form-admin-app', 'Form Admin', 'urn:ads:platform:form-service:form-admin'],
  ['form-app', 'Form App'],
  ['task-app', 'Task', 'urn:ads:platform:task-service:task-admin'],
  ['subscriber-app', 'Subscriptions'],
  ['status-app', 'Status'],
  ['project-planner-app', 'Project Planner'],
  ['sandbox-app', 'Sandbox'],
];

const DOCS: Link[] = [
  { label: 'ADSP Developer Docs', href: 'https://govalta.github.io/adsp-monorepo' },
  { label: 'Deployment Guide', href: 'https://govalta.github.io/adsp-monorepo/platform/deployment.html' },
  { label: 'Architecture Docs', href: 'https://govalta.github.io/adsp-monorepo/architecture.html' },
];

const BERNIE_REQUEST_URL = 'https://bernie.gov.ab.ca';

function supportLinks(): Link[] {
  const configured = process.env.BERNIE_ADSP_REQUEST_URL;
  return [{ label: 'Support Request', href: configured?.startsWith('https://') ? configured : BERNIE_REQUEST_URL }];
}

function directoryLink(service: string, label: string, path = ''): Link[] {
  const url = findServiceUrl(service);
  return url ? [{ label, href: `${url}${path}` }] : [];
}

// Links to apps the directory doesn't list, as a JSON array of { label, href } per environment.
function extraAppLinks(): Link[] {
  try {
    const links = JSON.parse(process.env.EXTRA_APP_LINKS || '[]');
    return Array.isArray(links) ? links.filter((link) => link?.label && link?.href?.startsWith('https://')) : [];
  } catch {
    logger.warn('EXTRA_APP_LINKS is not valid JSON; ignoring it.');
    return [];
  }
}

function serviceLabel(service: string): string {
  return service
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Tenant metrics gateway (tenant Grafana), which the directory doesn't list. Empty where it isn't deployed yet.
function tenantMetricsUrl(): string | null {
  const configured = process.env.TENANT_METRICS_URL;
  return configured?.startsWith('https://') ? configured.replace(/\/+$/, '') : null;
}

function infrastructureLinks(): Link[] {
  return [
    ...directoryLink('access-service', 'Keycloak Admin', '/auth/admin'),
    ...(process.env.GRAFANA_URL ? [{ label: 'Grafana', href: process.env.GRAFANA_URL }] : []),
    ...(process.env.RABBITMQ_URL ? [{ label: 'RabbitMQ', href: process.env.RABBITMQ_URL }] : []),
  ];
}

export function createLinksRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const platformRole = req.user?.platformRole;
    const isPlatformUser = platformRole === 'admin' || platformRole === 'operator';
    const memberships = isPlatformUser ? [] : ((await getMemberships(req.user?.token?.bearer)) ?? []);
    const heldRoles = new Set(memberships.flatMap(({ roles }) => roles));
    const canUse = (requiredRole?: string) => isPlatformUser || !requiredRole || heldRoles.has(requiredRole);

    const groups: LinkGroup[] = [
      {
        id: 'apps',
        label: 'Apps',
        icon: '🖥️',
        links: [
          ...APPS.filter(([, , requiredRole]) => canUse(requiredRole)).flatMap(([service, label]) =>
            directoryLink(service, label),
          ),
          ...extraAppLinks(),
        ],
      },
      ...(isPlatformUser ? [{ id: 'infra', label: 'Infrastructure', icon: '🔧', links: infrastructureLinks() }] : []),
      {
        id: 'services',
        label: 'Services',
        icon: '⚙️',
        links: directoryEntries()
          .filter((entry) => entry.service.endsWith('-service') && !entry.service.includes(':'))
          .map((entry) => ({ label: serviceLabel(entry.service), href: entry.url })),
      },
      {
        id: 'docs',
        label: 'Documentation',
        icon: '📚',
        links: [...DOCS, ...directoryLink('api-doc-service', 'API Reference')],
      },
      { id: 'support', label: 'Support', icon: '🆘', links: supportLinks() },
    ];

    res.json({
      environment: process.env.ENVIRONMENT_NAME ?? null,
      tenantAdminUrl: findServiceUrl('tenant-app') ?? null,
      subscriberAppUrl: findServiceUrl('subscriber-app') ?? null,
      formAdminUrl: findServiceUrl('form-admin-app') ?? null,
      formAppUrl: findServiceUrl('form-app') ?? null,
      tenantMetricsUrl: tenantMetricsUrl(),
      groups,
    });
  });

  return router;
}
