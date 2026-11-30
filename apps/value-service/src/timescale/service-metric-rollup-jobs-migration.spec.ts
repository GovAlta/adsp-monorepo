/* eslint-disable @typescript-eslint/no-explicit-any */
// Marks the file as a module so its top-level names don't collide with other specs.
export {};

const migration = require('../../migrations/20261130120000_create_service_metric_rollup_jobs');

const createKnex = () => {
  const columns: string[] = [];
  const calls: string[] = [];
  const chain: any = new Proxy(
    {},
    {
      get:
        (_target, property) =>
        (...args: unknown[]) => {
          if (['uuid', 'string', 'text', 'timestamp', 'integer'].includes(String(property))) {
            columns.push(String(args[0]));
          }
          calls.push(String(property));
          return chain;
        },
    },
  );
  const operations: string[] = [];
  const knex = {
    fn: { now: () => 'now()' },
    schema: {
      createTable: jest.fn((name: string, build: (table: unknown) => void) => {
        build(chain);
        operations.push(`createTable:${name}`);
        return Promise.resolve();
      }),
      dropTableIfExists: jest.fn((name: string) => {
        operations.push(`dropTableIfExists:${name}`);
        return Promise.resolve();
      }),
    },
  };
  return { knex, columns, calls, operations };
};

describe('service metric rollup jobs migration', () => {
  it('creates the jobs table with an id key and a status index', async () => {
    const { knex, columns, calls, operations } = createKnex();

    await migration.up(knex);

    expect(operations).toEqual(['createTable:service_metric_rollup_jobs']);
    expect(columns).toEqual([
      'id',
      'tenant',
      'created_by_id',
      'created_by_name',
      'range_start',
      'range_end',
      'status',
      'rollups',
      'error',
      'created_at',
      'updated_at',
    ]);
    expect(calls).toContain('primary');
    expect(calls).toContain('index');
  });

  it('drops the table on the way down', async () => {
    const { knex, operations } = createKnex();

    await migration.down(knex);

    expect(operations).toEqual(['dropTableIfExists:service_metric_rollup_jobs']);
  });
});
