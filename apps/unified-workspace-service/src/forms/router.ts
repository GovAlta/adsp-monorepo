import { Router } from 'express';
import { FORM_ADMIN, refuseMissingRole, resolveTenantScope } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface TenantResult {
  id: string;
  name: string;
  realm: string;
}

interface FormDefinition {
  id: string;
  name: string;
  tenantName: string;
  tenantId: string;
  submissionCount: number;
  dispositionCount?: number;
  createdAt: string;
  status: 'published' | 'draft' | 'archived';
}

interface AdspFormDef {
  id: string;
  name: string;
  status?: string;
  submissionCount?: number;
  dispositionCount?: number;
  created?: string;
  createdAt?: string;
}

interface AdspFormsResponse {
  results?: AdspFormDef[];
  page?: { total?: number };
}

export function createFormsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    try {
      const token = await getServiceToken();
      const tenantsData = await adspGet<{ results: TenantResult[] }>(
        `${serviceUrl('tenant-service:v2')}/tenants`,
        token,
      );
      const scope = await resolveTenantScope(req.user, FORM_ADMIN);
      const tenants = tenantsData.results.filter((t) => scope.allows(t));
      if (tenants.length === 0) {
        return refuseMissingRole(res, FORM_ADMIN);
      }

      const forms: FormDefinition[] = [];
      await Promise.allSettled(
        tenants.map(async (t) => {
          try {
            const data = await adspGet<AdspFormsResponse>(
              `${serviceUrl('form-service:v1')}/forms?tenantId=${encodeURIComponent(t.id)}&top=100`,
              token,
            );
            const list: AdspFormDef[] = data.results ?? [];
            for (const f of list) {
              forms.push({
                id: f.id,
                name: f.name ?? f.id,
                tenantName: t.name,
                tenantId: t.realm,
                submissionCount: f.submissionCount ?? 0,
                dispositionCount: f.dispositionCount,
                createdAt: f.created ?? f.createdAt ?? new Date().toISOString(),
                status: (f.status as FormDefinition['status']) ?? 'published',
              });
            }
          } catch {
            // A tenant whose forms can't be read is left out of the list.
          }
        }),
      );

      return res.json({ forms, total: forms.length });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch forms', detail: (err as Error).message });
    }
  });

  return router;
}
