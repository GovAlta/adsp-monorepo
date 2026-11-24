import { APICallError, type LanguageModelV3 } from '@ai-sdk/provider';
import { runWithModelWaits, setModelWaitListener, withRateLimitWait } from './rateLimitWait';

const tokenLimit = () =>
  new APICallError({
    message: 'token limit exceeded (106173/100000, resets every 5m)',
    url: 'https://maas.test/v1/chat/completions',
    requestBodyValues: {},
    statusCode: 429,
  });

function modelOf(doGenerate: jest.Mock, doStream: jest.Mock = jest.fn()): LanguageModelV3 {
  return {
    specificationVersion: 'v3',
    provider: 'maas',
    modelId: 'gemma',
    doGenerate,
    doStream,
  } as unknown as LanguageModelV3;
}

function listen() {
  const listener = { onWait: jest.fn(), onResume: jest.fn() };
  setModelWaitListener(listener);
  return listener;
}

describe('withRateLimitWait', () => {
  it("waits and calls again while the key's limit refuses the call, telling the reply's listener", async () => {
    // Arrange
    const doGenerate = jest.fn().mockRejectedValueOnce(tokenLimit()).mockResolvedValueOnce({ content: [] });
    const model = withRateLimitWait(modelOf(doGenerate), { retryMs: 5 });

    // Act
    const { result, listener } = await runWithModelWaits(async () => {
      const listener = listen();
      return { result: await model.doGenerate({ prompt: [] }), listener };
    });

    // Assert
    expect(result).toEqual({ content: [] });
    expect(doGenerate).toHaveBeenCalledTimes(2);
    expect(listener.onWait).toHaveBeenCalledWith(5);
    expect(listener.onResume).toHaveBeenCalledTimes(1);
  });

  it('calls a refused stream again as a whole', async () => {
    // Arrange
    const stream = { stream: new ReadableStream() };
    const doStream = jest.fn().mockRejectedValueOnce(tokenLimit()).mockResolvedValueOnce(stream);
    const model = withRateLimitWait(modelOf(jest.fn(), doStream), { retryMs: 5 });

    // Act
    const result = await runWithModelWaits(() => model.doStream({ prompt: [] }));

    // Assert
    expect(result).toBe(stream);
    expect(doStream).toHaveBeenCalledTimes(2);
  });

  it('gives up with the limit error once waiting again would pass the longest wait', async () => {
    // Arrange
    const doGenerate = jest.fn().mockRejectedValue(tokenLimit());
    const model = withRateLimitWait(modelOf(doGenerate), { retryMs: 5, maxWaitMs: 12 });

    // Act
    const result = runWithModelWaits(() => model.doGenerate({ prompt: [] }));

    // Assert
    await expect(result).rejects.toThrow('token limit exceeded');
    expect(doGenerate).toHaveBeenCalledTimes(3);
  });

  it('fails at once for an error that is not the limit', async () => {
    // Arrange
    const doGenerate = jest.fn().mockRejectedValue(new Error('connection reset'));
    const model = withRateLimitWait(modelOf(doGenerate), { retryMs: 5 });

    // Act
    const result = model.doGenerate({ prompt: [] });

    // Assert
    await expect(result).rejects.toThrow('connection reset');
    expect(doGenerate).toHaveBeenCalledTimes(1);
  });
});
