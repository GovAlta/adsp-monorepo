import * as http from 'http';
import type { LookupFunction } from 'net';

// Node services close a keep-alive connection after 5 s without a request. The proxy closes an idle connection first,
// so that it does not send a request on a connection that the service is closing (the client would get a 502).
// The proxy removes the upstream Keep-Alive header, so the agent cannot use the timeout that the service announces.
export const UPSTREAM_IDLE_TIMEOUT_MS = 4000;

export interface UpstreamAgentOptions {
  lookup?: LookupFunction;
  idleTimeoutMs?: number;
}

export function createUpstreamAgent({
  lookup,
  idleTimeoutMs = UPSTREAM_IDLE_TIMEOUT_MS,
}: UpstreamAgentOptions = {}): http.Agent {
  return new http.Agent({ keepAlive: true, timeout: idleTimeoutMs, lookup } as http.AgentOptions);
}
