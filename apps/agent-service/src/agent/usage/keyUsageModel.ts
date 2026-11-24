import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from '@ai-sdk/provider';
import { isModelFailure, isModelRateLimit, readRateLimitReport } from '../model/streamAbort';
import { toTokenUsage } from '../model/usageRecordingModel';
import { getUsageContext, type UsageContext } from './context';
import { getUsageLedger, type ModelCallRecord } from './ledger';

type CallResult = Pick<ModelCallRecord, 'outcome' | 'inputTokens' | 'outputTokens' | 'totalTokens' | 'reported'>;

function tokensOf(usage: LanguageModelV3Usage | undefined): CallResult {
  const { inputTokens = 0, outputTokens = 0, totalTokens } = toTokenUsage(usage) ?? {};
  return { outcome: 'ok', inputTokens, outputTokens, totalTokens: totalTokens ?? inputTokens + outputTokens };
}

/** A refusal for the key's rate limit, with MaaS's own count, or another failure of the endpoint. Aborts are not calls. */
function failureOf(error: unknown): CallResult | undefined {
  if (isModelRateLimit(error)) {
    const report = readRateLimitReport(error);
    return {
      outcome: 'rate_limited',
      ...(report ? { reported: { used: report.used, limit: report.limit, window: report.window } } : {}),
    };
  }
  return isModelFailure(error) ? { outcome: 'error' } : undefined;
}

function record(context: UsageContext, model: string, result: CallResult | undefined): void {
  if (result) {
    getUsageLedger()?.record({ ...context, model, ...result });
  }
}

/**
 * Records every call a model makes on the shared key, with the tenant, agent and user it was made for, so the key's
 * usage can be shown live. Covers calls that are not part of an agent's own reply, such as the prompt injection check,
 * form planning and memory. The context is read when the call starts.
 */
export function withKeyUsageRecording<T extends LanguageModelV3>(model: T, modelId: string): T {
  return new Proxy(model, {
    get(target, property, receiver) {
      if (property === 'doGenerate') {
        return async (options: LanguageModelV3CallOptions) => {
          const context = { ...getUsageContext() };
          try {
            const result = await target.doGenerate(options);
            record(context, modelId, tokensOf(result.usage));
            return result;
          } catch (error) {
            record(context, modelId, failureOf(error));
            throw error;
          }
        };
      }
      if (property === 'doStream') {
        return async (options: LanguageModelV3CallOptions) => {
          const context = { ...getUsageContext() };
          let result: Awaited<ReturnType<LanguageModelV3['doStream']>>;
          try {
            result = await target.doStream(options);
          } catch (error) {
            record(context, modelId, failureOf(error));
            throw error;
          }

          // An error part is followed by a finish part, which must not count the failed call a second time.
          let failed = false;
          return {
            ...result,
            stream: result.stream.pipeThrough(
              new TransformStream<LanguageModelV3StreamPart, LanguageModelV3StreamPart>({
                transform(part, controller) {
                  if (part.type === 'error' && !failed) {
                    failed = true;
                    record(context, modelId, failureOf(part.error) ?? { outcome: 'error' });
                  } else if (part.type === 'finish' && !failed) {
                    record(context, modelId, tokensOf(part.usage));
                  }
                  controller.enqueue(part);
                },
              }),
            ),
          };
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
