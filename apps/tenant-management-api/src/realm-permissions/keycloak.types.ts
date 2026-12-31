export interface KcRole {
  id: string;
  name: string;
  composite?: boolean;
  clientRole?: boolean;
  // Realm ID for a realm role, the client's internal ID for a client role.
  containerId?: string;
}

export interface KcClient {
  id: string;
  clientId: string;
  enabled?: boolean;
}

export interface KcUser {
  id: string;
  username: string;
  email?: string;
  enabled?: boolean;
  emailVerified?: boolean;
  // Internal ID of the client, set on a service account user.
  serviceAccountClientId?: string;
}

export interface KcGroup {
  id: string;
  name: string;
  path: string;
}

/** Read-only view of one realm, signed in with only that realm's scope. */
export interface RealmReader {
  getDefaultRole(): Promise<{ id: string; name: string }>;
  listClients(): Promise<KcClient[]>;
  listRealmRoles(): Promise<KcRole[]>;
  listClientRoles(clientUuid: string): Promise<KcRole[]>;
  getComposites(roleId: string): Promise<KcRole[]>;
  listRealmRoleUsers(roleName: string): Promise<KcUser[]>;
  listRealmRoleGroups(roleName: string): Promise<KcGroup[]>;
  listClientRoleUsers(clientUuid: string, roleName: string): Promise<KcUser[]>;
  listClientRoleGroups(clientUuid: string, roleName: string): Promise<KcGroup[]>;
  listSubGroups(groupId: string): Promise<KcGroup[]>;
  listGroupMembers(groupId: string): Promise<KcUser[]>;
}

export type CreateRealmReader = (realm: string) => Promise<RealmReader>;
