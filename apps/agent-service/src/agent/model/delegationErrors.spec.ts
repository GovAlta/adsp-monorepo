import { APICallError } from '@ai-sdk/provider';
import type { DelegationCompleteContext } from '@mastra/core/agent';
import { withPlainDelegationErrors } from './delegationErrors';
import { MODEL_UNAVAILABLE_MESSAGE } from './streamAbort';

function completion(error?: Error): DelegationCompleteContext {
  return { primitiveId: 'pdfFormAnalysisAgent', error, success: !error } as unknown as DelegationCompleteContext;
}

const endpointError = () =>
  new APICallError({
    message: 'Upstream error for customer Jane Doe',
    url: 'https://maas.test/v1/chat/completions',
    requestBodyValues: {},
    statusCode: 502,
  });

describe('withPlainDelegationErrors', () => {
  it("gives the supervisor plain words, not the endpoint's message, when a sub-agent's model call fails", async () => {
    // Arrange
    const delegation = withPlainDelegationErrors();

    // Act
    const result = await delegation.onDelegationComplete?.(completion(endpointError()));

    // Assert
    expect(result).toEqual({
      resultText: `The pdfFormAnalysisAgent specialist could not answer: ${MODEL_UNAVAILABLE_MESSAGE}`,
    });
  });

  it('keeps the feedback of an existing hook and adds the plain result', async () => {
    // Arrange
    const delegation = withPlainDelegationErrors({ onDelegationComplete: () => ({ feedback: 'Try once more.' }) });

    // Act
    const result = await delegation.onDelegationComplete?.(completion(endpointError()));

    // Assert
    expect(result).toEqual(expect.objectContaining({ feedback: 'Try once more.', resultText: expect.any(String) }));
  });

  it("keeps an existing hook's own result text", async () => {
    // Arrange
    const delegation = withPlainDelegationErrors({ onDelegationComplete: () => ({ resultText: 'Own result.' }) });

    // Act
    const result = await delegation.onDelegationComplete?.(completion(endpointError()));

    // Assert
    expect(result).toEqual({ resultText: 'Own result.' });
  });

  it('leaves a sub-agent failure that has nothing to do with the model endpoint alone', async () => {
    // Arrange
    const delegation = withPlainDelegationErrors();

    // Act
    const result = await delegation.onDelegationComplete?.(completion(new Error('Tool not found.')));

    // Assert
    expect(result).toBeUndefined();
  });
});
