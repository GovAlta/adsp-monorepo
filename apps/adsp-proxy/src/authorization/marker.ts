import type { IncomingHttpHeaders } from 'http';

export const AUTHORIZATION_MODE_HEADER = 'x-adsp-authorization-mode';

// Only the proxy sets the marker. Node merges repeated headers into one lower-case key, so one delete removes them all.
export function stripAuthorizationMarker(headers: IncomingHttpHeaders): void {
  delete headers[AUTHORIZATION_MODE_HEADER];
}
