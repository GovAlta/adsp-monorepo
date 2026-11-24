import { APICallError } from '@ai-sdk/provider';
import { waitForModelCapacity } from './modelCapacity';

const tokenLimit = () =>
  new APICallError({
    message: 'token limit exceeded (12681/10000, resets every 5m)',
    url: 'https://maas.test/v1/chat/completions',
    requestBodyValues: {},
    statusCode: 429,
  });

describe('waitForModelCapacity', () => {
  it("waits and calls again while the key's rate limit refuses the call, telling the user each time", async () => {
    // Arrange
    const work = jest.fn().mockRejectedValueOnce(tokenLimit()).mockResolvedValueOnce('plan');
    const onWait = jest.fn().mockResolvedValue(undefined);
    const onResume = jest.fn().mockResolvedValue(undefined);

    // Act
    const result = await waitForModelCapacity(work, { onWait, onResume, retryMs: 5 });

    // Assert
    expect(result).toBe('plan');
    expect(work).toHaveBeenCalledTimes(2);
    expect(onWait).toHaveBeenCalledWith(5);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('fails at once for an error that is not a rate limit', async () => {
    // Arrange
    const work = jest.fn().mockRejectedValue(new Error('Invalid increment.'));
    const onWait = jest.fn();

    // Act
    const result = waitForModelCapacity(work, { onWait, onResume: jest.fn(), retryMs: 5 });

    // Assert
    await expect(result).rejects.toThrow('Invalid increment.');
    expect(onWait).not.toHaveBeenCalled();
  });

  it('stops waiting when the run is stopped, such as at its deadline', async () => {
    // Arrange
    const controller = new AbortController();
    const work = jest.fn().mockRejectedValue(tokenLimit());
    const onWait = jest.fn(async () => controller.abort());
    const onResume = jest.fn();

    // Act
    const result = waitForModelCapacity(work, { abortSignal: controller.signal, onWait, onResume, retryMs: 60_000 });

    // Assert
    await expect(result).rejects.toThrow();
    expect(work).toHaveBeenCalledTimes(1);
    expect(onResume).not.toHaveBeenCalled();
  });
});
