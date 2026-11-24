import { ValueReference } from '../../client';

/**
 * Value agent-service writes model token usage to, about once a minute, in the tenant the usage was for. Both the
 * agent summary and the agent top resources read its metrics.
 */
export const modelUsageValue: ValueReference = { namespace: 'agent-service', name: 'model-usage' };
