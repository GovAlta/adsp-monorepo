import { HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { getMetrics } from '../metrics';
import { StoreUnavailableError } from '../signIn/store';
import { canCreateTenants } from '../tenants/createRoles';
import { hasNoTenantsLeft, tenantCount } from '../tenants/creationLimit';
import { checkTenantName } from '../tenants/tenantName';
import { createTenantServiceClient, TenantRecord, TenantServiceClient } from '../tenants/tenantService';
import { withLiveToolPermit } from './liveToolLimit';
import { CallerSignIn, CallerTenantCreation, LiveToolDefinition, WRITE_TOOL_ANNOTATIONS } from './types';
import { classifyUpstreamError, SIGN_IN_AGAIN } from './upstreamErrors';

const TOOL_NAME = 'create_tenant';

type TenantStatus = 'provisioning' | 'active' | 'failed';

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

function statusResult(id: string, name: string, tenant: TenantRecord | undefined): CallToolResult {
  if (!tenant) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text:
            `Creating the tenant "${name}" failed and was rolled back, so it doesn't exist. ` +
            'Tell the user, and ask whether to try again; the ADSP team can say what went wrong.',
        },
      ],
      structuredContent: { status: 'failed' satisfies TenantStatus, tenant: { id, name } },
    };
  }
  if (tenant.status === 'active') {
    return {
      content: [
        {
          type: 'text',
          text: `The tenant "${tenant.name}" is ready. Its realm is ${tenant.realm}; use that realm for work in the tenant.`,
        },
      ],
      structuredContent: {
        status: 'active' satisfies TenantStatus,
        tenant: { id, name: tenant.name, realm: tenant.realm },
      },
    };
  }
  return {
    content: [
      {
        type: 'text',
        text:
          `The tenant "${tenant.name}" is still being set up, which usually takes a minute or two. ` +
          'Wait a little, then call create_tenant again with the same name to check.',
      },
    ],
    structuredContent: { status: 'provisioning' satisfies TenantStatus, tenant: { id, name: tenant.name } },
  };
}

function describeError(err: unknown): string {
  if (err instanceof StoreUnavailableError) {
    return `This server's sign-in store is unavailable. Call ${TOOL_NAME} again shortly.`;
  }
  if (err instanceof ServiceNotInDirectoryError) {
    return "This server can't find tenant-service in the ADSP directory, so it can't create tenants. Try again later.";
  }
  if (err instanceof HttpRequestError) {
    if (err.status === 401) {
      return `${SIGN_IN_AGAIN} Call ${TOOL_NAME} again to get a new sign-in link.`;
    }
    if (err.status >= 500) {
      return `The ADSP platform returned an error (${err.status}). It may be experiencing an outage — try again shortly.`;
    }
    return `tenant-service refused the request (${err.status}).`;
  }
  if (err instanceof TypeError) {
    return 'Could not reach the ADSP platform. Try again shortly.';
  }
  return 'Could not create the tenant. Try again shortly.';
}

async function checkProgress(
  caller: CallerSignIn,
  tenantCreation: CallerTenantCreation,
  tenants: TenantServiceClient,
  id: string,
  name: string,
): Promise<CallToolResult> {
  const { accessToken } = await caller.getCoreToken();
  const tenant = await tenants.get(accessToken, id);
  if (!tenant) {
    await tenantCreation.forgetCreated(name);
  }
  return statusResult(id, name, tenant);
}

async function askForConfirmation(
  caller: CallerSignIn,
  tenantCreation: CallerTenantCreation,
  tenants: TenantServiceClient,
  name: string,
): Promise<CallToolResult> {
  // Before the confirmation, so the user is never sent to sign in for a name that can't be used.
  if (!(await tenants.isNameFree(name))) {
    return errorResult(`The name "${name}" is already used by another tenant. Ask the user for a different name.`);
  }
  // Without a sign-in yet, the confirmation page's own sign-in gives the server its token and checks the role there.
  const token = await caller.findCoreToken();
  if (token && !canCreateTenants(token.accessToken)) {
    return errorResult(
      "The user's ADSP account doesn't have the beta-tester role, which creating a tenant needs. " +
        'Ask them to request it from the ADSP team, then try again.',
    );
  }
  if (token) {
    const limit = await tenants.getCreationLimit(token.accessToken);
    if (hasNoTenantsLeft(limit)) {
      return errorResult(
        `The user has reached their limit of ${tenantCount(limit.limit)} in ${tenantCreation.environment}: they ` +
          `already administer ${limit.used}. Tell them; the ADSP team can raise the limit or remove one of their ` +
          `tenants. Don't call ${TOOL_NAME} again until they have.`,
      );
    }
  }

  const { url, elicitationId } = await tenantCreation.openConfirmation(name);
  throw new UrlElicitationRequiredError(
    [
      {
        mode: 'url',
        elicitationId,
        url,
        message: `Sign in to ADSP in your browser and confirm that you want to create the tenant "${name}" in ${tenantCreation.environment}.`,
      },
    ],
    `Confirmation required. Open ${url} in a browser to confirm creating the tenant "${name}", then call ` +
      `${TOOL_NAME} again with the same name.`,
  );
}

/**
 * Hosted server only. Nothing is created until the user clicks Create on a page this server serves, signed in to
 * ADSP in their browser; the agent can only ask for that page and then check on the result.
 */
export function createCreateTenantTools(
  createTenants: (directoryServiceUrl: string) => TenantServiceClient = createTenantServiceClient,
): LiveToolDefinition[] {
  return [
    {
      kind: 'live',
      name: TOOL_NAME,
      annotations: WRITE_TOOL_ANNOTATIONS,
      description:
        'Create a new ADSP tenant for the signed-in user, who becomes its administrator. The user must approve it in ' +
        'their browser: the call answers with a confirmation link, and nothing is created until they click Create. ' +
        'Call it again with the same name afterwards to see whether the tenant is still being set up, ready (with ' +
        'its realm) or failed. Names are letters and single spaces, up to 50 characters, without Dev, UAT, Test or ' +
        'Prod as a word. Only ask for a tenant the user wants: only the ADSP team can archive one.',
      inputSchema: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'The tenant name the user chose, for example "Child Care Subsidy".',
          },
        },
        required: ['name'],
      },
      handler: (args, context) => {
        const caller = context?.caller;
        const tenantCreation = caller?.tenantCreation;
        if (!caller || !tenantCreation) {
          return errorResult(`${TOOL_NAME} is only available on the hosted ADSP SDK MCP server.`);
        }
        const check = checkTenantName(args['name']);
        // Narrowed with `in`: this package compiles without strictNullChecks, where `!check.ok` doesn't narrow.
        if ('reason' in check) {
          return errorResult(`The tenant name can't be used: ${check.reason}`);
        }
        const { name } = check;
        const tenants = createTenants(caller.directoryServiceUrl);

        return withLiveToolPermit(async () => {
          try {
            const createdId = await tenantCreation.findCreated(name);
            return createdId
              ? await checkProgress(caller, tenantCreation, tenants, createdId, name)
              : await askForConfirmation(caller, tenantCreation, tenants, name);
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
