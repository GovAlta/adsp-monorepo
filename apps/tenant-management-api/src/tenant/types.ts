import { AdspId, ServiceRole } from '@abgov/adsp-service-sdk';
import { TenantStatus } from './models/types';

export const TENANT_NAME_IN_USE_MESSAGE =
  'This tenant name has already been used. Please enter a different tenant name.';

export interface ServiceClient {
  serviceId: AdspId;
  roles: ServiceRole[];
}

export interface TenantCriteria {
  idEquals?: string;
  nameEquals?: string;
  realmEquals?: string;
  adminEmailEquals?: string;
  activeOnly?: boolean;
  excludeArchived?: boolean;
  statusEquals?: TenantStatus;
  statusIn?: TenantStatus[];
  deletedBefore?: Date;
  createdBefore?: Date;
}

export interface Membership {
  // ID of the core user's linked account in the tenant's realm.
  userId: string;
  roles: string[];
}

export interface MembershipReader {
  // Keyed by realm, for the realms where the core user has a linked account. With a client ID, the roles also include
  // the account's effective roles of that client, such as those it gets through a composite role or a group.
  findMemberships(coreUserId: string, realms: string[], clientId?: string): Promise<Record<string, Membership>>;
}

export interface WorkspaceClientRegistrar {
  // Registers the workspace's token handler client in the tenant's realm.
  register(tenant: { id: AdspId; realm: string }): Promise<void>;
  isRegistered(tenant: { id: AdspId; realm: string }): Promise<boolean>;
}

export interface TenantMetricsProvisioner {
  // Sets up the tenant's team and folder in tenant Grafana, through the tenant metrics gateway.
  provision(tenant: { id: AdspId; name: string }): Promise<void>;
  // Opens the tenant's usage metrics in tenant Grafana.
  dashboardUrl(tenantId: AdspId): string;
}
