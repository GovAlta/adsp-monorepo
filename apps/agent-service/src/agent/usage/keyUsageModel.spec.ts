import { APICallError } from '@ai-sdk/provider';
import type { LanguageModelV3, LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { runWithUsageContext } from './context';
import { withKeyUsageRecording } from './keyUsageModel';
import { setUsageLedger, type UsageLedger } from './ledger';

const USAGE = {
  inputTokens: { total: 900, noCache: 900, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 100, text: 100, reasoning: 0 },
};
const CONTEXT = { tenantId: 'urn:autotest', tenantName: 'autotest', agent: 'formGenerationAgent', userId: 'user-1' };

function streamOf(parts: LanguageModelV3StreamPart[]): ReadableStream<LanguageModelV3StreamPart> {
  return new ReadableStream({
    start(controller) {
      parts.forEach((part) => controller.enqueue(part));
      controller.close();
    },
  });
}

async function drain(stream: ReadableStream<unknown>): Promise<void> {
  const reader = stream.getReader();
  while (!(await reader.read()).done) {
    // Reading the whole stream is what records its usage.
  }
}

function tokenLimitError(): APICallError {
  return new APICallError({
    message: 'Rate limit exceeded: [token limit exceeded (21000/20000, resets every 1m)]',
    url: 'https://maas.test/v1/chat/completions',
    requestBodyValues: {},
    statusCode: 429,
  });
}

describe('withKeyUsageRecording', () => {
  const record = jest.fn();
  const doGenerate = jest.fn();
  const doStream = jest.fn();
  const model = withKeyUsageRecording({ doGenerate, doStream } as unknown as LanguageModelV3, 'GOA-Default');

  beforeEach(() => {
    record.mockReset();
    doGenerate.mockReset();
    doStream.mockReset();
    setUsageLedger({ record } as unknown as UsageLedger);
  });

  afterAll(() => {
    setUsageLedger(undefined);
  });

  it('records the tokens of a call for the tenant, agent and user it was made for', async () => {
    // Arrange
    doGenerate.mockResolvedValue({ content: [], usage: USAGE });

    // Act
    await runWithUsageContext(CONTEXT, () => model.doGenerate({ prompt: [] }));

    // Assert
    expect(record).toHaveBeenCalledWith({
      ...CONTEXT,
      model: 'GOA-Default',
      outcome: 'ok',
      inputTokens: 900,
      outputTokens: 100,
      totalTokens: 1000,
    });
  });

  it('records a streamed call once its finish part arrives', async () => {
    // Arrange
    doStream.mockResolvedValue({
      stream: streamOf([
        { type: 'text-delta', id: '0', delta: 'Hi' },
        { type: 'finish', usage: USAGE, finishReason: { unified: 'stop', raw: 'stop' } },
      ]),
    });

    // Act
    const { stream } = await runWithUsageContext(CONTEXT, () => model.doStream({ prompt: [] }));
    await drain(stream);

    // Assert
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ agent: 'formGenerationAgent', totalTokens: 1000 }));
  });

  it("records a call MaaS refused for the key's limit, with its count", async () => {
    // Arrange
    doGenerate.mockRejectedValue(tokenLimitError());

    // Act
    const call = runWithUsageContext(CONTEXT, () => model.doGenerate({ prompt: [] }));

    // Assert
    await expect(call).rejects.toThrow('token limit exceeded');
    expect(record).toHaveBeenCalledWith({
      ...CONTEXT,
      model: 'GOA-Default',
      outcome: 'rate_limited',
      reported: { used: 21000, limit: 20000, window: '1m' },
    });
  });

  it('counts a stream that fails once, not again for the finish part that follows the error', async () => {
    // Arrange
    doStream.mockResolvedValue({
      stream: streamOf([
        { type: 'error', error: { message: 'Upstream failure', type: 'server_error' } },
        { type: 'finish', usage: USAGE, finishReason: { unified: 'error', raw: undefined } },
      ]),
    });

    // Act
    const { stream } = await model.doStream({ prompt: [] });
    await drain(stream);

    // Assert
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'error' }));
  });

  it('does not record a call that was stopped, which used nothing on the key', async () => {
    // Arrange
    doGenerate.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));

    // Act
    const call = model.doGenerate({ prompt: [] });

    // Assert
    await expect(call).rejects.toThrow('aborted');
    expect(record).not.toHaveBeenCalled();
  });
});
