import { HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { UpstreamErrorType } from '../metrics';
import { StoreUnavailableError } from '../signIn/store';
import type { McpTransportKind } from './types';

export const SIGN_IN_AGAIN = 'Your ADSP sign-in was rejected or has expired. Sign in again through your AI client.';

/** How the tenant-scoped live tools' descriptions end, by transport. */
export const LIVE_TOOL_SIGN_IN: Record<McpTransportKind, string> = {
  stdio:
    'Requires authentication: run `npx @abgov/adsp-cli login` once in a terminal (interactive), or set ' +
    'ADSP_CLIENT_ID and ADSP_CLIENT_SECRET environment variables for non-interactive/CI use.',
  http: 'Not available on this hosted server yet: it reads one of your tenants, and signing in to a tenant is coming soon.',
};

/** Until tenant sign-in lands (CS-5865), the hosted server has no token these tools may use. */
export function tenantSignInUnavailable(toolName: string): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text:
          `${toolName} reads one of your tenants, so it needs a sign-in to that tenant, which this hosted server ` +
          "doesn't offer yet. To use it now, run this MCP server locally with `npx @abgov/adsp-sdk-mcp-server`.",
      },
    ],
  };
}

export function classifyUpstreamError(err: unknown): UpstreamErrorType {
  // Ours, not the platform's: counting it as a platform error would hide an outage of our own store.
  if (err instanceof StoreUnavailableError) {
    return 'store_unavailable';
  }
  if (err instanceof ServiceNotInDirectoryError) {
    return 'not_in_directory';
  }
  if (err instanceof HttpRequestError) {
    return err.status >= 500 ? 'http_5xx' : 'http_4xx';
  }
  // fetch reports connection failures (refused, DNS, TLS) as TypeError.
  if (err instanceof TypeError) {
    return 'network';
  }
  return 'other';
}
