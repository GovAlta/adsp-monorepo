import { ServiceSummarySource } from '../summary';
import { modelUsageValue } from './modelUsage';

/**
 * Agent summary cards, from the metrics of agent-service's model-usage value. Ids must match TMW
 * `agentReport.summaryMetrics[].id`. agent-service may leave out a zero metric, which sums to 0 here.
 */
export const agentSummarySource: ServiceSummarySource = {
  value: modelUsageValue,
  metricLike: 'agent-service:model-usage:',
  fields: [
    { id: 'tokensUsed', type: 'sum', metric: 'agent-service:model-usage:tokens' },
    { id: 'inputTokens', type: 'sum', metric: 'agent-service:model-usage:input-tokens' },
    { id: 'outputTokens', type: 'sum', metric: 'agent-service:model-usage:output-tokens' },
    { id: 'modelCalls', type: 'sum', metric: 'agent-service:model-usage:calls' },
    { id: 'limitHits', type: 'sum', metric: 'agent-service:model-usage:rate-limited' },
    { id: 'budgetRefusals', type: 'sum', metric: 'agent-service:model-usage:refused' },
    { id: 'modelErrors', type: 'sum', metric: 'agent-service:model-usage:errors' },
  ],
};
