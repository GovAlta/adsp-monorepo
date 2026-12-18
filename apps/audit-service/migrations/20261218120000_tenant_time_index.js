/* eslint-disable no-undef */

// Serves reads across every namespace of a tenant, newest first, without sorting the tenant's whole time window.
// Built concurrently so audit writes aren't blocked, which Postgres only allows outside a transaction.
exports.config = { transaction: false };

// A concurrent build that fails leaves an invalid index behind; this runs only until it succeeds, so any index found
// here is that leftover and is dropped before building again.
exports.up = async function (knex) {
  await knex.raw('DROP INDEX CONCURRENTLY IF EXISTS ix_audit_events_tenant_time');
  await knex.raw(
    'CREATE INDEX CONCURRENTLY ix_audit_events_tenant_time ON audit_events (tenant_id, occurred_at DESC, id DESC)',
  );
};

exports.down = function (knex) {
  return knex.raw('DROP INDEX CONCURRENTLY IF EXISTS ix_audit_events_tenant_time');
};
