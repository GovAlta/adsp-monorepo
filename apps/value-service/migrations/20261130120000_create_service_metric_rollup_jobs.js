/* eslint-disable no-undef */ // clean-code-ignore: RULE-19 — covered by src/timescale/service-metric-rollup-jobs-migration.spec.ts, where the other migration specs live.

// One row per on-demand service metric rollup, so the caller can poll the run it started. A null tenant
// is a core user's run across all tenants.
exports.up = async function (knex) {
  await knex.schema.createTable('service_metric_rollup_jobs', function (table) {
    table.uuid('id').primary();
    table.string('tenant').nullable();
    table.string('created_by_id').notNullable();
    table.string('created_by_name').notNullable();
    table.timestamp('range_start').notNullable();
    table.timestamp('range_end').notNullable();
    table.string('status').notNullable();
    table.integer('rollups').nullable();
    table.text('error').nullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());

    table.index(['status', 'created_at'], 'idx_service_metric_rollup_jobs_status');
  });
};

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('service_metric_rollup_jobs');
};
