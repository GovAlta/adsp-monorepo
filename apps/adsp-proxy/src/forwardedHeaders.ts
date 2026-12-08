import type { IncomingHttpHeaders } from 'http';

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value;
}

// Trust model: the proxy keeps today's behaviour and makes no decision on these headers. It appends its peer to
// X-Forwarded-For and sets X-Forwarded-Proto and X-Forwarded-Port only when they are absent. A caller can still supply
// them, as a caller can today without the proxy. They are not authoritative: authorization must never use them.
export function forwardedHeaders(
  incoming: IncomingHttpHeaders,
  remoteAddress: string | undefined,
  localPort: number,
): Record<string, string> {
  const peer = remoteAddress?.startsWith('::ffff:') ? remoteAddress.substring('::ffff:'.length) : remoteAddress;
  const forwardedFor = [headerValue(incoming['x-forwarded-for']), peer].filter((value) => !!value).join(', ');

  const headers: Record<string, string> = {
    'x-forwarded-proto': headerValue(incoming['x-forwarded-proto']) || 'http',
    'x-forwarded-port': headerValue(incoming['x-forwarded-port']) || `${localPort}`,
  };
  if (forwardedFor) {
    headers['x-forwarded-for'] = forwardedFor;
  }
  return headers;
}
