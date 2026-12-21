import { Tenant } from '../models';
import { ServiceClient } from '../types';

export interface RealmService {
  /**
   * Disables the realm and its IdP broker client in keycloak.
   * Throws when a step fails; the realm may already be disabled when the broker client update fails.
   * @param tenant
   */
  disableRealm(tenant: Tenant): Promise<void>;

  /**
   * Enables the realm and its IdP broker client in keycloak.
   * Throws when a step fails; the realm may already be enabled when the broker client update fails.
   * @param tenant
   */
  enableRealm(tenant: Tenant): Promise<void>;

  /**
   * Deletes the realm and its IdP broker client in keycloak.
   * Returns false instead of throwing when either could not be deleted.
   * @param tenant
   */
  deleteRealm(tenant: Tenant): Promise<boolean>;
  createRealm(serviceClients: ServiceClient[], { name, realm, adminEmail }: Omit<Tenant, 'id'>): Promise<void>;
  findUserId(realm: string, email: string): Promise<string>;
  findRealmRoles(realm: string): Promise<{ id?: string; name?: string }[]>;
  deleteUserIdp(userId: string, realm: string, idpName?: string): Promise<void>;
  checkUserDefaultIdpInCore(userId: string): Promise<boolean>;
}
