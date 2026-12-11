import { ADSP_CLI_CI_CLIENT_ID } from '../keycloak/configuration';
import type { RealmClient } from './keycloak';

const KEYCLOAK_BUILT_IN_CLIENTS = ['broker', 'realm-management', 'account'];
const PLATFORM_CLIENT_PREFIX = 'urn:ads:platform:';
const PLATFORM_CLIENTS = ['api-app-client', 'adsp-cli', ADSP_CLI_CI_CLIENT_ID];

/**
 * An app is registrable only if its tokens can carry its own azp. A registration of a client that ADSP creates in
 * every realm, such as TMW's, would make the Proxy deny that client's own calls after enforcement starts.
 */
export function isRegistrableClient({ clientId, bearerOnly }: RealmClient): boolean {
  return (
    !bearerOnly &&
    !KEYCLOAK_BUILT_IN_CLIENTS.includes(clientId) &&
    !clientId.startsWith(PLATFORM_CLIENT_PREFIX) &&
    !PLATFORM_CLIENTS.includes(clientId)
  );
}
