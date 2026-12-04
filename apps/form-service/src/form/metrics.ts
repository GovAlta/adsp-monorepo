import type { AdspId } from '@abgov/adsp-service-sdk';
import type { Attributes, Meter } from '@opentelemetry/api';
import { Duration } from 'luxon';
import type { Logger } from 'winston';
import type { FormEntity } from './model';
import type { OutstandingDraftRepository } from './repository';

export type DraftDeletedReason = 'user' | 'lock_expired';

type MetricForm = Pick<FormEntity, 'tenantId' | 'anonymousApplicant' | 'dryRun'> & {
  definition?: { id: string } | null;
};

export interface FormMetrics {
  recordFormCreated(form: MetricForm, submittedOnCreate: boolean): void;
  recordSubmission(form: MetricForm): void;
  recordDraftDeleted(form: MetricForm, reason: DraftDeletedReason): void;
}

export const OUTSTANDING_DRAFTS_REFRESH_INTERVAL = Duration.fromObject({ minutes: 15 });
export const INACTIVE_DRAFT_AGE = Duration.fromObject({ days: 90 });

// Tenant usage reports select on the bare tenant ID rather than the tenant URN.
function toTenantLabel(tenantId: AdspId | string): string {
  return tenantId.toString().split('/').pop();
}

function toApplicantLabel(anonymousApplicant: boolean): string {
  return anonymousApplicant ? 'anonymous' : 'authenticated';
}

function toFormAttributes({ tenantId, anonymousApplicant }: MetricForm): Attributes {
  return { adsp_tenant_id: toTenantLabel(tenantId), applicant: toApplicantLabel(anonymousApplicant) };
}

/**
 * Creates the counters for committed form outcomes. Dry runs are not counted. Without a meter (metrics export not
 * configured) recording is a no-op.
 */
export function createFormMetrics(meter: Meter | undefined): FormMetrics {
  const created = meter?.createCounter('adsp.form.forms.created', {
    description: 'Forms created, including forms submitted in the same request.',
    unit: '{form}',
  });
  const submissions = meter?.createCounter('adsp.form.submissions', {
    description: 'Forms submitted.',
    unit: '{submission}',
  });
  const draftsDeleted = meter?.createCounter('adsp.form.drafts.deleted', {
    description: 'Draft and locked forms deleted by a user or by the expired lock job.',
    unit: '{form}',
  });

  return {
    recordFormCreated: (form, submittedOnCreate) => {
      if (!form.dryRun) {
        created?.add(1, {
          ...toFormAttributes(form),
          definition_id: form.definition?.id,
          submitted_on_create: String(submittedOnCreate),
        });
      }
    },
    recordSubmission: (form) => {
      if (!form.dryRun) {
        submissions?.add(1, { ...toFormAttributes(form), definition_id: form.definition?.id });
      }
    },
    recordDraftDeleted: (form, reason) => {
      if (!form.dryRun) {
        draftsDeleted?.add(1, { ...toFormAttributes(form), reason });
      }
    },
  };
}

export const noopFormMetrics = createFormMetrics(undefined);

export interface OutstandingDraftsGauge {
  refresh(): Promise<void>;
  stop(): void;
}

/**
 * Observes outstanding drafts from a cached aggregate so that metric collection does not query the database. The
 * cache is refreshed on an interval; the value is a shared database count, so each replica reports the same value.
 */
export function createOutstandingDraftsGauge(
  meter: Meter | undefined,
  repository: OutstandingDraftRepository,
  logger: Logger,
  refreshInterval: Duration = OUTSTANDING_DRAFTS_REFRESH_INTERVAL,
): OutstandingDraftsGauge {
  const cache = new Map<string, { attributes: Attributes; value: number }>();
  let refreshing: Promise<void> = null;

  const refresh = (): Promise<void> => {
    refreshing ??= (async () => {
      try {
        const inactiveBefore = new Date(Date.now() - INACTIVE_DRAFT_AGE.toMillis());
        const counts = await repository.countOutstandingDrafts(inactiveBefore);
        // A series that no longer has drafts is reported as 0; omitting it would leave the last value exported.
        cache.forEach((entry) => (entry.value = 0));
        for (const { tenantId, anonymousApplicant, state, count } of counts) {
          const attributes = {
            adsp_tenant_id: toTenantLabel(tenantId),
            applicant: toApplicantLabel(anonymousApplicant),
            state,
          };
          cache.set(JSON.stringify(attributes), { attributes, value: count });
        }
      } catch (err) {
        // The previous counts are kept and the next interval tries again.
        logger.error(`Error encountered counting outstanding drafts. ${err}`, { context: 'FormMetrics' });
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  if (!meter) {
    return { refresh, stop: () => undefined };
  }

  const outstanding = meter.createObservableGauge('adsp.form.drafts.outstanding', {
    description:
      'Draft and locked forms by state, from a cached database count. Each replica reports the same shared count.',
    unit: '{form}',
  });
  outstanding.addCallback((result) => {
    cache.forEach(({ attributes, value }) => result.observe(value, attributes));
  });

  refresh();
  const timer = setInterval(refresh, refreshInterval.toMillis());
  timer.unref();

  return { refresh, stop: () => clearInterval(timer) };
}
