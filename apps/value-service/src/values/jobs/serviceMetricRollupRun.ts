import { AdspId, AuditService, instrumentJob, User } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { auditValue, ServiceMetricRollupTriggeredAuditAction, toRollupAuditDetails } from '../audit';
import { ServiceMetricRollupJob, ServiceMetricRollupJobRepository, ServiceMetricRollupRepository } from '../repository';
import { createServiceMetricRollupJob } from './serviceMetricRollup';

export const SERVICE_METRIC_ROLLUP_JOB_INTERRUPTED =
  'Interrupted before it finished, for example by a service restart. The rollup is safe to run again.';

interface RunProps {
  logger: Logger;
  repository: ServiceMetricRollupRepository;
  jobRepository: ServiceMetricRollupJobRepository;
  auditService: AuditService;
  user: User;
  job: ServiceMetricRollupJob;
}

// Runs an on-demand rollup off the request, moving its job record through running to completed or failed.
// The rollup writes once at the end and is an upsert, so a run that dies part way writes nothing and can be re-run.
export function runServiceMetricRollupJob({
  logger,
  repository,
  jobRepository,
  auditService,
  user,
  job,
}: RunProps): Promise<void> {
  const context = { context: 'ServiceMetricRollupRun', jobId: job.id, tenant: job.tenant ?? 'all' };
  return instrumentJob(
    'service-metric-rollup-run',
    async () => {
      try {
        await jobRepository.update(job.id, 'running');
        const rollupsByTenant: Record<string, number> = {};
        const rollupCount = await createServiceMetricRollupJob(repository, logger)(
          job.range,
          { tenant: job.tenant },
          (counts) => Object.assign(rollupsByTenant, counts),
        );

        // A rollup across all tenants is audited once per tenant it rolled up, since an event is recorded to a tenant.
        const auditedTenants = job.tenant
          ? { [job.tenant]: rollupsByTenant[job.tenant] ?? rollupCount }
          : rollupsByTenant;
        for (const [auditedTenant, count] of Object.entries(auditedTenants)) {
          auditValue(
            auditService,
            logger,
            ServiceMetricRollupTriggeredAuditAction,
            user,
            toAuditTenantId(auditedTenant),
            toRollupAuditDetails(
              { start: formatDay(job.range.start), end: formatDay(job.range.end) },
              count,
              auditedTenant,
            ),
          );
        }

        await jobRepository.update(job.id, 'completed', rollupCount);
        logger.info(`Service metric rollup job completed with ${rollupCount} rollup(s).`, context);
      } catch (err) {
        logger.error(`Service metric rollup job failed. ${err}`, context);
        await jobRepository
          .update(job.id, 'failed', undefined, `${err instanceof Error ? err.message : err}`)
          .catch((updateErr) => logger.error(`Could not record the failed job. ${updateErr}`, context));
        // Rethrown so instrumentJob records the run as an error.
        throw err;
      }
    },
    { logger, attributes: { 'adsp.job.id': job.id } },
  )();
}

// Fails jobs that were queued or running when a replica stopped, so a poller is told rather than left waiting.
// Only jobs older than the timeout are failed, since another replica may still be running a newer one.
export async function failInterruptedServiceMetricRollupJobs(
  jobRepository: ServiceMetricRollupJobRepository,
  logger: Logger,
  timeoutMinutes: number,
  now = new Date(),
): Promise<number> {
  const failed = await jobRepository.failStale(
    new Date(now.getTime() - timeoutMinutes * 60 * 1000),
    SERVICE_METRIC_ROLLUP_JOB_INTERRUPTED,
  );
  if (failed > 0) {
    logger.warn(`Marked ${failed} interrupted service metric rollup job(s) as failed.`, {
      context: 'ServiceMetricRollupRun',
    });
  }
  return failed;
}

const FINISHED_JOB_RETENTION_DAYS = 30;

// Drops finished jobs once they are old enough that nobody is still polling them.
export async function deleteOldServiceMetricRollupJobs(
  jobRepository: ServiceMetricRollupJobRepository,
  logger: Logger,
  now = new Date(),
): Promise<number> {
  const deleted = await jobRepository.deleteFinished(
    new Date(now.getTime() - FINISHED_JOB_RETENTION_DAYS * 24 * 60 * 60 * 1000),
  );
  if (deleted > 0) {
    logger.info(`Deleted ${deleted} finished service metric rollup job(s).`, { context: 'ServiceMetricRollupRun' });
  }
  return deleted;
}

export function formatDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}

function toAuditTenantId(tenant?: string): AdspId | undefined {
  try {
    return tenant ? AdspId.parse(tenant) : undefined;
  } catch {
    return undefined;
  }
}
