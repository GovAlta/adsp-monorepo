import { StoreUnavailableError } from '../signIn/store';
import { getServiceUrls, HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { getMetrics } from '../metrics';
import { withLiveToolPermit } from './liveToolLimit';
import { CallerSignIn, LIVE_TOOL_ANNOTATIONS, LiveToolDefinition } from './types';
import { classifyUpstreamError, SIGN_IN_AGAIN } from './upstreamErrors';

const TOOL_NAME = 'list_my_tenants';
const TENANT_SERVICE_URN = 'urn:ads:platform:tenant-service:v2';
const CREATE_TENANT_NOTE = 'The user can also create a new tenant; ask them if they want one.';
const REQUEST_TIMEOUT_MS = 10_000;

interface Tenant {
  id: string;
  name: string;
  realm: string;
}

interface TenantsResponse {
  results?: (Tenant & { status?: string })[];
}

async function fetchActiveTenants(caller: CallerSignIn, accessToken: string, email: string): Promise<Tenant[]> {
  const tenantServiceUrl = (await getServiceUrls(caller.directoryServiceUrl))[TENANT_SERVICE_URN];
  if (!tenantServiceUrl) {
    throw new ServiceNotInDirectoryError(TENANT_SERVICE_URN);
  }
  const url = new URL(`${tenantServiceUrl.replace(/\/+$/, '')}/tenants`);
  url.searchParams.set('adminEmail', email);

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new HttpRequestError(response.status, `tenant-service request failed with status ${response.status}.`);
  }
  const { results = [] } = (await response.json()) as TenantsResponse;
  return results.filter((tenant) => tenant.status === 'active').map(({ id, name, realm }) => ({ id, name, realm }));
}

function describeError(err: unknown): string {
  if (err instanceof StoreUnavailableError) {
    return `This server's sign-in store is unavailable, so it can't read your sign-in. Call ${TOOL_NAME} again shortly.`;
  }
  if (err instanceof ServiceNotInDirectoryError) {
    return "This server can't find tenant-service in the ADSP directory, so it can't list tenants. Try again later.";
  }
  if (err instanceof HttpRequestError) {
    if (err.status === 401) {
      return `${SIGN_IN_AGAIN} Call ${TOOL_NAME} again to get a new sign-in link.`;
    }
    if (err.status >= 500) {
      return `The ADSP platform returned an error (${err.status}). It may be experiencing an outage — try again shortly.`;
    }
    return `tenant-service refused to list tenants (${err.status}).`;
  }
  if (err instanceof TypeError) {
    return 'Could not reach the ADSP platform. Try again shortly.';
  }
  return 'Could not list tenants. Try again shortly.';
}

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

function tenantsResult(tenants: Tenant[]): CallToolResult {
  const lines =
    tenants.length === 0
      ? ['No active ADSP tenant lists the user as its administrator.']
      : [
          `The user administers ${tenants.length} active ADSP tenant(s):`,
          ...tenants.map(({ id, name, realm }) => `- ${name} (realm: ${realm}, id: ${id})`),
        ];
  return {
    content: [{ type: 'text', text: [...lines, CREATE_TENANT_NOTE].join('\n') }],
    structuredContent: { tenants, canCreateTenant: true, note: CREATE_TENANT_NOTE },
  };
}

/** Hosted server only: it calls tenant-service with the server's own sign-in for the caller. */
export function createListMyTenantsTools(): LiveToolDefinition[] {
  return [
    {
      kind: 'live',
      name: TOOL_NAME,
      annotations: LIVE_TOOL_ANNOTATIONS,
      description:
        'List the active ADSP tenants the signed-in user is the administrator of (name, realm and id), read live ' +
        'from tenant-service, and whether they can create another. Until the user has signed in through this ' +
        'server, it answers with a sign-in link instead.',
      inputSchema: { type: 'object', properties: {} },
      handler: (_args, context) => {
        const caller = context?.caller;
        if (!caller) {
          return errorResult(`${TOOL_NAME} is only available on the hosted ADSP SDK MCP server.`);
        }
        return withLiveToolPermit(async () => {
          try {
            const { accessToken, email, emailVerified } = await caller.getCoreToken();
            if (!email) {
              return errorResult("The user's ADSP account has no email address, so their tenants can't be found.");
            }
            // adminEmail matching trusts the email, so an unverified one could list someone else's tenants.
            if (!emailVerified) {
              return errorResult(
                "The email on the user's ADSP account isn't verified, so it can't be used to find their tenants. " +
                  'Ask them to verify it, then try again.',
              );
            }
            return tenantsResult(await fetchActiveTenants(caller, accessToken, email));
          } catch (err) {
            if (err instanceof UrlElicitationRequiredError) {
              throw err;
            }
            if (err instanceof HttpRequestError && err.status === 401) {
              await caller.forgetCoreToken();
            }
            getMetrics().recordUpstreamError(TOOL_NAME, classifyUpstreamError(err));
            return errorResult(describeError(err));
          }
        }, context?.signal);
      },
    },
  ];
}
