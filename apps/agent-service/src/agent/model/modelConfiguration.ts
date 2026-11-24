import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { AgentExecutionOptions } from '@mastra/core/agent';
import { environment } from '../../environments/environment';
import {
  ACCESS_SERVICE_AGENT_ID,
  FORM_GENERATION_AGENT_ID,
  NOTIFICATION_TEMPLATE_AGENT_ID,
  PDF_GENERATION_AGENT_ID,
} from './executionLimits';
import { createRetryingFetch } from './modelFetch';
import { getModelLimits, withModelLimits } from './modelLimits';
import { RATE_LIMIT_MAX_WAIT_MS, withRateLimitWait } from './rateLimitWait';
import { withKeyUsageRecording } from '../usage/keyUsageModel';
import { withBackgroundPacing } from '../queue/pacer';

export interface AgentModelConfiguration {
  id?: string;
  reasoningEffort?: string;
  headers?: Record<string, string>;
}

export function getAgentModelId(agentId?: string, modelConfig?: AgentModelConfiguration): string {
  if (modelConfig?.id) {
    return modelConfig.id;
  }
  return agentId === FORM_GENERATION_AGENT_ID && environment.AGENT_FORM_GENERATION_MODEL
    ? environment.AGENT_FORM_GENERATION_MODEL
    : environment.MODEL;
}

/**
 * How long an agent's model calls wait for the key's token limit instead of failing. A live reply waits a short while,
 * after which the user can queue the request instead. A form build's chat agent waits longer: it calls the model
 * several times around one long run, so ending its reply on a limit that frees up within minutes would leave the build
 * half done.
 */
export function rateLimitWaitMs(agentId?: string): number {
  return agentId === FORM_GENERATION_AGENT_ID ? RATE_LIMIT_MAX_WAIT_MS : environment.AGENT_LIVE_WAIT_MAX_MS;
}

interface AgentModelOptions {
  /** How long to wait and call again while the key's token limit refuses a call, instead of failing it; 0 fails. */
  rateLimitWaitMs?: number;
}

/**
 * The model for an agent. An OpenAI-compatible endpoint is built here rather than by Mastra's model router, because
 * the router leaves out stream_options.include_usage, so the endpoint reports no token usage on streamed replies.
 * Brief connection failures are retried, the model is held to the limits configured for it, background work waits for
 * spare room on the key, and every call is recorded against the key's usage, including each call the key's limit refuses.
 */
export function getAgentModelConfiguration(
  modelId = environment.MODEL,
  modelConfig?: AgentModelConfiguration,
  { rateLimitWaitMs: maxWaitMs = 0 }: AgentModelOptions = {},
) {
  if (!environment.MODEL_URL) {
    return modelId;
  }

  const model = createOpenAICompatible({
    name: 'openai',
    baseURL: environment.MODEL_URL,
    apiKey: environment.MODEL_API_KEY,
    headers: modelConfig?.headers,
    includeUsage: true,
    supportsStructuredOutputs: true,
    fetch: createRetryingFetch(environment.MODEL_CONNECTION_RETRIES),
  }).chatModel(modelId);
  const recorded = withKeyUsageRecording(
    withBackgroundPacing(withModelLimits(model, getModelLimits(modelId))),
    modelId,
  );
  return maxWaitMs > 0 ? withRateLimitWait(recorded, { maxWaitMs }) : recorded;
}

/** The longest reply an agent's model may write in one call, for agents that set one. */
export function getAgentMaxOutputTokens(agentId?: string): number | undefined {
  switch (agentId) {
    case ACCESS_SERVICE_AGENT_ID:
      return environment.AGENT_ACCESS_MAX_OUTPUT_TOKENS;
    case NOTIFICATION_TEMPLATE_AGENT_ID:
      return environment.AGENT_NOTIFICATION_MAX_OUTPUT_TOKENS;
    case PDF_GENERATION_AGENT_ID:
      return environment.AGENT_PDF_MAX_OUTPUT_TOKENS;
    default:
      return undefined;
  }
}

export function getAgentProviderOptions(
  agentId?: string,
  modelConfig?: AgentModelConfiguration,
): AgentExecutionOptions['providerOptions'] | undefined {
  const isFormGen = agentId === FORM_GENERATION_AGENT_ID;
  const maxOutputTokens = getAgentMaxOutputTokens(agentId);
  if (!isFormGen && !maxOutputTokens && !modelConfig?.reasoningEffort) {
    return undefined;
  }

  const providerOpts: Record<string, string | boolean | number> = {};

  // Reasoning models such as gpt-5.1 reject max_tokens, which the OpenAI-compatible provider sends for
  // maxOutputTokens, so the reply limit goes on the wire as max_completion_tokens instead.
  if (maxOutputTokens && environment.MODEL_URL) {
    providerOpts.max_completion_tokens = maxOutputTokens;
  }

  if (isFormGen) {
    // Use the key convention that matches the active provider path:
    // OpenAI-compatible (MODEL_URL) passes options closer to the wire format (snake_case);
    // native Anthropic path uses Mastra's camelCase SDK convention.
    if (environment.MODEL_URL) {
      providerOpts.parallel_tool_calls = false;
    } else {
      providerOpts.parallelToolCalls = false;
    }
  }

  const effort = modelConfig?.reasoningEffort || (isFormGen ? (environment.AGENT_FORM_GENERATION_REASONING_EFFORT || '') : '');
  if (effort) {
    providerOpts.reasoningEffort = effort;
  }

  return Object.keys(providerOpts).length > 0 ? { openai: providerOpts } : undefined;
}

/** @deprecated Use getAgentProviderOptions(FORM_GENERATION_AGENT_ID) instead. */
export function getFormGenerationProviderOptions(): AgentExecutionOptions['providerOptions'] {
  return getAgentProviderOptions(FORM_GENERATION_AGENT_ID) ?? { openai: {} };
}

export type GenerationRole = 'planner' | 'step';

/** Step building is mechanical transcription and can run on a smaller model than planning. */
export function getGenerationModelId(role: GenerationRole): string {
  const stepModel = role === 'step' ? environment.AGENT_FORM_GENERATION_STEP_MODEL : '';

  return stepModel || getAgentModelId(FORM_GENERATION_AGENT_ID);
}

/** Planner and step-builder calls use no tools, so they take reasoning effort without the tool-call settings. */
export function getGenerationReasoningOptions(role?: GenerationRole): AgentExecutionOptions['providerOptions'] {
  return { openai: reasoningEffortOptions(role) };
}

function reasoningEffortOptions(role?: GenerationRole) {
  const effort = roleReasoningEffort(role) || environment.AGENT_FORM_GENERATION_REASONING_EFFORT;

  return effort ? { reasoningEffort: effort } : {};
}

function roleReasoningEffort(role?: GenerationRole): string {
  if (role === 'planner') {
    return environment.AGENT_FORM_GENERATION_PLANNER_REASONING_EFFORT;
  }

  return role === 'step' ? environment.AGENT_FORM_GENERATION_STEP_REASONING_EFFORT : '';
}
