import { TENANT_METRIC_LABEL, toTenantMetricLabel } from '@abgov/adsp-service-sdk';
import type { Attributes, Meter } from '@opentelemetry/api';
import type { Logger } from 'winston';
import type { TenantRepository } from './repository';

export const TENANT_INFO_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export interface TenantInfoGauge {
  refresh(): Promise<void>;
  stop(): void;
}

/**
 * Observes one series per tenant with the tenant name as a label, so dashboards can show names instead of tenant IDs.
 * The tenants are read from a cached list that is refreshed on an interval, so metric collection does not query the
 * database. Without a meter (metrics export not configured) it is a no-op.
 */
export function createTenantInfoGauge(
  meter: Meter | undefined,
  repository: Pick<TenantRepository, 'find'>,
  logger: Logger,
  refreshIntervalMs: number = TENANT_INFO_REFRESH_INTERVAL_MS,
): TenantInfoGauge {
  if (!meter) {
    return { refresh: () => Promise.resolve(), stop: () => undefined };
  }

  const cache = new Map<string, { attributes: Attributes; value: number }>();
  let refreshing: Promise<void> = null;

  const refresh = (): Promise<void> => {
    refreshing ??= (async () => {
      try {
        const tenants = await repository.find();
        // A series that was observed stays exported with its last value, so a renamed or deleted tenant's series is
        // reported as 0 rather than omitted.
        cache.forEach((entry) => (entry.value = 0));
        for (const { id, name } of tenants) {
          const attributes = { [TENANT_METRIC_LABEL]: toTenantMetricLabel(id), adsp_tenant_name: name };
          cache.set(JSON.stringify(attributes), { attributes, value: 1 });
        }
      } catch (err) {
        // The previous tenants are kept and the next interval tries again.
        logger.error(`Error encountered reading tenants for the tenant info metric. ${err}`, {
          context: 'TenantMetrics',
        });
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  const info = meter.createObservableGauge('adsp.tenant.info', {
    description: 'One series per tenant, value 1, with the tenant name as a label.',
    unit: '{tenant}',
  });
  info.addCallback((result) => {
    cache.forEach(({ attributes, value }) => result.observe(value, attributes));
  });

  refresh();
  const timer = setInterval(refresh, refreshIntervalMs);
  timer.unref();

  return { refresh, stop: () => clearInterval(timer) };
}
