import { ValueServiceClient } from '../../client';
import { isEmptyPeriod } from '../../period';
import { ReportHandler, ReportHandlerContext, TopResource, ValueMetrics } from '../../types';
import { sumMetric } from '../summary';
import { modelUsageValue } from './modelUsage';

const AGENT_METRIC_LIKE = 'agent-service:agent:';
/**
 * `agent-service:agent:{agentKey}:tokens` and `...:calls`. agent-service writes the agent ID with any other character
 * replaced by `-`, and calls made without an agent as `unattributed`.
 */
const AGENT_METRIC = /^agent-service:agent:([A-Za-z0-9_-]+):(tokens|calls)$/;
const TOP_AGENT_COUNT = 20;

/** Tokens and calls per agent over the period, one entry for each agent with any usage metric. */
function groupUsageByAgent(metrics: ValueMetrics): TopResource[] {
  const agents = new Map<string, TopResource>();
  Object.keys(metrics).forEach((metricName) => {
    const match = AGENT_METRIC.exec(metricName);
    if (!match) {
      return;
    }
    const [, agentKey, valueId] = match;
    const agent = agents.get(agentKey) ?? { id: agentKey, label: agentKey, values: { tokens: 0, calls: 0 } };
    agent.values[valueId] += sumMetric(metrics, metricName);
    agents.set(agentKey, agent);
  });
  return Array.from(agents.values());
}

/** Most tokens first; ties go by agent key so the order is stable between requests. */
function rankByTokens(agents: TopResource[]): TopResource[] {
  return [...agents]
    .sort((a, b) => b.values.tokens - a.values.tokens || a.id.localeCompare(b.id))
    .slice(0, TOP_AGENT_COUNT);
}

/** Agents with the most model tokens used in the period, as an array so an idle period is empty. */
export function createAgentTopResourcesHandler(client: ValueServiceClient): ReportHandler {
  return async ({ token, period }: ReportHandlerContext): Promise<TopResource[]> => {
    if (isEmptyPeriod(period)) {
      return [];
    }

    const metrics = await client.readMetrics(token, AGENT_METRIC_LIKE, period.from, period.to, modelUsageValue);
    return rankByTokens(groupUsageByAgent(metrics));
  };
}
