import { adspId, AdspId, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { WorkspaceClientRegistrar } from './types';

interface WorkspaceClientRegistrarProps {
  // ID of the workspace's client in token handler's core configuration.
  clientId: string;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  // Creates a one-use initial access token in the realm, for registering a client there.
  createInitialAccessToken: (realm: string) => Promise<string>;
}

/**
 * Registers the workspace's token handler client in tenant realms through token handler, which keeps the client's
 * credentials. The service account needs token handler's token-handler-admin role in the core realm.
 */
export function createWorkspaceClientRegistrar({
  clientId,
  directory,
  tokenProvider,
  createInitialAccessToken,
}: WorkspaceClientRegistrarProps): WorkspaceClientRegistrar {
  async function getRegistrationsUrl(tenantId: AdspId): Promise<string> {
    const tokenHandlerUrl = await directory.getServiceUrl(adspId`urn:ads:platform:token-handler`);
    const url = new URL(
      `/token-handler/v1/multi-tenant/clients/${encodeURIComponent(clientId)}/registrations`,
      tokenHandlerUrl,
    );
    url.searchParams.set('tenantId', tenantId.toString());
    return url.href;
  }

  async function getHeaders() {
    return { headers: { Authorization: `Bearer ${await tokenProvider.getAccessToken()}` } };
  }

  return {
    async register({ id, realm }) {
      const registrationToken = await createInitialAccessToken(realm);
      await axios.post(await getRegistrationsUrl(id), { registrationToken }, await getHeaders());
    },
    async isRegistered({ id }) {
      const { data } = await axios.get<{ registered: boolean }>(await getRegistrationsUrl(id), await getHeaders());
      return data.registered;
    },
  };
}
