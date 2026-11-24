import { EventEmitter } from 'events';
import { Pool } from 'pg';
import type { Logger } from 'winston';

export type ModelCallOutcome = 'ok' | 'rate_limited' | 'refused' | 'error';

/** One call on the shared model key, or a message the service turned away before any call. */
export interface ModelCallRecord {
  tenantId?: string;
  tenantName?: string;
  agent?: string;
  userId?: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** ok: the call was answered; rate_limited: MaaS refused it; refused: our own budget turned the message away. */
  outcome: ModelCallOutcome;
  /** MaaS's own count when it refused the call, which includes every user of the key, such as other environments. */
  reported?: { used: number; limit: number; window: string };
}

export interface UsageTotals {
  tokens: number;
  calls: number;
}

export interface UsageBreakdown {
  tokensLast5Minutes: number;
  tokensLastHour: number;
  callsLastHour: number;
}

export interface LimitHit {
  at: string;
  outcome: 'rate_limited' | 'refused';
  agent?: string;
  tenantName?: string;
  reported?: ModelCallRecord['reported'];
}

/** MaaS limits a key's tokens in five-minute windows. */
export interface KeyUsageLimits {
  per5Minutes: number;
}

export interface KeyUsageSummary {
  generatedAt: string;
  /** The key's limits as configured for this service; 0 is not set. */
  limits: KeyUsageLimits;
  last5Minutes: UsageTotals;
  lastHour: UsageTotals;
  last24Hours: UsageTotals;
  /** Tokens in each of the last 60 minutes, oldest first. */
  perMinute: { minute: string; tokens: number }[];
  /** Agents and tenants with calls in the last hour, busiest first. Calls made outside a message have no agent. */
  agents: ({ agent: string | null } & UsageBreakdown)[];
  tenants: ({ tenantId: string | null; tenantName: string | null } & UsageBreakdown)[];
  limitHits: {
    maasLastHour: number;
    budgetLastHour: number;
    errorsLastHour: number;
    latest?: LimitHit;
  };
}

export interface UsageLedger extends EventEmitter {
  /** The key's limits as configured for this service; 0 is not set. */
  readonly limits: KeyUsageLimits;
  /** Records a call without waiting; a failure to record is logged and never fails the call. */
  record(call: ModelCallRecord): void;
  summarize(): Promise<KeyUsageSummary>;
  /** Tokens used in the last 5 minutes: a cheap read for deciding whether there is room. */
  recentTokens(): Promise<RecentTokens>;
  /** Removes calls older than the given number of days and returns how many were removed. */
  prune(retentionDays: number): Promise<number>;
}

export interface RecentTokens {
  last5Minutes: number;
}

/** Emitted with each call once it is recorded. */
export const USAGE_RECORDED_EVENT = 'recorded';

const MINUTE_MS = 60_000;
const BUCKET_MINUTES = 60;

/** The figures a summary is built from, the same whichever store produced them. */
interface SummaryParts {
  now: number;
  last5Minutes: UsageTotals;
  lastHour: UsageTotals;
  last24Hours: UsageTotals;
  minuteTokens: Map<number, number>;
  agents: KeyUsageSummary['agents'];
  tenants: KeyUsageSummary['tenants'];
  limitHits: KeyUsageSummary['limitHits'];
}

function byBusiest(first: UsageBreakdown, second: UsageBreakdown): number {
  return second.tokensLastHour - first.tokensLastHour || second.callsLastHour - first.callsLastHour;
}

function buildSummary(parts: SummaryParts, limits: KeyUsageLimits): KeyUsageSummary {
  const currentMinute = Math.floor(parts.now / MINUTE_MS) * MINUTE_MS;
  const perMinute = Array.from({ length: BUCKET_MINUTES }, (_, index) => {
    const minute = currentMinute - (BUCKET_MINUTES - 1 - index) * MINUTE_MS;
    return { minute: new Date(minute).toISOString(), tokens: parts.minuteTokens.get(minute) ?? 0 };
  });

  return {
    generatedAt: new Date(parts.now).toISOString(),
    limits,
    last5Minutes: parts.last5Minutes,
    lastHour: parts.lastHour,
    last24Hours: parts.last24Hours,
    perMinute,
    agents: [...parts.agents].sort(byBusiest),
    tenants: [...parts.tenants].sort(byBusiest),
    limitHits: parts.limitHits,
  };
}

