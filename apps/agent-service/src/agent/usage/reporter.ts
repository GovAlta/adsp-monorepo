import { adspId, type ServiceDirectory, type TokenProvider } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import type { Logger } from 'winston';
import { USAGE_RECORDED_EVENT, type ModelCallRecord, type UsageLedger } from './ledger';

const VALUE_SERVICE_ID = adspId`urn:ads:platform:value-service:v1`;
export const MODEL_USAGE_NAMESPACE = 'agent-service';
export const MODEL_USAGE_VALUE = 'model-usage';
const METRIC_PREFIX = `${MODEL_USAGE_NAMESPACE}:${MODEL_USAGE_VALUE}`;
const UNATTRIBUTED_AGENT = 'unattributed';
export const REPORT_INTERVAL_MS = 60_000;

const usageProperties = [
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'calls',
  'rateLimited',
  'refused',
  'errors',
] as const;

/** The value a tenant's model usage is reported as: one record per agent and model each minute it was used. */
export const ModelUsageValueDefinition = {
  id: MODEL_USAGE_VALUE,
  name: 'Model usage',
  description:
    'Tokens and model calls an agent used in one minute, with the calls refused for the model key limit or the token budget.',
  jsonSchema: {
    type: 'object',
    properties: Object.fromEntries(usageProperties.map((property) => [property, { type: 'number' }])),
  },
};

interface UsageTally {
  agent: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Calls made on the key: answered, refused by its limit, or failed. */
  calls: number;
  rateLimited: number;
  /** Messages the service's own token budget turned away before any call. */
  refused: number;
  errors: number;
}

/** An agent ID as a metric name segment, which value service metric names keep to letters, digits, - and _. */
export function agentMetricKey(agent?: string): string {
  return agent ? agent.replace(/[^A-Za-z0-9_-]/g, '-') : UNATTRIBUTED_AGENT;
}

function emptyTally(agent: string, model: string): UsageTally {
  return {
    agent,
    model,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    calls: 0,
    rateLimited: 0,
    refused: 0,
    errors: 0,
  };
}

function addCall(tally: UsageTally, call: ModelCallRecord): void {
  tally.inputTokens += call.inputTokens ?? 0;
  tally.outputTokens += call.outputTokens ?? 0;
  tally.totalTokens += call.totalTokens ?? 0;
  if (call.outcome === 'refused') {
    tally.refused += 1;
    return;
  }
  tally.calls += 1;
  if (call.outcome === 'rate_limited') {
    tally.rateLimited += 1;
  } else if (call.outcome === 'error') {
    tally.errors += 1;
  }
}

/** Metrics with no use in the period are left out; value service reads a missing metric as nothing used. */
function metricsOf(tally: UsageTally): Record<string, number> {
  const agentPrefix = `${MODEL_USAGE_NAMESPACE}:agent:${tally.agent}`;
  const metrics: Record<string, number> = {
    [`${METRIC_PREFIX}:tokens`]: tally.totalTokens,
    [`${METRIC_PREFIX}:input-tokens`]: tally.inputTokens,
    [`${METRIC_PREFIX}:output-tokens`]: tally.outputTokens,
    [`${METRIC_PREFIX}:calls`]: tally.calls,
    [`${METRIC_PREFIX}:rate-limited`]: tally.rateLimited,
    [`${METRIC_PREFIX}:refused`]: tally.refused,
    [`${METRIC_PREFIX}:errors`]: tally.errors,
    [`${agentPrefix}:tokens`]: tally.totalTokens,
    [`${agentPrefix}:calls`]: tally.calls,
  };
  return Object.fromEntries(Object.entries(metrics).filter(([, value]) => value > 0));
}

interface ModelUsageReporterProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  now?: () => Date;
}

/**
 * Reports each tenant's model usage to value service, where it is kept long after the usage ledger prunes it, rolled
 * up by day and month, and shown in the tenant's reports. Calls are totalled per tenant, agent and model and written
 * once a minute, so a busy agent adds a record a minute rather than one per call. Calls with no tenant, such as those
 * of core users, are not reported.
 */
export class ModelUsageReporter {
  private readonly tallies = new Map<string, Map<string, UsageTally>>();

  constructor(private readonly props: ModelUsageReporterProps) {}

  add(call: ModelCallRecord): void {
    if (!call.tenantId) {
      return;
    }
    const agent = agentMetricKey(call.agent);
    const key = `${agent}|${call.model}`;
    let tenantTallies = this.tallies.get(call.tenantId);
    if (!tenantTallies) {
      tenantTallies = new Map();
      this.tallies.set(call.tenantId, tenantTallies);
    }
    let tally = tenantTallies.get(key);
    if (!tally) {
      tally = emptyTally(agent, call.model);
      tenantTallies.set(key, tally);
    }
    addCall(tally, call);
  }

  /** Writes the usage totalled since the last report. A write that fails is logged and its usage is not reported. */
  async report(): Promise<void> {
    if (!this.tallies.size) {
      return;
    }
    const pending = [...this.tallies.entries()];
    this.tallies.clear();

    const { logger, directory, tokenProvider, now = () => new Date() } = this.props;
    const timestamp = now();
    // The directory gives the API's URL, such as https://value-service/value/v1, with or without a trailing slash.
    const apiUrl = (await directory.getServiceUrl(VALUE_SERVICE_ID)).href.replace(/\/?$/, '/');
    const valueUrl = new URL(`${MODEL_USAGE_NAMESPACE}/values/${MODEL_USAGE_VALUE}`, apiUrl);

    for (const [tenantId, tenantTallies] of pending) {
      const records = [...tenantTallies.values()].map((tally) => ({
        timestamp,
        tenantId,
        context: { agent: tally.agent, ...(tally.model ? { model: tally.model } : {}) },
        value: Object.fromEntries(usageProperties.map((property) => [property, tally[property]])),
        metrics: metricsOf(tally),
      }));
      try {
        const token = await tokenProvider.getAccessToken();
        await axios.post(valueUrl.href, records, {
          headers: { Authorization: `Bearer ${token}` },
          params: { tenantId },
          timeout: 30_000,
        });
      } catch (err) {
        logger.warn(`Failed to report model usage to value service: ${err instanceof Error ? err.message : err}`, {
          context: 'ModelUsageReporter',
          tenant: tenantId,
        });
      }
    }
  }

  /** Reports every call the ledger records, once a minute. Returns a function that stops reporting. */
  start(ledger: UsageLedger, intervalMs = REPORT_INTERVAL_MS): () => void {
    const onRecorded = (call: ModelCallRecord) => this.add(call);
    ledger.on(USAGE_RECORDED_EVENT, onRecorded);
    const timer = setInterval(() => {
      this.report().catch((err) => {
        this.props.logger.warn(`Failed to report model usage: ${err}`, { context: 'ModelUsageReporter' });
      });
    }, intervalMs);
    timer.unref();

    return () => {
      clearInterval(timer);
      ledger.off(USAGE_RECORDED_EVENT, onRecorded);
    };
  }
}
