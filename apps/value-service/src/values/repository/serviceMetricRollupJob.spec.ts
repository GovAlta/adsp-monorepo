import { Knex } from 'knex';
import { TimescaleServiceMetricRollupJobRepository } from './serviceMetricRollupJob';

function createBuilder(result: unknown) {
  const builder = {
    insert: jest.fn(() => builder),
    returning: jest.fn(() => Promise.resolve(result)),
    where: jest.fn((...args: unknown[]) => {
      if (typeof args[0] === 'function') {
        (args[0] as (b: typeof builder) => void)(builder);
      }
      return builder;
    }),
    whereIn: jest.fn(() => builder),
    whereNotIn: jest.fn(() => builder),
    whereNull: jest.fn(() => builder),
    orWhere: jest.fn(() => builder),
    orderBy: jest.fn(() => builder),
    first: jest.fn(() => Promise.resolve(result)),
    update: jest.fn(() => Promise.resolve(result)),
    delete: jest.fn(() => Promise.resolve(result)),
  };
  return builder;
}

function createKnex(result: unknown) {
  const builder = createBuilder(result);
  const knex = jest.fn(() => builder) as unknown as jest.Mock & { fn: { now: jest.Mock } };
  knex.fn = { now: jest.fn(() => 'now') };
  return { knex: knex as unknown as Knex, builder, mock: knex };
}

describe('TimescaleServiceMetricRollupJobRepository', () => {
  const day = new Date('2026-08-23T00:00:00.000Z');
  const row = {
    id: 'job-1',
    tenant: null,
    created_by_id: 'user-1',
    created_by_name: 'User One',
    range_start: day,
    range_end: day,
    status: 'queued',
    rollups: null,
    error: null,
    created_at: day,
    updated_at: day,
  };
  const job = {
    id: 'job-1',
    tenant: undefined,
    createdBy: { id: 'user-1', name: 'User One' },
    range: { start: day, end: day },
    status: 'queued',
    rollups: undefined,
    error: undefined,
    createdAt: day,
    updatedAt: day,
  };

  it('creates a queued job and maps the row back', async () => {
    const { knex, builder, mock } = createKnex([row]);
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    const created = await repository.create({
      createdBy: { id: 'user-1', name: 'User One' },
      range: { start: day, end: day },
    });

    expect(mock).toHaveBeenCalledWith('service_metric_rollup_jobs');
    expect(builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.any(String),
        tenant: null,
        created_by_id: 'user-1',
        range_start: day,
        range_end: day,
        status: 'queued',
      }),
    );
    expect(created).toEqual(job);
  });

  it('gets a job by id, or null', async () => {
    const found = createKnex({ ...row, tenant: 'tenant-a', status: 'completed', rollups: 3 });
    await expect(new TimescaleServiceMetricRollupJobRepository(found.knex).get('job-1')).resolves.toEqual({
      ...job,
      tenant: 'tenant-a',
      status: 'completed',
      rollups: 3,
    });
    expect(found.builder.where).toHaveBeenCalledWith({ id: 'job-1' });

    const missing = createKnex(undefined);
    await expect(new TimescaleServiceMetricRollupJobRepository(missing.knex).get('job-2')).resolves.toBeNull();
  });

  it('moves a job only from the expected status, with only the fields it is given', async () => {
    const { knex, builder } = createKnex(1);
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    await expect(repository.transition('job-1', ['queued'], 'running')).resolves.toBe(true);
    expect(builder.whereIn).toHaveBeenLastCalledWith('status', ['queued']);
    expect(builder.update).toHaveBeenLastCalledWith({ status: 'running', updated_at: 'now' });

    await repository.transition('job-1', ['running'], 'failed', { error: 'boom' });
    expect(builder.update).toHaveBeenLastCalledWith({ status: 'failed', error: 'boom', updated_at: 'now' });

    await repository.transition('job-1', ['running'], 'completed', { rollups: 0 });
    expect(builder.update).toHaveBeenLastCalledWith({ status: 'completed', rollups: 0, updated_at: 'now' });
  });

  it('reports when a job was not in the expected status', async () => {
    const { knex } = createKnex(0);
    await expect(
      new TimescaleServiceMetricRollupJobRepository(knex).transition('job-1', ['running'], 'completed'),
    ).resolves.toBe(false);
  });

  it('finds an active overlapping job for a tenant, counting runs across all tenants', async () => {
    const { knex, builder } = createKnex({ ...row, status: 'running' });
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    const found = await repository.findActiveOverlap({ start: day, end: day }, 'tenant-a');

    expect(found?.status).toBe('running');
    expect(builder.whereIn).toHaveBeenCalledWith('status', ['queued', 'running']);
    expect(builder.where).toHaveBeenCalledWith('range_start', '<=', day);
    expect(builder.where).toHaveBeenCalledWith('range_end', '>=', day);
    expect(builder.whereNull).toHaveBeenCalledWith('tenant');
    expect(builder.orWhere).toHaveBeenCalledWith('tenant', 'tenant-a');
  });

  it('does not filter by tenant for a run across all tenants', async () => {
    const { knex, builder } = createKnex(undefined);
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    await expect(repository.findActiveOverlap({ start: day, end: day })).resolves.toBeNull();
    expect(builder.whereNull).not.toHaveBeenCalled();
  });

  it('fails stale active jobs with the reason', async () => {
    const { knex, builder } = createKnex(2);
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    await expect(repository.failStale(day, 'interrupted')).resolves.toBe(2);
    expect(builder.whereIn).toHaveBeenCalledWith('status', ['queued', 'running']);
    expect(builder.where).toHaveBeenCalledWith('created_at', '<', day);
    expect(builder.update).toHaveBeenCalledWith({ status: 'failed', error: 'interrupted', updated_at: 'now' });
    expect(builder.where).not.toHaveBeenCalledWith({ id: expect.anything() });
  });

  it('can fail just one stale job', async () => {
    const { knex, builder } = createKnex(1);
    await new TimescaleServiceMetricRollupJobRepository(knex).failStale(day, 'interrupted', 'job-1');
    expect(builder.where).toHaveBeenCalledWith({ id: 'job-1' });
  });

  it('deletes finished jobs last updated before the cutoff', async () => {
    const { knex, builder } = createKnex(4);
    const repository = new TimescaleServiceMetricRollupJobRepository(knex);

    await expect(repository.deleteFinished(day)).resolves.toBe(4);
    expect(builder.whereNotIn).toHaveBeenCalledWith('status', ['queued', 'running']);
    expect(builder.where).toHaveBeenCalledWith('updated_at', '<', day);
    expect(builder.delete).toHaveBeenCalled();
  });
});