interface StoredCall extends ModelCallRecord {
  at: number;
}

function totalsOf(calls: StoredCall[]): UsageTotals {
  return {
    tokens: calls.reduce((total, call) => total + (call.totalTokens ?? 0), 0),
    calls: calls.filter((call) => call.outcome === 'ok').length,
  };
}

function breakdownOf(calls: StoredCall[], since5Minutes: number): UsageBreakdown {
  return {
    tokensLast5Minutes: totalsOf(calls.filter((call) => call.at > since5Minutes)).tokens,
    tokensLastHour: totalsOf(calls).tokens,
    callsLastHour: totalsOf(calls).calls,
  };
}

function groupBy(calls: StoredCall[], keyOf: (call: StoredCall) => string): Map<string, StoredCall[]> {
  const groups = new Map<string, StoredCall[]>();
  for (const call of calls) {
    const key = keyOf(call);
    const group = groups.get(key);
    if (group) {
      group.push(call);
    } else {
      groups.set(key, [call]);
    }
  }
  return groups;
}

function minuteTokensOf(calls: StoredCall[]): Map<number, number> {
  const minuteTokens = new Map<number, number>();
  for (const call of calls) {
    const minute = Math.floor(call.at / MINUTE_MS) * MINUTE_MS;
    minuteTokens.set(minute, (minuteTokens.get(minute) ?? 0) + (call.totalTokens ?? 0));
  }
  return minuteTokens;
}

function breakdownsOf(lastHour: StoredCall[], since5Minutes: number) {
  const agents = [...groupBy(lastHour, (call) => call.agent ?? '').values()].map((calls) => ({
    agent: calls[0].agent ?? null,
    ...breakdownOf(calls, since5Minutes),
  }));
  const tenants = [...groupBy(lastHour, (call) => call.tenantId ?? '').values()].map((calls) => ({
    tenantId: calls[0].tenantId ?? null,
    tenantName: calls[calls.length - 1].tenantName ?? null,
    ...breakdownOf(calls, since5Minutes),
  }));
  return { agents, tenants };
}

function limitHitsOf(lastHour: StoredCall[]): KeyUsageSummary['limitHits'] {
  const latest = [...lastHour].reverse().find((call) => call.outcome === 'rate_limited' || call.outcome === 'refused');
  return {
    maasLastHour: lastHour.filter((call) => call.outcome === 'rate_limited').length,
    budgetLastHour: lastHour.filter((call) => call.outcome === 'refused').length,
    errorsLastHour: lastHour.filter((call) => call.outcome === 'error').length,
    ...(latest
      ? {
          latest: {
            at: new Date(latest.at).toISOString(),
            outcome: latest.outcome as LimitHit['outcome'],
            agent: latest.agent,
            tenantName: latest.tenantName,
            reported: latest.reported,
          },
        }
      : {}),
  };
}

const DAY_MS = 24 * 60 * MINUTE_MS;

/** Keeps a day of calls in memory, for a service without a database, such as a local run. */
export class MemoryUsageLedger extends EventEmitter implements UsageLedger {
  // Oldest first, since calls are recorded as they happen.
  private readonly calls: StoredCall[] = [];

