import { logger } from '../logger';
import { adspGet } from './client';
import { serviceUrl } from './directory';

export interface Membership {
  id: string;
  name: string;
  realm: string;
  roles: string[];
}

export async function getMemberships(accessToken?: string): Promise<Membership[] | null> {
  if (!accessToken) {
    return null;
  }
  try {
    const { results } = await adspGet<{ results: Membership[] }>(
      `${serviceUrl('tenant-service:v2')}/memberships`,
      accessToken,
    );
    return results;
  } catch (err) {
    logger.warn(`Tenant memberships unavailable: ${(err as Error).message}`);
    return null;
  }
}
