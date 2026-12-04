import type { IncomingHttpHeaders } from 'http';

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value;
}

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
