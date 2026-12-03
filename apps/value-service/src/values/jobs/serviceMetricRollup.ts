import { instrumentJob } from '@abgov/adsp-service-sdk';
import * as schedule from 'node-schedule';
import { Logger } from 'winston';
import { ServiceMetricRollupMapping } from '../types';
import { ServiceMetricRollupCriteria, ServiceMetricRollupRepository } from '../repository';
import { serviceMetricRollupMappings } from '../serviceMetricRollupMappings';

interface ServiceMetricRollupJobProps {
  logger: Logger;
  repository: ServiceMetricRollupRepository;
  trailingDays: number;
  backfillOnStartup: boolean;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const createServiceMetricRollupJob =
  (
    repository: ServiceMetricRollupRepository,
    logger: Logger,
    mappings: ServiceMetricRollupMapping[] = serviceMetricRollupMappings
  ) =>
  async (
    range = getTrailingCompletedDayRange(3),
    criteria?: ServiceMetricRollupCriteria,
    onTenantRollups?: (rollupsByTenant: Record<string, number>) => void,
    // Checked just before the single write; returning false skips it, for a run that was given up on meanwhile.
    beforeWrite?: () => Promise<boolean>
  ): Promise<number> => {
    const knownTenantServices = await repository.getKnownTenantServices(mappings, criteria);

    if (knownTenantServices.length === 0) {
      logger.info('No known tenant services found for service metric rollups.');
      return 0;
    }

    const rollups = [];
    const rollupsByTenant: Record<string, number> = {};
    for (const day of getDays(range.start, range.end)) {
      for (const { tenant, service } of knownTenantServices) {
        const mapping = mappings.find((candidate) => candidate.service === service);
        if (mapping) {
          rollups.push(await repository.readRollup(day, tenant, mapping));
          rollupsByTenant[tenant] = (rollupsByTenant[tenant] ?? 0) + 1;
        }
      }
    }

    if (beforeWrite && !(await beforeWrite())) {
      logger.warn('Skipped storing service metric rollups for a run that is no longer active.');
      return 0;
    }

    await repository.upsertRollups(rollups);
    logger.info(`Stored ${rollups.length} service metric rollup record(s).`);
    onTenantRollups?.(rollupsByTenant);
    return rollups.length;
  };

export const scheduleServiceMetricRollupJob = async ({
  logger,
  repository,
  trailingDays,
  backfillOnStartup,
}: ServiceMetricRollupJobProps): Promise<void> => {
  const rollupJob = createServiceMetricRollupJob(repository, logger);

  if (backfillOnStartup) {
    void instrumentJob(
      'service-metric-rollup-backfill',
      async () => {
        if (!(await repository.hasRollups())) {
          const historicalRange = await repository.getHistoricalRollupRange(serviceMetricRollupMappings);
          if (historicalRange) {
            await rollupJob(historicalRange);
          }
        }
      },
      { logger }
    )().catch((err) => {
      logger.error(`Error encountered running service metric rollup backfill. ${err}`, {
        context: 'ServiceMetricRollup',
      });
    });
  }

  schedule.scheduleJob(
    '0 2 * * *',
    instrumentJob(
      'service-metric-rollup',
      async () => {
        await rollupJob(getTrailingCompletedDayRange(trailingDays));
      },
      { logger }
    )
  );
  logger.info('Scheduled daily service metric rollup job.');
};

export const runServiceMetricRollupBackfill = async (
  repository: ServiceMetricRollupRepository,
  logger: Logger,
  mappings: ServiceMetricRollupMapping[] = serviceMetricRollupMappings
): Promise<number> => {
  const rollupJob = createServiceMetricRollupJob(repository, logger, mappings);

  if (await repository.hasRollups()) {
    return 0;
  }

  const historicalRange = await repository.getHistoricalRollupRange(mappings);
  return historicalRange ? rollupJob(historicalRange) : 0;
};

export function getTrailingCompletedDayRange(trailingDays: number, now = new Date()): { start: Date; end: Date } {
  const completedYesterday = startOfUtcDay(new Date(now.getTime() - MS_PER_DAY));
  const start = new Date(completedYesterday);
  start.setUTCDate(start.getUTCDate() - Math.max(trailingDays - 1, 0));

  return {
    start,
    end: completedYesterday,
  };
}

export function getDays(start: Date, end: Date): Date[] {
  const days = [];
  for (let day = startOfUtcDay(start); day <= end; day = new Date(day.getTime() + MS_PER_DAY)) {
    days.push(day);
  }

  return days;
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
