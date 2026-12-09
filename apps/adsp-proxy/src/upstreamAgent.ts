import * as http from 'http';
import type { LookupFunction } from 'net';

export interface UpstreamAgentOptions {
  // Must be shorter than the keep-alive timeout of every service behind the proxy (5 s for Node services), so the proxy
  // closes an idle connection first and does not send a request on a connection that the service is closing (a 502).
  // The proxy removes the upstream Keep-Alive header, so the agent cannot use the timeout that the service announces.
  idleTimeoutMs: number;
  lookup?: LookupFunction;
}

export function createUpstreamAgent({ idleTimeoutMs, lookup }: UpstreamAgentOptions): http.Agent {
  return new http.Agent({ keepAlive: true, timeout: idleTimeoutMs, lookup } as http.AgentOptions);
}
