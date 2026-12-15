import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { Logger } from 'winston';
import { createTenantInfoGauge, TENANT_INFO_REFRESH_INTERVAL_MS, TenantInfoGauge } from './metrics';

describe('createTenantInfoGauge', () => {
  const logger = { error: jest.fn() } as unknown as Logger;
  const repository = { find: jest.fn() };
  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;
  let gauge: TenantInfoGauge;

  const aTenant = (id: string, name: string) => ({ id, name, realm: `realm-${id}`, status: 'active' });

  async function dataPoints() {
    const { resourceMetrics } = await reader.collect();
    const metric = resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === 'adsp.tenant.info');
    return metric?.dataPoints.map(({ attributes, value }) => ({ attributes, value })) ?? [];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
  });

  afterEach(async () => {
    gauge?.stop();
    gauge = undefined;
    jest.useRealTimers();
    await provider.shutdown();
  });

  it('observes one series per tenant with the bare tenant ID and name', async () => {
    repository.find.mockResolvedValue([
      aTenant('61b246f3b81f800011c1478e', 'Tenant A'),
      aTenant('64d4eef5abc788a358dece8c', 'Tenant B'),
    ]);
    gauge = createTenantInfoGauge(provider.getMeter('tenant-service'), repository, logger);
    // Joins the refresh started on creation rather than querying again.
    await gauge.refresh();

    await dataPoints();
    const points = await dataPoints();

    expect(points).toEqual([
      { attributes: { adsp_tenant_id: '61b246f3b81f800011c1478e', adsp_tenant_name: 'Tenant A' }, value: 1 },
      { attributes: { adsp_tenant_id: '64d4eef5abc788a358dece8c', adsp_tenant_name: 'Tenant B' }, value: 1 },
    ]);
    expect(repository.find).toHaveBeenCalledTimes(1);
    expect(repository.find).toHaveBeenCalledWith();
  });

  it('replaces the tenants on refresh and reports 0 for a renamed or deleted tenant', async () => {
    repository.find
      .mockResolvedValueOnce([aTenant('tenant-a', 'Tenant A'), aTenant('tenant-b', 'Tenant B')])
      .mockResolvedValueOnce([aTenant('tenant-a', 'Renamed A'), aTenant('tenant-c', 'Tenant C')]);
    gauge = createTenantInfoGauge(provider.getMeter('tenant-service'), repository, logger);
    await gauge.refresh();
    await dataPoints();

    await gauge.refresh();

    expect(await dataPoints()).toEqual([
      { attributes: { adsp_tenant_id: 'tenant-a', adsp_tenant_name: 'Tenant A' }, value: 0 },
      { attributes: { adsp_tenant_id: 'tenant-b', adsp_tenant_name: 'Tenant B' }, value: 0 },
      { attributes: { adsp_tenant_id: 'tenant-a', adsp_tenant_name: 'Renamed A' }, value: 1 },
      { attributes: { adsp_tenant_id: 'tenant-c', adsp_tenant_name: 'Tenant C' }, value: 1 },
    ]);
  });

  it('logs a failed refresh and keeps the previous tenants', async () => {
    repository.find.mockResolvedValueOnce([aTenant('tenant-a', 'Tenant A')]).mockRejectedValueOnce(new Error('oops'));
    gauge = createTenantInfoGauge(provider.getMeter('tenant-service'), repository, logger);
    await gauge.refresh();

    await expect(gauge.refresh()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('oops'), { context: 'TenantMetrics' });
    expect(await dataPoints()).toEqual([
      { attributes: { adsp_tenant_id: 'tenant-a', adsp_tenant_name: 'Tenant A' }, value: 1 },
    ]);
  });

  it('refreshes on the interval', async () => {
    jest.useFakeTimers();
    repository.find.mockResolvedValue([]);
    gauge = createTenantInfoGauge(provider.getMeter('tenant-service'), repository, logger);
    await gauge.refresh();
    expect(repository.find).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(TENANT_INFO_REFRESH_INTERVAL_MS);

    expect(repository.find).toHaveBeenCalledTimes(2);
  });

  it('does not query or observe without a meter', async () => {
    gauge = createTenantInfoGauge(undefined, repository, logger);

    await expect(gauge.refresh()).resolves.toBeUndefined();

    expect(repository.find).not.toHaveBeenCalled();
    expect(await dataPoints()).toEqual([]);
  });
});
