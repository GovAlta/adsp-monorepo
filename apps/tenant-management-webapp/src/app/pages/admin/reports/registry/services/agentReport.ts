import { ServiceReportDescriptor } from '../types';

export const agentReport: ServiceReportDescriptor = {
  id: 'agent',
  label: 'Agent',
  serviceUrn: 'urn:ads:platform:agent-service',
  featureName: 'Agent',
  sections: ['summary', 'topResources'],
  summaryMetrics: [
    { id: 'tokensUsed', label: 'Tokens used', format: 'count' },
    { id: 'inputTokens', label: 'Input tokens', format: 'count' },
    { id: 'outputTokens', label: 'Output tokens', format: 'count' },
    { id: 'modelCalls', label: 'Model calls', format: 'count' },
    { id: 'limitHits', label: 'Refused by AI service limit', format: 'count' },
    { id: 'budgetRefusals', label: 'Refused by token budget', format: 'count' },
    { id: 'modelErrors', label: 'Failed model calls', format: 'count' },
  ],
  topResourcesLabel: 'Agents',
  topResourcesColumns: [
    { id: 'tokens', label: 'Tokens', format: 'count' },
    { id: 'calls', label: 'Model calls', format: 'count' },
  ],
};
