import { HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { REALM_PATTERN } from '../config';
import { getMetrics } from '../metrics';
import { CoreEmailUnverifiedError, NotATenantRealmError, TenantSignInRejectedError } from '../signIn/serverSignIn';
import { StoreUnavailableError } from '../signIn/store';
import { fetchActiveTenants } from './tenants';
import type { CallerSignIn } from './types';
import { classifyUpstreamError, SIGN_IN_AGAIN } from './upstreamErrors';
import { access } from 'node:fs';

/** The hosted server's `tenant` argument for tools that read one of the caller's tenants. */
export const TENANT_ARGUMENT = {
  type: 'string',
  description: 'The tenant to read: its name or realm, as list_my_tenants gives them.',
} as const;

interface ResolvedTenant {
  realm: string;
  label: string;
}

type Phase = 'resolve' | 'call';

const errorResult = (text: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text }] });
// The argument comes from the model, so it is quoted and cut short before it is echoed back.
const quoted = (tenant: string) => JSON.stringify(tenant.slice(0, 64));

async function resolveTenant(caller: CallerSignIn, tenant: string): Promise<ResolvedTenant | undefined> {
  const { accessToken, email, emailVerified } = await caller.getCoreToken();
  if (!email || !emailVerified) {
    throw new CoreEmailUnverifiedError();
  }
  const wanted = tenant.toLowerCase();
  const match = (await fetchActiveTenants(caller, accessToken, email)).find(
    ({ name, realm }) => name.toLowerCase() === wanted || realm === tenant,
  );
  if (match) {
    return { realm: match.realm, label: match.name };
  }
  // A tenant admin who isn't the tenant's recorded administrator only knows its realm; the sign-in checks the role.
  return REALM_PATTERN.test(tenant) ? { realm: tenant, label: tenant } : undefined;
}

function describeError(toolName: string, label: string, err: unknown): string {
  if (err instanceof StoreUnavailableError) {
    return `This server's sign-in store is unavailable, so it can't read your sign-in. Call ${toolName} again shortly.`;
  }
  if (err instanceof ServiceNotInDirectoryError) {
    return `This server can't find a service ${toolName} needs in the ADSP directory. Try again later.`;
  }
  if (err instanceof HttpRequestError) {
    if (err.status === 403) {
      return `ADSP refused to let you read this from ${label} (403).`;
    }
    if (err.status >= 500) {
      return `The ADSP platform returned an error (${err.status}). It may be experiencing an outage — try again shortly.`;
    }
    return `Request failed with status ${err.status}.`;
  }
  if (err instanceof TypeError) {
    return 'Could not reach the ADSP platform. Try again shortly.';
  }
  return `${toolName} failed. Try again shortly.`;
}

function rejectionText(toolName: string, label: string, err: TenantSignInRejectedError): string {
  return err.reason === 'not-tenant-admin'
    ? `You are not a tenant admin of ${label}, so ${toolName} can't read it.`
    : `The account you signed in to ${label} with isn't the one you're signed in to ADSP with. Call ${toolName} ` +
        `again and sign in to ${label} with the same account.`;
}

async function failed(
  toolName: string,
  caller: CallerSignIn,
  err: unknown,
  phase: Phase,
  tenant: ResolvedTenant,
): Promise<CallToolResult> {
  if (err instanceof UrlElicitationRequiredError) {
    throw err;
  }
  if (err instanceof TenantSignInRejectedError) {
    getMetrics().recordUpstreamError(toolName, 'sign_in_rejected');
    return errorResult(rejectionText(toolName, tenant.label, err));
  }
  if (err instanceof CoreEmailUnverifiedError) {
    return errorResult(
      "Your ADSP account has no verified email, so this server can't match you to a tenant sign-in. " +
        'Verify it, then try again.',
    );
  }
  if (err instanceof NotATenantRealmError) {
    return errorResult(`${tenant.label} is the ADSP core realm, not a tenant. Pass a tenant from list_my_tenants.`);
  }
  getMetrics().recordUpstreamError(toolName, classifyUpstreamError(err));
  if (err instanceof HttpRequestError && err.status === 401) {
    await (phase === 'resolve' ? caller.forgetCoreToken() : caller.forgetTenantToken(tenant.realm));
    return errorResult(`${SIGN_IN_AGAIN} Call ${toolName} again to get a new sign-in link.`);
  }
  return errorResult(describeError(toolName, tenant.label, err));
}

/**
 * Resolves the caller's `tenant` argument, then runs `call` with this server's token for them in that tenant's realm.
 * Rethrows a sign-in prompt, so the client shows it; every other failure becomes an error result naming the tenant.
 */
export async function callWithTenantToken(
  toolName: string,
  caller: CallerSignIn,
  tenantArgument: unknown,
  call: (accessToken: string) => Promise<CallToolResult>,
): Promise<CallToolResult> {
  const tenant = typeof tenantArgument === 'string' ? tenantArgument.trim() : '';
  if (!tenant) {
    return errorResult(`${toolName} needs \`tenant\`: a tenant name or realm from list_my_tenants.`);
  }

  let resolved: ResolvedTenant | undefined;
  try {
    resolved = await resolveTenant(caller, tenant);
  } catch (err) {
    return failed(toolName, caller, err, 'resolve', { realm: '', label: quoted(tenant) });
  }
  if (!resolved) {
    return errorResult(
      `None of your tenants is named ${quoted(tenant)}. Call list_my_tenants for their names and realms.`,
    );
  }

  try {
    const { accessToken } = await caller.getTenantToken(resolved.realm);
    //console.log('TENANT Token === ', accessToken);
    return await call(accessToken);
  } catch (err) {
    return failed(toolName, caller, err, 'call', resolved);
  }
}
