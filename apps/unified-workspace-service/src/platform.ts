import { AdspId, type initializePlatform } from '@abgov/adsp-service-sdk';
import { WorkspaceAuditActions } from './audit';
import type { createEnvironment } from './environments/environment';

export function platformOptions(env: ReturnType<typeof createEnvironment>): Parameters<typeof initializePlatform>[0] {
  return {
    serviceId: AdspId.parse(env.KEYCLOAK_SERVICE_CLIENT_ID),
    clientSecret: env.KEYCLOAK_SERVICE_CLIENT_SECRET,
    accessServiceUrl: new URL(env.KEYCLOAK_ROOT_URL),
    directoryUrl: new URL(env.DIRECTORY_URL),
    displayName: 'Unified workspace service',
    description: 'Backend for the ADSP Unified Workspace.',
    auditActions: env.REGISTER_AUDIT_ACTIONS ? WorkspaceAuditActions : undefined,
  };
}
