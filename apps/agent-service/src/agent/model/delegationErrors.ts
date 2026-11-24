import type { DelegationCompleteResult, DelegationConfig } from '@mastra/core/agent';
import { describeModelFailure } from './streamAbort';

/**
 * A sub-agent that fails on the model endpoint would hand its supervisor the endpoint's own message, which can name the
 * key's owner, and the supervisor may repeat it to the user. The supervisor gets the plain message instead.
 */
export function withPlainDelegationErrors(delegation: DelegationConfig = {}): DelegationConfig {
  const { onDelegationComplete } = delegation;
  return {
    ...delegation,
    onDelegationComplete: async (context) => {
      const result = (await onDelegationComplete?.(context)) as DelegationCompleteResult | undefined;
      const message = context.error ? describeModelFailure(context.error) : undefined;
      if (!message || result?.resultText) {
        return result;
      }

      return { ...result, resultText: `The ${context.primitiveId} specialist could not answer: ${message}` };
    },
  };
}
