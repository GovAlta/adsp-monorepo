import axios from 'axios';
import type { Logger } from 'winston';
import { MemoryUsageLedger, type ModelCallRecord } from './ledger';
import { agentMetricKey, ModelUsageReporter } from './reporter';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

const TENANT = 'urn:ads:platform:tenant-service:v2:/tenants/autotest';
const OTHER_TENANT = 'urn:ads:platform:tenant-service:v2:/tenants/other';
const AT = new Date('2026-11-24T04:00:00.000Z');

const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn(), error: jest.fn() } as unknown as Logger;
const directory = { getServiceUrl: jest.fn().mockResolvedValue(new URL('https://value.test/value/v1')) };
const tokenProvider = { getAccessToken: jest.fn().mockResolvedValue('service-token') };

function createReporter() {
  return new ModelUsageReporter({
    logger,
    directory: directory as never,
    tokenProvider: tokenProvider as never,
    now: () => AT,
  });
}

const call = (overrides: Partial<ModelCallRecord>): ModelCallRecord => ({
  tenantId: TENANT,
  agent: 'formGenerationAgent',
  model: 'gemma',
  outcome: 'ok',
  ...overrides,
});

describe('ModelUsageReporter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    axiosMock.post.mockResolvedValue({ data: {} });
  });

  it("writes a tenant's calls as one record per agent and model, with their tokens and limit refusals", async () => {
    // Arrange
    const reporter = createReporter();
    reporter.add(call({ inputTokens: 100, outputTokens: 20, totalTokens: 120 }));
    reporter.add(call({ inputTokens: 50, outputTokens: 10, totalTokens: 60 }));
    reporter.add(call({ outcome: 'rate_limited' }));
    reporter.add(call({ model: '', outcome: 'refused' }));

    // Act
    await reporter.report();

    // Assert
    expect(axiosMock.post).toHaveBeenCalledTimes(1);
    const [url, records, options] = axiosMock.post.mock.calls[0];
    expect(url).toBe('https://value.test/value/v1/agent-service/values/model-usage');
    expect(options).toMatchObject({ params: { tenantId: TENANT }, headers: { Authorization: 'Bearer service-token' } });
    expect(records).toEqual([
      {
        timestamp: AT,
        tenantId: TENANT,
        context: { agent: 'formGenerationAgent', model: 'gemma' },
        value: {
          inputTokens: 150,
          outputTokens: 30,
          totalTokens: 180,
          calls: 3,
          rateLimited: 1,
          refused: 0,
          errors: 0,
        },
        metrics: {
          'agent-service:model-usage:tokens': 180,
          'agent-service:model-usage:input-tokens': 150,
          'agent-service:model-usage:output-tokens': 30,
          'agent-service:model-usage:calls': 3,
          'agent-service:model-usage:rate-limited': 1,
          'agent-service:agent:formGenerationAgent:tokens': 180,
          'agent-service:agent:formGenerationAgent:calls': 3,
        },
      },
      {
        timestamp: AT,
        tenantId: TENANT,
        context: { agent: 'formGenerationAgent' },
        value: { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0, rateLimited: 0, refused: 1, errors: 0 },
        metrics: { 'agent-service:model-usage:refused': 1 },
      },
    ]);
  });

  it('writes each tenant on its own, and leaves out calls with no tenant', async () => {
    // Arrange
    const reporter = createReporter();
    reporter.add(call({ totalTokens: 10 }));
    reporter.add(call({ tenantId: OTHER_TENANT, totalTokens: 20 }));
    reporter.add(call({ tenantId: undefined, totalTokens: 30 }));

    // Act
    await reporter.report();

    // Assert
    expect(
      axiosMock.post.mock.calls.map(([, , options]) => (options?.params as { tenantId: string }).tenantId),
    ).toEqual([TENANT, OTHER_TENANT]);
  });

  it('reports each call only once', async () => {
    // Arrange
    const reporter = createReporter();
    reporter.add(call({ totalTokens: 10 }));
    await reporter.report();

    // Act
    await reporter.report();

    // Assert
    expect(axiosMock.post).toHaveBeenCalledTimes(1);
  });

  it('logs a write value service refuses, and goes on with the other tenants', async () => {
    // Arrange
    axiosMock.post.mockRejectedValueOnce(new Error('Request failed with status code 403'));
    const reporter = createReporter();
    reporter.add(call({ totalTokens: 10 }));
    reporter.add(call({ tenantId: OTHER_TENANT, totalTokens: 20 }));

    // Act
    await reporter.report();

    // Assert
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to report model usage to value service: Request failed with status code 403',
      expect.objectContaining({ tenant: TENANT }),
    );
    expect(axiosMock.post).toHaveBeenCalledTimes(2);
  });

  it('reports the calls the usage ledger records until stopped', async () => {
    // Arrange
    const ledger = new MemoryUsageLedger({ per5Minutes: 0 });
    const reporter = createReporter();
    const stop = reporter.start(ledger, 60_000);
    ledger.record(call({ totalTokens: 10 }));
    stop();
    ledger.record(call({ totalTokens: 20 }));

    // Act
    await reporter.report();

    // Assert
    const [, records] = axiosMock.post.mock.calls[0];
    expect(records).toEqual([expect.objectContaining({ value: expect.objectContaining({ totalTokens: 10 }) })]);
  });
});

describe('agentMetricKey', () => {
  it('keeps an agent ID usable in a metric name', () => {
    expect(agentMetricKey('formGenerationAgent')).toBe('formGenerationAgent');
    expect(agentMetricKey('my agent:v2')).toBe('my-agent-v2');
    expect(agentMetricKey(undefined)).toBe('unattributed');
  });
});
