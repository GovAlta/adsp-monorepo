import { AsyncLocalStorage } from 'async_hooks';

/** Who a model call is made for, so each call on the shared model key can be attributed. */
export interface UsageContext {
  tenantId?: string;
  tenantName?: string;
  agent?: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<UsageContext>();

/** Runs work, and every model call it makes, as made for the given tenant, user and agent. */
export function runWithUsageContext<T>(context: UsageContext, work: () => T): T {
  return storage.run(context, work);
}

/** The context of the work in progress; empty outside any, such as for a background job. */
export function getUsageContext(): UsageContext {
  return storage.getStore() ?? {};
}

/** Names the agent once a message says which one it is for. */
export function setUsageAgent(agent: string): void {
  const context = storage.getStore();
  if (context) {
    context.agent = agent;
  }
}
