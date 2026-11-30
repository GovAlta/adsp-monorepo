import { JobStatus } from '@core-services/job-common';
import { Knex } from 'knex';
import { randomUUID } from 'crypto';
import { RollupDateRange } from '../types';

export interface ServiceMetricRollupJob {
  id: string;
  // Undefined for a core user's run across all tenants.
  tenant?: string;
  createdBy: { id: string; name: string };
  range: RollupDateRange;
  status: JobStatus;
  rollups?: number;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewServiceMetricRollupJob {
  tenant?: string;
  createdBy: { id: string; name: string };
  range: RollupDateRange;
}

export interface ServiceMetricRollupJobRepository {
  create(job: NewServiceMetricRollupJob): Promise<ServiceMetricRollupJob>;
  get(jobId: string): Promise<ServiceMetricRollupJob | null>;
  // Moves a job to status only if it is still in one of from, so a run that was already marked failed
  // cannot later mark itself completed. Returns whether the job moved.
  transition(
    jobId: string,
    from: JobStatus[],
    status: JobStatus,
    outcome?: { rollups?: number; error?: string },
  ): Promise<boolean>;
  // A queued or running job whose range overlaps, for the same tenant or across all tenants.
  findActiveOverlap(range: RollupDateRange, tenant?: string): Promise<ServiceMetricRollupJob | null>;
  // Marks queued or running jobs created before the cutoff as failed, or just jobId when given; returns how many.
  failStale(createdBefore: Date, reason: string, jobId?: string): Promise<number>;
  // Deletes completed or failed jobs last updated before the cutoff; returns how many.
  deleteFinished(updatedBefore: Date): Promise<number>;
}

interface JobRow {
  id: string;
  tenant: string | null;
  created_by_id: string;
  created_by_name: string;
  range_start: Date;
  range_end: Date;
  status: JobStatus;
  rollups: number | null;
  error: string | null;
  created_at: Date;
  updated_at: Date;
}

const TABLE = 'service_metric_rollup_jobs';
const ACTIVE: JobStatus[] = ['queued', 'running'];

export class TimescaleServiceMetricRollupJobRepository implements ServiceMetricRollupJobRepository {
  constructor(private knex: Knex) {}

  async create({ tenant, createdBy, range }: NewServiceMetricRollupJob): Promise<ServiceMetricRollupJob> {
    const [row] = await this.knex<JobRow>(TABLE)
      .insert({
        id: randomUUID(),
        tenant: tenant ?? null,
        created_by_id: createdBy.id,
        created_by_name: createdBy.name,
        range_start: range.start,
        range_end: range.end,
        status: 'queued',
      })
      .returning('*');
    return toJob(row);
  }

  async get(jobId: string): Promise<ServiceMetricRollupJob | null> {
    const row = await this.knex<JobRow>(TABLE).where({ id: jobId }).first();
    return row ? toJob(row) : null;
  }

  async transition(
    jobId: string,
    from: JobStatus[],
    status: JobStatus,
    { rollups, error }: { rollups?: number; error?: string } = {},
  ): Promise<boolean> {
    const updated = await this.knex<JobRow>(TABLE)
      .where({ id: jobId })
      .whereIn('status', from)
      .update({
        status,
        ...(rollups !== undefined ? { rollups } : {}),
        ...(error !== undefined ? { error } : {}),
        updated_at: this.knex.fn.now() as unknown as Date,
      });
    return updated > 0;
  }

  async findActiveOverlap(range: RollupDateRange, tenant?: string): Promise<ServiceMetricRollupJob | null> {
    const query = this.knex<JobRow>(TABLE)
      .whereIn('status', ACTIVE)
      .where('range_start', '<=', range.end)
      .where('range_end', '>=', range.start);
    // An all-tenant run overlaps every tenant's run, and a tenant's run overlaps an all-tenant one.
    if (tenant) {
      query.where((builder) => builder.whereNull('tenant').orWhere('tenant', tenant));
    }
    const row = await query.orderBy('created_at', 'asc').first();
    return row ? toJob(row) : null;
  }

  async failStale(createdBefore: Date, reason: string, jobId?: string): Promise<number> {
    const query = this.knex<JobRow>(TABLE).whereIn('status', ACTIVE).where('created_at', '<', createdBefore);
    if (jobId) {
      query.where({ id: jobId });
    }
    return query.update({ status: 'failed', error: reason, updated_at: this.knex.fn.now() as unknown as Date });
  }

  async deleteFinished(updatedBefore: Date): Promise<number> {
    return this.knex<JobRow>(TABLE).whereNotIn('status', ACTIVE).where('updated_at', '<', updatedBefore).delete();
  }
}

function toJob(row: JobRow): ServiceMetricRollupJob {
  return {
    id: row.id,
    tenant: row.tenant ?? undefined,
    createdBy: { id: row.created_by_id, name: row.created_by_name },
    range: { start: new Date(row.range_start), end: new Date(row.range_end) },
    status: row.status,
    rollups: row.rollups ?? undefined,
    error: row.error ?? undefined,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}
