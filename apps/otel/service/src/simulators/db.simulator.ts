import { trace, SpanStatusCode, SpanKind } from '@opentelemetry/api';

const tracer = trace.getTracer('adsp-otel-demo');

export interface SimulatedQueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  duration: number;
}

/** Simulates a PostgreSQL SELECT query with a realistic span. */
export async function simulatePgQuery(table: string, tenantId: string, delayMs = 20): Promise<SimulatedQueryResult> {
  const sql = `SELECT * FROM ${table} WHERE tenant_id = $1 LIMIT 100`;

  return tracer.startActiveSpan(
    `pg.query ${table}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system': 'postgresql',
        'db.name': 'adsp_platform',
        'db.statement': sql,
        'db.operation': 'SELECT',
        'db.sql.table': table,
        'net.peer.name': 'postgres',
        'net.peer.port': 5432,
        'adsp.tenant_id': tenantId,
      },
    },
    async (span) => {
      const start = Date.now();
      await sleep(delayMs + Math.random() * 10);
      const duration = Date.now() - start;

      const rows = Array.from({ length: Math.floor(Math.random() * 10) + 1 }, (_, i) => ({
        id: `${table}_${i}`,
        tenant_id: tenantId,
        created_at: new Date().toISOString(),
      }));

      span.setAttribute('db.rows_affected', rows.length);
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      return { rows, rowCount: rows.length, duration };
    },
  );
}

/** Simulates a MongoDB find() with a realistic span. */
export async function simulateMongoFind(
  collection: string,
  tenantId: string,
  delayMs = 15,
): Promise<SimulatedQueryResult> {
  const filter = JSON.stringify({ tenantId, status: 'active' });

  return tracer.startActiveSpan(
    `mongo.find ${collection}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system': 'mongodb',
        'db.name': 'adsp',
        'db.mongodb.collection': collection,
        'db.operation': 'find',
        'db.statement': filter,
        'net.peer.name': 'mongodb',
        'net.peer.port': 27017,
        'adsp.tenant_id': tenantId,
      },
    },
    async (span) => {
      const start = Date.now();
      await sleep(delayMs + Math.random() * 10);
      const duration = Date.now() - start;

      const rows = Array.from({ length: Math.floor(Math.random() * 5) + 1 }, (_, i) => ({
        _id: `${collection}_${i}`,
        tenantId,
        status: 'active',
      }));

      span.setAttribute('db.rows_affected', rows.length);
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      return { rows, rowCount: rows.length, duration };
    },
  );
}

/** Simulates a slow query that breaches a threshold. */
export async function simulateSlowQuery(table: string, tenantId: string): Promise<SimulatedQueryResult> {
  const delayMs = 300 + Math.random() * 400;
  return tracer.startActiveSpan(
    `pg.query ${table} [slow]`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system': 'postgresql',
        'db.name': 'adsp_platform',
        'db.statement': `SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY created_at DESC`,
        'db.operation': 'SELECT',
        'db.sql.table': table,
        'adsp.tenant_id': tenantId,
        'adsp.slow_query': true,
      },
    },
    async (span) => {
      const start = Date.now();
      await sleep(delayMs);
      const duration = Date.now() - start;

      span.setAttribute('db.query_duration_ms', duration);
      span.setAttribute('adsp.slow_query_threshold_ms', 200);
      span.addEvent('slow_query_detected', { 'adsp.duration_ms': duration });
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      return { rows: [], rowCount: 0, duration };
    },
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