  constructor(
    readonly limits: KeyUsageLimits,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  async recentTokens(): Promise<RecentTokens> {
    const now = this.now();
    const last5Minutes = this.calls
      .filter((call) => call.at > now - 5 * MINUTE_MS)
      .reduce((total, call) => total + (call.totalTokens ?? 0), 0);
    return { last5Minutes };
  }

  record(call: ModelCallRecord): void {
    const at = this.now();
    while (this.calls.length && this.calls[0].at <= at - DAY_MS) {
      this.calls.shift();
    }
    this.calls.push({ ...call, at });
    this.emit(USAGE_RECORDED_EVENT, call);
  }

  async summarize(): Promise<KeyUsageSummary> {
    const now = this.now();
    const since = (minutes: number) => this.calls.filter((call) => call.at > now - minutes * MINUTE_MS);
    const lastHour = since(60);

    return buildSummary(
      {
        now,
        last5Minutes: totalsOf(since(5)),
        lastHour: totalsOf(lastHour),
        last24Hours: totalsOf(since(24 * 60)),
        minuteTokens: minuteTokensOf(lastHour),
        ...breakdownsOf(lastHour, now - 5 * MINUTE_MS),
        limitHits: limitHitsOf(lastHour),
      },
      this.limits,
    );
  }

  async prune(): Promise<number> {
    // Memory holds only a day of calls.
    return 0;
  }
}

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS agent_model_usage (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  tenant_id text,
  tenant_name text,
  agent text,
  user_id text,
  model text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  outcome text NOT NULL,
  reported_used integer,
  reported_limit integer,
  reported_window text
);
CREATE INDEX IF NOT EXISTS agent_model_usage_at_idx ON agent_model_usage (at);`;

const INSERT_CALL = `
INSERT INTO agent_model_usage
  (tenant_id, tenant_name, agent, user_id, model, input_tokens, output_tokens, total_tokens, outcome,
   reported_used, reported_limit, reported_window)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`;

const SELECT_TOTALS = `
SELECT
  extract(epoch FROM now()) * 1000 AS now_ms,
  coalesce(sum(total_tokens) FILTER (WHERE at > now() - interval '5 minutes'), 0) AS tokens_5m,
  count(*) FILTER (WHERE outcome = 'ok' AND at > now() - interval '5 minutes') AS calls_5m,
  coalesce(sum(total_tokens) FILTER (WHERE at > now() - interval '1 hour'), 0) AS tokens_1h,
  count(*) FILTER (WHERE outcome = 'ok' AND at > now() - interval '1 hour') AS calls_1h,
  coalesce(sum(total_tokens), 0) AS tokens_24h,
  count(*) FILTER (WHERE outcome = 'ok') AS calls_24h,
  count(*) FILTER (WHERE outcome = 'rate_limited' AND at > now() - interval '1 hour') AS maas_hits_1h,
  count(*) FILTER (WHERE outcome = 'refused' AND at > now() - interval '1 hour') AS budget_hits_1h,
  count(*) FILTER (WHERE outcome = 'error' AND at > now() - interval '1 hour') AS errors_1h
FROM agent_model_usage
WHERE at > now() - interval '24 hours'`;

const SELECT_MINUTES = `
SELECT extract(epoch FROM date_trunc('minute', at)) * 1000 AS minute_ms, sum(total_tokens) AS tokens
FROM agent_model_usage
WHERE at > now() - interval '1 hour'
GROUP BY 1`;

const BREAKDOWN_COLUMNS = `
  coalesce(sum(total_tokens) FILTER (WHERE at > now() - interval '5 minutes'), 0) AS tokens_5m,
  coalesce(sum(total_tokens), 0) AS tokens_1h,
  count(*) FILTER (WHERE outcome = 'ok') AS calls_1h`;

const SELECT_AGENTS = `
SELECT agent, ${BREAKDOWN_COLUMNS}
FROM agent_model_usage
WHERE at > now() - interval '1 hour'
GROUP BY agent`;

const SELECT_TENANTS = `
SELECT tenant_id, max(tenant_name) AS tenant_name, ${BREAKDOWN_COLUMNS}
FROM agent_model_usage
WHERE at > now() - interval '1 hour'
GROUP BY tenant_id`;

const SELECT_LATEST_HIT = `
SELECT extract(epoch FROM at) * 1000 AS at_ms, outcome, agent, tenant_name, reported_used, reported_limit,
  reported_window
FROM agent_model_usage
WHERE outcome IN ('rate_limited', 'refused') AND at > now() - interval '1 hour'
ORDER BY at DESC
LIMIT 1`;

const SELECT_RECENT = `
SELECT coalesce(sum(total_tokens), 0) AS tokens_5m
FROM agent_model_usage
WHERE at > now() - interval '5 minutes'`;

const DELETE_OLD = `DELETE FROM agent_model_usage WHERE at < now() - make_interval(days => $1)`;

type Row = Record<string, string | number | null>;

const numberOf = (value: string | number | null | undefined): number => Number(value ?? 0);

function breakdownFromRow(row: Row): UsageBreakdown {
  return {
    tokensLast5Minutes: numberOf(row.tokens_5m),
    tokensLastHour: numberOf(row.tokens_1h),
    callsLastHour: numberOf(row.calls_1h),
  };
}

function latestHitFromRow(row: Row | undefined): LimitHit | undefined {
  if (!row) {
    return undefined;
  }

  return {
    at: new Date(numberOf(row.at_ms)).toISOString(),
    outcome: row.outcome as LimitHit['outcome'],
    agent: (row.agent as string) ?? undefined,
    tenantName: (row.tenant_name as string) ?? undefined,
    reported:
      row.reported_used !== null && row.reported_limit !== null
        ? {
            used: numberOf(row.reported_used),
            limit: numberOf(row.reported_limit),
            window: (row.reported_window as string) ?? '',
          }
        : undefined,
  };
}

/** Keeps calls in the service's Postgres database, so every pod sees the same usage and it survives restarts. */
export class PostgresUsageLedger extends EventEmitter implements UsageLedger {
  constructor(
    private readonly pool: Pick<Pool, 'query'>,
    readonly limits: KeyUsageLimits,
    private readonly logger: Logger,
  ) {
    super();
  }

  async recentTokens(): Promise<RecentTokens> {
    const { rows } = await this.pool.query<Row>(SELECT_RECENT);
    return { last5Minutes: numberOf(rows[0]?.tokens_5m) };
  }

  async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  record(call: ModelCallRecord): void {
    this.pool
      .query(INSERT_CALL, [
        call.tenantId ?? null,
        call.tenantName ?? null,
        call.agent ?? null,
        call.userId ?? null,
        call.model,
        call.inputTokens ?? 0,
        call.outputTokens ?? 0,
        call.totalTokens ?? 0,
        call.outcome,
        call.reported?.used ?? null,
        call.reported?.limit ?? null,
        call.reported?.window ?? null,
      ])
      .then(() => {
        this.emit(USAGE_RECORDED_EVENT, call);
      })
      .catch((err) => {
        this.logger.warn(`Failed to record model key usage: ${err instanceof Error ? err.message : err}`, {
          context: 'UsageLedger',
          tenant: call.tenantId,
        });
      });
  }

  async summarize(): Promise<KeyUsageSummary> {
    const [totals, minutes, agents, tenants, latest] = await Promise.all(
      [SELECT_TOTALS, SELECT_MINUTES, SELECT_AGENTS, SELECT_TENANTS, SELECT_LATEST_HIT].map(
        async (sql) => (await this.pool.query<Row>(sql)).rows,
      ),
    );
    const [total] = totals;

    return buildSummary(
      {
        now: numberOf(total.now_ms),
        last5Minutes: { tokens: numberOf(total.tokens_5m), calls: numberOf(total.calls_5m) },
        lastHour: { tokens: numberOf(total.tokens_1h), calls: numberOf(total.calls_1h) },
        last24Hours: { tokens: numberOf(total.tokens_24h), calls: numberOf(total.calls_24h) },
        minuteTokens: new Map(minutes.map((row) => [numberOf(row.minute_ms), numberOf(row.tokens)])),
        agents: agents.map((row) => ({ agent: (row.agent as string) ?? null, ...breakdownFromRow(row) })),
        tenants: tenants.map((row) => ({
          tenantId: (row.tenant_id as string) ?? null,
          tenantName: (row.tenant_name as string) ?? null,
          ...breakdownFromRow(row),
        })),
        limitHits: {
          maasLastHour: numberOf(total.maas_hits_1h),
          budgetLastHour: numberOf(total.budget_hits_1h),
          errorsLastHour: numberOf(total.errors_1h),
          ...(latest[0] ? { latest: latestHitFromRow(latest[0]) } : {}),
        },
      },
      this.limits,
    );
  }

  async prune(retentionDays: number): Promise<number> {
    const result = await this.pool.query(DELETE_OLD, [retentionDays]);
    return result.rowCount ?? 0;
  }
}

let currentLedger: UsageLedger | undefined;

/** The ledger every model call records to; set once at startup. */
export function setUsageLedger(ledger: UsageLedger | undefined): void {
  currentLedger = ledger;
}

export function getUsageLedger(): UsageLedger | undefined {
  return currentLedger;
}
