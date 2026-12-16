import axios from 'axios';
import { serviceUrl } from '../adsp/directory';

interface CatalogListing {
  application: string;
  actions?: Array<{ name: string }>;
}

export interface AuditService {
  namespace: string;
  actions: string[];
}

// Without a tenant, audit-service lists the core services' actions; with one, that tenant's own services too.
export async function readCatalog(token: string, tenantId?: string): Promise<AuditService[]> {
  const query = tenantId ? `?${new URLSearchParams({ tenantId })}` : '';
  const { data } = await axios.get<CatalogListing[]>(`${serviceUrl('audit-service:v1')}/actions${query}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    timeout: 10_000,
  });
  return data.map(({ application, actions = [] }) => ({
    namespace: application,
    actions: actions.map(({ name }) => name).sort(),
  }));
}
