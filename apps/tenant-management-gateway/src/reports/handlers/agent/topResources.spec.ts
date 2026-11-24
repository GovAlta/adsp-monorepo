import { ValueServiceClient } from '../../client';
import { ReportHandlerContext, ValueMetrics } from '../../types';
import { createAgentTopResourcesHandler } from './topResources';

const period = { from: '2026-08-18', to: '2026-09-16' };

const context: ReportHandlerContext = {
  serviceId: 'agent',
  sectionId: 'topResources',
  period,
  token: 'Bearer t',
};

const metric = (name: string, ...sums: string[]): ValueMetrics => ({
  [name]: { name, values: sums.map((sum) => ({ interval: '2026-09-01T00:00:00.000Z', sum })) },
});

const agentUsage = (agentKey: string, tokens: string, calls: string): ValueMetrics => ({
  ...metric(`agent-service:agent:${agentKey}:tokens`, tokens),
  ...metric(`agent-service:agent:${agentKey}:calls`, calls),
});

/** 21 agents, agent-01 with the fewest tokens, so the top 20 leave agent-01 out. */
const twentyOneAgents: ValueMetrics = Object.assign(
  {},
  ...Array.from({ length: 21 }, (_, index) =>
    agentUsage(`agent-${String(index + 1).padStart(2, '0')}`, String((index + 1) * 100), '1'),
  ),
);

const clientReturning = (metrics: ValueMetrics): ValueServiceClient => ({
  readMetrics: jest.fn().mockResolvedValue(metrics),
  countDistinctContext: jest.fn(),
});

describe('createAgentTopResourcesHandler', () => {
  it('totals tokens and calls per agent over the period', async () => {
    // Arrange
    const metrics = {
      ...metric('agent-service:agent:formGenerationAgent:tokens', '70000', '50400'),
      ...metric('agent-service:agent:formGenerationAgent:calls', '120', '92'),
    };
    const handler = createAgentTopResourcesHandler(clientReturning(metrics));

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual([
      { id: 'formGenerationAgent', label: 'formGenerationAgent', values: { tokens: 120400, calls: 212 } },
    ]);
  });

  it('lists the agents with the most tokens first', async () => {
    // Arrange
    const metrics = {
      ...agentUsage('pdfGenerationAgent', '900', '4'),
      ...agentUsage('formGenerationAgent', '120400', '212'),
      ...agentUsage('AccessServiceAgent', '5300', '31'),
    };
    const handler = createAgentTopResourcesHandler(clientReturning(metrics));

    // Act
    const data = (await handler(context)) as { id: string }[];

    // Assert
    expect(data.map(({ id }) => id)).toEqual(['formGenerationAgent', 'AccessServiceAgent', 'pdfGenerationAgent']);
  });

  it('orders agents with the same tokens by agent key', async () => {
    // Arrange
    const metrics = {
      ...agentUsage('pdfGenerationAgent', '500', '4'),
      ...agentUsage('AccessServiceAgent', '500', '9'),
    };
    const handler = createAgentTopResourcesHandler(clientReturning(metrics));

    // Act
    const data = (await handler(context)) as { id: string }[];

    // Assert
    expect(data.map(({ id }) => id)).toEqual(['AccessServiceAgent', 'pdfGenerationAgent']);
  });

  it('returns at most the top 20 agents', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(clientReturning(twentyOneAgents));

    // Act
    const data = (await handler(context)) as { id: string }[];

    // Assert
    expect(data).toHaveLength(20);
  });

  it('leaves out the agent with the fewest tokens when there are more than 20', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(clientReturning(twentyOneAgents));

    // Act
    const data = (await handler(context)) as { id: string }[];

    // Assert
    expect(data.map(({ id }) => id)).not.toContain('agent-01');
  });

  it('reports 0 calls for an agent whose calls metric agent-service left out', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(
      clientReturning(metric('agent-service:agent:pdfGenerationAgent:tokens', '900')),
    );

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual([
      { id: 'pdfGenerationAgent', label: 'pdfGenerationAgent', values: { tokens: 900, calls: 0 } },
    ]);
  });

  it('lists calls made without an agent as unattributed', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(clientReturning(agentUsage('unattributed', '61940', '200')));

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual([{ id: 'unattributed', label: 'unattributed', values: { tokens: 61940, calls: 200 } }]);
  });

  it('ignores metrics that are not per-agent tokens or calls', async () => {
    // Arrange
    const metrics = {
      ...metric('agent-service:model-usage:tokens', '182340'),
      ...metric('agent-service:agent:formGenerationAgent:latency', '12'),
      ...metric('agent-service:agent:bad:key:tokens', '7'),
    };
    const handler = createAgentTopResourcesHandler(clientReturning(metrics));

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual([]);
  });

  it('reads the per-agent metrics of the agent-service model-usage value', async () => {
    // Arrange
    const client = clientReturning({});
    const handler = createAgentTopResourcesHandler(client);

    // Act
    await handler(context);

    // Assert
    expect(client.readMetrics).toHaveBeenCalledWith('Bearer t', 'agent-service:agent:', period.from, period.to, {
      namespace: 'agent-service',
      name: 'model-usage',
    });
  });

  it('returns an empty list when no agent used the model in the period', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(clientReturning({}));

    // Act
    const data = await handler(context);

    // Assert
    expect(data).toEqual([]);
  });

  it('returns an empty list for an empty period', async () => {
    // Arrange
    const handler = createAgentTopResourcesHandler(clientReturning({}));

    // Act
    const data = await handler({ ...context, period: { from: '2026-09-17', to: '2026-09-16' } });

    // Assert
    expect(data).toEqual([]);
  });

  it('does not call value-service for an empty period', async () => {
    // Arrange
    const client = clientReturning({});
    const handler = createAgentTopResourcesHandler(client);

    // Act
    await handler({ ...context, period: { from: '2026-09-17', to: '2026-09-16' } });

    // Assert
    expect(client.readMetrics).not.toHaveBeenCalled();
  });
});
