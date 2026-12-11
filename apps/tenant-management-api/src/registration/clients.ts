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
 * An app is registrable only if its tokens can carry its own azp. A registration of a client that ADSP creates in
 * every realm, such as TMW's, would make the Proxy deny that client's own calls after enforcement starts.
 */
export function isRegistrableClient({ clientId, bearerOnly, protocol }: RealmClient): boolean {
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
    !KEYCLOAK_BUILT_IN_CLIENTS.includes(clientId) &&
    !clientId.startsWith(PLATFORM_CLIENT_PREFIX) &&
    !platformClients.includes(clientId)
  );
}
