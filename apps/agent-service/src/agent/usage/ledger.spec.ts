import type { Pool } from 'pg';
import type { Logger } from 'winston';
import { MemoryUsageLedger, PostgresUsageLedger, USAGE_RECORDED_EVENT, type ModelCallRecord } from './ledger';

const MINUTE = 60_000;
const START = Date.parse('2026-11-23T18:00:30Z');

function ledgerAt() {
  let now = START;
  const ledger = new MemoryUsageLedger({ perMinute: 20000, per5Minutes: 100000 }, () => now);
  const recordAt = (minutesAgo: number, call: Partial<ModelCallRecord>) => {
    now = START - minutesAgo * MINUTE;
    ledger.record({ model: 'GOA-Default', outcome: 'ok', ...call });
    now = START;
  };
  return { ledger, recordAt };
}

describe('MemoryUsageLedger', () => {
  it('totals the tokens of each window and counts only the calls that were answered', async () => {
    // Arrange
    const { ledger, recordAt } = ledgerAt();
    recordAt(0.5, { totalTokens: 10000 });
    recordAt(3, { totalTokens: 4000 });
    recordAt(120, { totalTokens: 7000 });
    recordAt(0.2, { outcome: 'rate_limited' });

    // Act
    const summary = await ledger.summarize();

    // Assert
    expect(summary.lastMinute).toEqual({ tokens: 10000, calls: 1 });
    expect(summary.last5Minutes).toEqual({ tokens: 14000, calls: 2 });
    expect(summary.lastHour).toEqual({ tokens: 14000, calls: 2 });
    expect(summary.last24Hours).toEqual({ tokens: 21000, calls: 3 });
    expect(summary.limits).toEqual({ perMinute: 20000, per5Minutes: 100000 });
  });

  it('gives the tokens of each of the last 60 minutes, ending with the current one', async () => {
    // Arrange
    const { ledger, recordAt } = ledgerAt();
    recordAt(0, { totalTokens: 300 });
    recordAt(2, { totalTokens: 200 });

    // Act
    const { perMinute } = await ledger.summarize();

    // Assert
    expect(perMinute).toHaveLength(60);
    expect(perMinute[59]).toEqual({ minute: '2026-11-23T18:00:00.000Z', tokens: 300 });
    expect(perMinute[57]).toEqual({ minute: '2026-11-23T17:58:00.000Z', tokens: 200 });
  });

  it('breaks the last hour down by agent and tenant, busiest first, with calls outside a chat grouped together', async () => {
    // Arrange
    const { ledger, recordAt } = ledgerAt();
    recordAt(1, { agent: 'AccessServiceAgent', tenantId: 'urn:platform', tenantName: 'Platform', totalTokens: 6500 });
    recordAt(10, { agent: 'formGenerationAgent', tenantId: 'urn:autotest', tenantName: 'autotest', totalTokens: 9000 });
    recordAt(2, { agent: 'formGenerationAgent', tenantId: 'urn:autotest', tenantName: 'autotest', totalTokens: 1000 });
    recordAt(4, { totalTokens: 500 });

    // Act
    const { agents, tenants } = await ledger.summarize();

    // Assert
    expect(agents).toEqual([
      { agent: 'formGenerationAgent', tokensLast5Minutes: 1000, tokensLastHour: 10000, callsLastHour: 2 },
      { agent: 'AccessServiceAgent', tokensLast5Minutes: 6500, tokensLastHour: 6500, callsLastHour: 1 },
      { agent: null, tokensLast5Minutes: 500, tokensLastHour: 500, callsLastHour: 1 },
    ]);
    expect(tenants.map((tenant) => tenant.tenantName)).toEqual(['autotest', 'Platform', null]);
  });

  it("counts limit hits and keeps the latest, with MaaS's own count", async () => {
    // Arrange
    const { ledger, recordAt } = ledgerAt();
    recordAt(30, { outcome: 'refused', agent: 'AccessServiceAgent' });
    recordAt(5, {
      outcome: 'rate_limited',
      agent: 'formGenerationAgent',
      tenantName: 'autotest',
      reported: { used: 21000, limit: 20000, window: '1m' },
    });
    recordAt(4, { outcome: 'error' });

    // Act
    const { limitHits } = await ledger.summarize();

    // Assert
    expect(limitHits).toEqual({
      maasLastHour: 1,
      budgetLastHour: 1,
      errorsLastHour: 1,
      latest: {
        at: new Date(START - 5 * MINUTE).toISOString(),
        outcome: 'rate_limited',
        agent: 'formGenerationAgent',
        tenantName: 'autotest',
        reported: { used: 21000, limit: 20000, window: '1m' },
      },
    });
  });

  it('tells listeners when a call is recorded', () => {
    // Arrange
    const { ledger } = ledgerAt();
    const listener = jest.fn();
    ledger.on(USAGE_RECORDED_EVENT, listener);

    // Act
    ledger.record({ model: 'GOA-Default', outcome: 'ok', totalTokens: 10 });

    // Assert
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('PostgresUsageLedger', () => {
  const logger = { warn: jest.fn(), info: jest.fn(), error: jest.fn() } as unknown as Logger;

  /** pg returns counts and sums as strings, and a row per query in the order summarize sends them. */
  function fakePool(rowsBySql: (sql: string) => Record<string, unknown>[]) {
    return { query: jest.fn(async (sql: string) => ({ rows: rowsBySql(sql), rowCount: 3 })) } as unknown as Pick<
      Pool,
      'query'
    >;
  }

  it('reads the totals, breakdowns and latest limit hit from the database', async () => {
    // Arrange
    const now = Date.parse('2026-11-23T18:00:30Z');
    const pool = fakePool((sql) => {
      if (sql.includes('tokens_24h')) {
        return [
          {
            now_ms: String(now),
            tokens_1m: '16500',
            calls_1m: '2',
            tokens_5m: '20500',
            calls_5m: '3',
            tokens_1h: '20500',
            calls_1h: '3',
            tokens_24h: '27500',
            calls_24h: '4',
            maas_hits_1h: '1',
            budget_hits_1h: '0',
            errors_1h: '0',
          },
        ];
      }
      if (sql.includes('minute_ms')) {
        return [{ minute_ms: String(Date.parse('2026-11-23T18:00:00Z')), tokens: '16500' }];
      }
      if (sql.includes('GROUP BY agent')) {
        return [{ agent: 'formGenerationAgent', tokens_5m: '10000', tokens_1h: '10000', calls_1h: '1' }];
      }
      if (sql.includes('GROUP BY tenant_id')) {
        return [{ tenant_id: null, tenant_name: null, tokens_5m: '4000', tokens_1h: '4000', calls_1h: '1' }];
      }
      return [
        {
          at_ms: String(now - 10_000),
          outcome: 'rate_limited',
          agent: 'formGenerationAgent',
          tenant_name: 'autotest',
          reported_used: 21000,
          reported_limit: 20000,
          reported_window: '1m',
        },
      ];
    });
    const ledger = new PostgresUsageLedger(pool, { perMinute: 20000, per5Minutes: 100000 }, logger);

    // Act
    const summary = await ledger.summarize();

    // Assert
    expect(summary.lastMinute).toEqual({ tokens: 16500, calls: 2 });
    expect(summary.last24Hours).toEqual({ tokens: 27500, calls: 4 });
    expect(summary.perMinute[59]).toEqual({ minute: '2026-11-23T18:00:00.000Z', tokens: 16500 });
    expect(summary.agents).toEqual([
      { agent: 'formGenerationAgent', tokensLast5Minutes: 10000, tokensLastHour: 10000, callsLastHour: 1 },
    ]);
    expect(summary.tenants[0]).toEqual(expect.objectContaining({ tenantId: null, tenantName: null }));
    expect(summary.limitHits.latest).toEqual({
      at: '2026-11-23T18:00:20.000Z',
      outcome: 'rate_limited',
      agent: 'formGenerationAgent',
      tenantName: 'autotest',
      reported: { used: 21000, limit: 20000, window: '1m' },
    });
  });

  it('logs a call it could not record rather than failing the call', async () => {
    // Arrange
    const pool = { query: jest.fn().mockRejectedValue(new Error('connection lost')) } as unknown as Pick<Pool, 'query'>;
    const ledger = new PostgresUsageLedger(pool, { perMinute: 0, per5Minutes: 0 }, logger);

    // Act
    ledger.record({ model: 'GOA-Default', outcome: 'ok', totalTokens: 10 });
    await new Promise((resolve) => setImmediate(resolve));

    // Assert
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('connection lost'), expect.anything());
  });
});
