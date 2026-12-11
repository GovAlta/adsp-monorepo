import { environment } from '../environments/environment';
import { ADSP_CLI_CI_CLIENT_ID } from '../keycloak/configuration';
import type { RealmClient } from './keycloak';

const KEYCLOAK_BUILT_IN_CLIENTS = [
  'account',
  'account-console',
  'admin-cli',
  'broker',
  'realm-management',
  'security-admin-console',
];
const PLATFORM_CLIENT_PREFIX = 'urn:ads:platform:';

/**
 * An app is registrable only if users sign in to it in a browser, so its tokens carry its own azp and its users'
 * client roles. A client with a service account also gets tokens for itself, which have no user. In a tenant realm,
 * the clients that ADSP creates in every realm, such as TMW's, are reserved: only a core registration covers them.
 * In the core realm, core admins register those platform apps.
 */
export function isRegistrableClient(
  { clientId, bearerOnly, protocol, standardFlowEnabled, implicitFlowEnabled, serviceAccountsEnabled }: RealmClient,
  { inCore }: { inCore: boolean },
): boolean {
  // The environment can override the IDs of the TMW and subscriber app clients, as dev does.
  const platformClients = [
    'api-app-client',
    'adsp-cli',
    ADSP_CLI_CI_CLIENT_ID,
    environment.TENANT_WEB_APP_CLIENT_ID,
    environment.SUBSCRIBER_APP_CLIENT_ID,
  ];
  return (
    !bearerOnly &&
    protocol === 'openid-connect' &&
    (standardFlowEnabled || implicitFlowEnabled) &&
    !serviceAccountsEnabled &&
    !KEYCLOAK_BUILT_IN_CLIENTS.includes(clientId) &&
    (inCore || (!clientId.startsWith(PLATFORM_CLIENT_PREFIX) && !platformClients.includes(clientId)))
  );
}
