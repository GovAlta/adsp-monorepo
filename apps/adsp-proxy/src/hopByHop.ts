import type { IncomingHttpHeaders } from 'http';

// Which layer handles which connection-specific header:
// - This function, for normal requests: the RFC 9110 section 7.6.1 headers below, the headers that Connection names,
//   and Proxy-Authorization, because this proxy does no proxy authentication.
// - Upgrade requests keep Connection and Upgrade, because the service needs them to accept the upgrade.
// - proxyServer.ts, for responses: removes Keep-Alive and sets Connection from the client's own request.
// - Node: Transfer-Encoding and Content-Length framing in both directions. Transfer-Encoding must stay. Without it,
//   Node sends a DELETE or OPTIONS body unframed and the service reads the body as a second request.
const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'upgrade', 'proxy-authorization'];

export function removeHopByHopHeaders(headers: IncomingHttpHeaders): void {
  const named = (headers.connection || '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => !!name);
  for (const name of [...HOP_BY_HOP, ...named]) {
    delete headers[name];
  }
}
