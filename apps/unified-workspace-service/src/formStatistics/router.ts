import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { findTenant } from '../adsp/tenants';
import { logger } from '../logger';

interface DefinitionResult {
  id: string;
  name?: string;
  description?: string;
  created?: string;
  anonymousApply?: boolean;
  applicantRoles?: string[];
  registration?: { enabled?: boolean };
  submissionCount?: number;
}

interface DefinitionPage {
  results?: DefinitionResult[];
  page?: { next?: string };
}

const PAGE_SIZE = 100;
const PAGE_TIMEOUT_MS = 30_000;

function accessOf({ anonymousApply, registration }: DefinitionResult): 'anonymous' | 'restricted' | 'signed-in' {
  if (anonymousApply) return 'anonymous';
  return registration?.enabled ? 'restricted' : 'signed-in';
}

async function readDefinitions(tenantId: string, token: string): Promise<DefinitionResult[]> {
  const definitions: DefinitionResult[] = [];
  let after: string | undefined;
  do {
    const query = new URLSearchParams({ tenantId, top: `${PAGE_SIZE}`, ...(after ? { after } : {}) });
    const page = await adspGet<DefinitionPage>(
      `${serviceUrl('form-service:v1')}/definitions?${query}`,
      token,
      PAGE_TIMEOUT_MS,
    );
    definitions.push(...(page.results ?? []));
    after = page.page?.next;
  } while (after);
  return definitions;
}

export function createFormStatisticsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { tenantRealm } = req.query;
    if (typeof tenantRealm !== 'string' || !tenantRealm) {
      return res.status(400).json({ error: 'tenantRealm query param required' });
    }

    try {
      const tenant = await findTenant(tenantRealm);
      if (!tenant) {
        return res.status(404).json({ error: 'Tenant not found' });
      }

      const results = await readDefinitions(tenant.id, await getServiceToken());
      return res.json({
        definitions: results.map((definition) => ({
          id: definition.id,
          name: definition.name ?? definition.id,
          description: definition.description ?? '',
          lastUpdated: definition.created ?? null,
          access: accessOf(definition),
          applicantRoles: definition.applicantRoles ?? [],
          tenantName: tenant.name,
          tenantRealm: tenant.realm,
          submissionCount: typeof definition.submissionCount === 'number' ? definition.submissionCount : null,
        })),
      });
    } catch (err) {
      logger.warn(`Form definitions of tenant '${tenantRealm}' not read: ${err}`);
      return res.status(502).json({ error: 'Failed to fetch form definitions', detail: (err as Error).message });
    }
  });

  return router;
}
