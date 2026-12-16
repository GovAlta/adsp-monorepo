import { directoryEntries, findServiceUrl } from '../adsp/directory';

export type CatalogueAccess = 'everyone' | 'platform';
export type CatalogueCategory = 'app' | 'documentation' | 'service' | 'infrastructure' | 'workspace';

export interface CatalogueEntry {
  id: string;
  name: string;
  description: string;
  category: CatalogueCategory;
  access: CatalogueAccess;
  url: string;
  internal?: boolean;
}

interface DirectorySource {
  service: string;
  name: string;
  description: string;
  category: CatalogueCategory;
  access: CatalogueAccess;
}

const DIRECTORY_SOURCES: DirectorySource[] = [
  {
    service: 'subscriber-app',
    name: 'Subscriber App',
    description: 'Manage your notification subscriptions.',
    category: 'app',
    access: 'everyone',
  },
  {
    service: 'status-app',
    name: 'Status Page',
    description: 'See the current status of ADSP applications and services.',
    category: 'app',
    access: 'everyone',
  },
  {
    service: 'form-app',
    name: 'Form App',
    description: 'Fill in and submit forms.',
    category: 'app',
    access: 'everyone',
  },
  {
    service: 'project-planner-app',
    name: 'Project Planner',
    description: 'Plan a digital solution on the platform.',
    category: 'app',
    access: 'everyone',
  },
  {
    service: 'tenant-app',
    name: 'Tenant Management',
    description: 'Manage a tenant and its configuration, users and services.',
    category: 'app',
    access: 'platform',
  },
  {
    service: 'form-admin-app',
    name: 'Form Admin',
    description: 'Design and administer forms and their submissions.',
    category: 'app',
    access: 'platform',
  },
  {
    service: 'task-app',
    name: 'Task Admin',
    description: 'Administer task queues and the tasks in them.',
    category: 'app',
    access: 'platform',
  },
  {
    service: 'api-doc-service',
    name: 'API Reference',
    description: 'Browse the API reference for ADSP services.',
    category: 'documentation',
    access: 'everyone',
  },
];

const DOCUMENTATION: Array<Omit<CatalogueEntry, 'category' | 'access'>> = [
  {
    id: 'docs-developer',
    name: 'ADSP Developer Docs',
    description: 'Guides for building on the Alberta Digital Service Platform.',
    url: 'https://govalta.github.io/adsp-monorepo',
  },
  {
    id: 'docs-deployment',
    name: 'Deployment Guide',
    description: 'How ADSP is deployed and configured.',
    url: 'https://govalta.github.io/adsp-monorepo/platform/deployment.html',
  },
  {
    id: 'docs-architecture',
    name: 'Architecture Docs',
    description: 'How the platform services fit together.',
    url: 'https://govalta.github.io/adsp-monorepo/architecture.html',
  },
];

const SERVICE_DESCRIPTIONS: Record<string, string> = {
  'form-service': 'Build and manage digital forms.',
  'file-service': 'Secure file storage and retrieval.',
  'notification-service': 'Multi-channel notifications.',
  'pdf-service': 'Generate PDFs from templates.',
  'event-service': 'Domain event routing and logging.',
  'status-service': 'Application status and health tracking.',
  'tenant-service': 'Multi-tenant management.',
  'directory-service': 'Service discovery and registration.',
  'configuration-service': 'Tenant-scoped configuration storage.',
};

const DEFAULT_SERVICE_DESCRIPTION = 'ADSP platform service.';

function serviceLabel(service: string): string {
  return service
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function httpsUrl(value: string | undefined): string | null {
  return value?.startsWith('https://') ? value : null;
}

function directoryEntriesFor(): CatalogueEntry[] {
  return DIRECTORY_SOURCES.flatMap((source) => {
    const url = findServiceUrl(source.service);
    return url
      ? [
          {
            id: source.service,
            name: source.name,
            description: source.description,
            category: source.category,
            access: source.access,
            url,
          },
        ]
      : [];
  });
}

function serviceEntries(): CatalogueEntry[] {
  return directoryEntries()
    .filter((entry) => entry.service.endsWith('-service') && !entry.service.includes(':'))
    .filter((entry) => !DIRECTORY_SOURCES.some((source) => source.service === entry.service))
    .map((entry) => ({
      id: entry.service,
      name: serviceLabel(entry.service),
      description: SERVICE_DESCRIPTIONS[entry.service] ?? DEFAULT_SERVICE_DESCRIPTION,
      category: 'service' as const,
      access: 'platform' as const,
      url: entry.url,
    }));
}

function documentationEntries(): CatalogueEntry[] {
  return DOCUMENTATION.map((entry) => ({ ...entry, category: 'documentation', access: 'everyone' }));
}

function infrastructureEntries(): CatalogueEntry[] {
  const keycloak = findServiceUrl('access-service');
  const grafana = httpsUrl(process.env.GRAFANA_URL);
  const rabbitmq = httpsUrl(process.env.RABBITMQ_URL);
  const entries: CatalogueEntry[] = [];

  if (keycloak) {
    entries.push({
      id: 'keycloak-console',
      name: 'Keycloak Console',
      description: 'Administer realms, users and roles.',
      category: 'infrastructure',
      access: 'platform',
      url: `${keycloak}/auth/admin`,
    });
  }
  if (grafana) {
    entries.push({
      id: 'grafana',
      name: 'Grafana',
      description: 'Operational Excellence dashboards for the platform.',
      category: 'infrastructure',
      access: 'platform',
      url: grafana,
    });
  }
  if (rabbitmq) {
    entries.push({
      id: 'rabbitmq',
      name: 'RabbitMQ',
      description: 'Inspect the event service message broker.',
      category: 'infrastructure',
      access: 'platform',
      url: rabbitmq,
    });
  }
  return entries;
}

function workspaceEntries(): CatalogueEntry[] {
  return [
    {
      id: 'service-adoption',
      name: 'Service Adoption',
      description: 'See which tenants use which ADSP services.',
      category: 'workspace',
      access: 'platform',
      url: '#adoption',
      internal: true,
    },
  ];
}

export function buildCatalogue(platformUser: boolean): CatalogueEntry[] {
  return [
    ...directoryEntriesFor(),
    ...documentationEntries(),
    ...serviceEntries(),
    ...infrastructureEntries(),
    ...workspaceEntries(),
  ].filter((entry) => entry.access === 'everyone' || platformUser);
}
