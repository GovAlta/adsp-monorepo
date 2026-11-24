import { ValueServiceClient } from '../../client';
import { ReportHandlerContext, ValueMetrics } from '../../types';
import { createSummaryHandler } from '../summary';
import { agentSummarySource } from './summary';

const period = { from: '2026-08-18', to: '2026-09-16' };

const context: ReportHandlerContext = {
  serviceId: 'agent',
  sectionId: 'summary',
  period,
  token: 'Bearer t',
};

const metric = (name: string, ...sums: string[]) => ({
  [name]: {
    name,
    values: sums.map((sum, day) => ({ interval: `2026-09-${String(day + 1).padStart(2, '0')}T00:00:00.000Z`, sum })),
  },
});

const modelUsageMetrics: ValueMetrics = {
  ...metric('agent-service:model-usage:tokens', '120000', '62340'),
  ...metric('agent-service:model-usage:input-tokens', '100000', '51200'),
  ...metric('agent-service:model-usage:output-tokens', '20000', '11140'),
  ...metric('agent-service:model-usage:calls', '300', '112'),
  ...metric('agent-service:model-usage:rate-limited', '3'),
  ...metric('agent-service:model-usage:refused', '1'),
  ...metric('agent-service:model-usage:errors', '2'),
};

const clientReturning = (metrics: ValueMetrics): ValueServiceClient => ({
  readMetrics: jest.fn().mockResolvedValue(metrics),
  countDistinctContext: jest.fn(),
});

describe('agentSummarySource', () => {
  it('names the card ids TMW agentReport.summaryMetrics uses', () => {
    // Arrange
    const { fields } = agentSummarySource;

    // Act
    const ids = fields.map((field) => field.id);

    // Assert
    expect(ids).toEqual([
      'tokensUsed',
      'inputTokens',
      'outputTokens',
      'modelCalls',
      'limitHits',
      'budgetRefusals',
      'modelErrors',
    ]);
  });

  it('sums each model-usage metric over the period into its card', async () => {
    // Arrange
    const handler = createSummaryHandler(clientReturning(modelUsageMetrics), agentSummarySource);

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual({
      tokensUsed: 182340,
      inputTokens: 151200,
      outputTokens: 31140,
      modelCalls: 412,
      limitHits: 3,
      budgetRefusals: 1,
      modelErrors: 2,
    });
  });

  it('reports 0 for a metric agent-service left out because it was zero', async () => {
    // Arrange
    const handler = createSummaryHandler(
      clientReturning(metric('agent-service:model-usage:tokens', '500')),
      agentSummarySource,
    );

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual(expect.objectContaining({ tokensUsed: 500, limitHits: 0, budgetRefusals: 0, modelErrors: 0 }));
  });

  it('reads the model-usage metrics of the agent-service model-usage value', async () => {
    // Arrange
    const client = clientReturning({});
    const handler = createSummaryHandler(client, agentSummarySource);

    // Act
    await handler(context);

    // Assert
    expect(client.readMetrics).toHaveBeenCalledWith('Bearer t', 'agent-service:model-usage:', period.from, period.to, {
      namespace: 'agent-service',
      name: 'model-usage',
    });
  });

  it('does not count distinct context, so the event log is never read', async () => {
    // Arrange
    const client = clientReturning(modelUsageMetrics);
    const handler = createSummaryHandler(client, agentSummarySource);

    // Act
    await handler(context);

    // Assert
    expect(client.countDistinctContext).not.toHaveBeenCalled();
  });
});
