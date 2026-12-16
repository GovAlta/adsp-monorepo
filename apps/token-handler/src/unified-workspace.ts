import { MULTI_TENANT_PATH } from './multi-tenant';

export const UNIFIED_WORKSPACE_CLIENT_ID = 'unified-workspace';

const TENANT_SERVICES = [
  'form-service',
  'file-service',
  'notification-service',
  'configuration-service',
  'event-service',
  'status-service',
  'feedback-service',
  'audit-service',
  'value-service',
];

/**
 * Core configuration for the ADSP Unified Workspace. It signs in to the core realm and to each of the user's tenants
 * through the multi-tenant endpoints, which the workspace's site proxies, so the redirect URI is on that origin.
 */
export function createUnifiedWorkspaceClient(appUrl: string) {
  const origin = new URL(appUrl).origin;
  const target = (id: string) => [id, { id, upstream: `urn:ads:platform:${id}` }] as const;
  return {
    [UNIFIED_WORKSPACE_CLIENT_ID]: {
      id: UNIFIED_WORKSPACE_CLIENT_ID,
      name: 'ADSP Unified Workspace',
      description: "Used by the ADSP Unified Workspace to make platform API requests in each of the user's tenants.",
      redirectUris: [`${origin}${MULTI_TENANT_PATH}/clients/${UNIFIED_WORKSPACE_CLIENT_ID}/callback`],
      // One page completes every sign in: the top level core sign in, the redirect chain, frames and the popup.
      successRedirectUrl: '/sign-in-complete.html',
      failureRedirectUrl: '/sign-in-complete.html',
      // Tenant realms broker to the core realm session, so signing in to a tenant needs no prompt.
      idpHint: 'core',
      targets: Object.fromEntries([...TENANT_SERVICES, 'unified-workspace-service'].map(target)),
    },
  };
}
