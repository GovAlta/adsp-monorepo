import { adspId, ServiceDirectory } from '@abgov/adsp-service-sdk';
import axios from 'axios';

// One entry of GET /tenant/v2/memberships.
export interface Membership {
  id: string;
  name: string;
  realm: string;
  roles: string[];
}

export interface MembershipsClient {
  findMemberships(accessToken: string): Promise<Membership[]>;
}

interface MembershipsClientProps {
  directory: ServiceDirectory;
  // The gateway's client ID: memberships include the caller's effective roles of this client, and tenant service
  // skips its cache for callers signed in through it (TENANT_MEMBERSHIP_CACHE_SKIP_CLIENTS).
  clientId: string;
}

// Reads the signed-in user's tenant memberships with their own core realm token.
export function createMembershipsClient({ directory, clientId }: MembershipsClientProps): MembershipsClient {
  return {
    async findMemberships(accessToken) {
      const tenantServiceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:tenant-service:v2`);
      const { data } = await axios.get<{ results: Membership[] }>(
        `${tenantServiceUrl.href.replace(/\/$/, '')}/memberships`,
        { params: { client: clientId }, headers: { Authorization: `Bearer ${accessToken}` }, timeout: 10000 },
      );
      return data.results;
    },
  };
}
