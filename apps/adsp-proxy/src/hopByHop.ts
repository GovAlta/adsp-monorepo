import type { IncomingHttpHeaders } from 'http';

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'upgrade'];

// Removes the headers that apply to one connection only (RFC 9110 section 7.6.1), including any the Connection header names.
export function removeHopByHopHeaders(headers: IncomingHttpHeaders): void {
  const named = (headers.connection || '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => !!name);
  for (const name of [...HOP_BY_HOP, ...named]) {
    delete headers[name];
  }
}
