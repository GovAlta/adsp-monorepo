import { InvalidOperationError } from '@core-services/core-common';
import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import type ClientRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientRepresentation';
import type IdentityProviderRepresentation from '@keycloak/keycloak-admin-client/lib/defs/identityProviderRepresentation';
import type RealmRepresentation from '@keycloak/keycloak-admin-client/lib/defs/realmRepresentation';
import type RoleRepresentation from '@keycloak/keycloak-admin-client/lib/defs/roleRepresentation';
import axios from 'axios';
import * as util from 'util';
import { v4 as uuidv4 } from 'uuid';
import { Logger } from 'winston';
import { RealmService, ServiceClient, Tenant, TenantServiceRoles } from '../tenant';
import {
  ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME,
  ADSP_CLI_CI_CLIENT_ID,
  ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS,
  ADSP_CLI_CLIENT_SCOPE_MAPPINGS,
  ADSP_MCP_CLIENT_ID,
  KC_ADMIN_API_CLIENT_SCOPE_NAME,
  createAdspCliAdminClientScopeConfig,
  createAdspCliCiClientConfig,
  createAdspCliPublicClientConfig,
  createAdspMcpPublicClientConfig,
  createFormAppClientConfigs,
  createApiAppPublicClientConfig,
  createPlatformServiceConfig,
  createSubscriberAppPublicClientConfig,
  createWebappClientConfig,
  createRealmScopeConfig,
  createRealmSecurityConfig,
  MASTER_REALM,
  MEMBERSHIP_READER_REALM_ROLES,
  REALM_PERMISSIONS_MONITOR_REALM_ROLES,
  WORKSPACE_REGISTRAR_REALM_ROLES,
  ROTATION_NOTICE_JOB_REALM_ROLES,
  TENANT_METRICS_GATEWAY_SERVICE_CLIENT,
} from './configuration';
import { IdentityProviderResponse } from './type';
import { ScopeDefinition, ScopedClientFactory, ScopeManager } from './realm-scope';

const LOG_CONTEXT = { context: 'RealmService' };
export const DEFAULT_IDP_NAME = 'goa-ad';
// Predefined scope in tenant-realm-admin-scopes.ts with every role of the tenant realm.
const REALM_SCOPE = 'realm-{realm}-all';

// Services whose client and roles every new realm gets, even though the service doesn't register them.
const BUILT_IN_SERVICE_CLIENTS: ServiceClient[] = [TENANT_METRICS_GATEWAY_SERVICE_CLIENT];

// A registered service with the same ID replaces its built-in entry, so the realm doesn't get the client twice.
function withBuiltInServiceClients(registeredClients: ServiceClient[]): ServiceClient[] {
  const registeredIds = new Set(registeredClients.map(({ serviceId }) => serviceId.toString()));
  return [
    ...registeredClients,
    ...BUILT_IN_SERVICE_CLIENTS.filter(({ serviceId }) => !registeredIds.has(serviceId.toString())),
  ];
}

// Keycloak admin client errors carry the response body, which usually says why a call failed.
function describeError(err: { message?: string; responseData?: unknown }): string {
  return `${err?.message}${err?.responseData ? ` — KC: ${JSON.stringify(err.responseData)}` : ''}`;
}

// A master realm service account that gets a `<scopePrefix><realm>` scope for each new realm.
interface RealmScopeClient {
  clientId: string;
  scopePrefix: string;
  createAdminClient?: () => Promise<KeycloakAdminClient>;
}

// Per-realm scopes of the tenant realm admin; with them, realm operations use a token for that realm only.
export interface TenantAdminScope {
  clients: ScopedClientFactory;
  scopes: ScopeManager;
  definitionsFor: (scopeNames: string[], realm: string) => ScopeDefinition[];
  allDefinitionsFor: (realm: string) => ScopeDefinition[];
}

export class KeycloakRealmServiceImpl implements RealmService {
  constructor(
    private logger: Logger,
    private keycloakRootUrl: string,
    private managementRealm: string,
    private createAdminClient: () => Promise<KeycloakAdminClient>,
    // The notice job's service account in master. Scopes are created with their own small admin client, because the
    // tenant realm admin has no rights on master clients. Without both, no notice scope is created for new realms.
    private noticeJob?: RealmScopeClient,
    // The membership reader's service account in master; its scopes are created the same way as the notice job's.
    private membershipReader?: RealmScopeClient,
    // The service account that creates initial access tokens for registering the workspace client; scopes as above.
    private workspaceRegistrar?: RealmScopeClient,
    private tenantAdminScope?: TenantAdminScope,
    // The realm permissions monitor's service account in master; its scopes are created the same way as above.
    private realmPermissionsMonitor?: RealmScopeClient,
  ) {}

  // The management realm is covered by the tenant realm admin's default scope.
  private async realmAdminClient(realm: string, ...scopeNames: string[]): Promise<KeycloakAdminClient> {
    if (!this.tenantAdminScope || realm === this.managementRealm) {
      return this.createAdminClient();
    }
    return this.tenantAdminScope.clients.withScopes(...this.tenantAdminScope.definitionsFor(scopeNames, realm));
  }

  private async removeTenantAdminScopes(realm: string): Promise<void> {
    if (!this.tenantAdminScope) {
      return;
    }
    try {
      await this.tenantAdminScope.scopes.remove(...this.tenantAdminScope.allDefinitionsFor(realm));
    } catch (err) {
      this.logger.warn(`Failed to delete the scopes of realm '${realm}': ${err}`, LOG_CONTEXT);
    }
  }

  private brokerClientName(realm: string): string {
    return `broker-${realm}`;
  }

  // Realm operations take many Keycloak calls; the log names the one that failed, then the error is passed on as is.
  private async runStep<T>(operation: string, realm: string, step: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      this.logger.error(
        `Failed to ${operation} realm '${realm}' at step '${step}': ${describeError(err)}`,
        LOG_CONTEXT,
      );
      throw err;
    }
  }

  private async createTenantAdminComposite(
    client: KeycloakAdminClient,
    registeredClients: ServiceClient[],
    realm: string,
    tenantAdminRole: RoleRepresentation,
  ) {
    this.logger.debug(`Creating tenant admin aggregate role for realm '${realm}'...`, LOG_CONTEXT);

    // Unfortunately the keycloak client isn't very friendly around creating composite roles.
    // Find all the client roles that should be included as part of tenant admin.
    const tenantAdminRoles: RoleRepresentation[] = [];
    for (let i = 0; i < registeredClients.length; i++) {
      const registeredClient = registeredClients[i];
      const adminRoles = registeredClient.roles.filter((r) => r.inTenantAdmin);
      for (let j = 0; j < adminRoles.length; j++) {
        const serviceClient = (
          await client.clients.find({
            realm,
            clientId: registeredClient.serviceId.toString(),
          })
        )[0];
        this.logger.debug(`Found ${registeredClient.serviceId} service client : ${serviceClient?.id}`, LOG_CONTEXT);

        const adminRole = adminRoles[j];

        const serviceClientRole = await client.clients.findRole({
          realm,
          id: serviceClient.id,
          roleName: adminRole.role,
        });
        this.logger.debug(
          `Found ${registeredClient.serviceId} service client role ${adminRole?.role}: ${serviceClientRole.id}`,
          LOG_CONTEXT,
        );
        tenantAdminRoles.push(serviceClientRole);
      }
    }

    await client.roles.createComposite({ realm, roleId: tenantAdminRole.id }, tenantAdminRoles);
    this.logger.info(`Created tenant admin composite role for realm '${realm}.`, LOG_CONTEXT);
  }

  private async createAdminUser(
    client: KeycloakAdminClient,
    realm: string,
    email: string,
    tenantServiceClientId: string,
    tenantAdminRole: RoleRepresentation,
  ) {
    this.logger.info(`Creating admin user for realm '${realm}'...`, LOG_CONTEXT);
    const username = email;
    const adminUser = {
      id: uuidv4(),
      email: email,
      username: username,
      realm: realm,
      enabled: true,
    };
    const user = await client.users.create(adminUser);
    this.logger.debug(`Created realm admin user with ID: ${user.id}`, LOG_CONTEXT);

    // Add realm admin roles
    const realmManagementClient = (
      await client.clients.find({
        clientId: 'realm-management',
        realm: realm,
      })
    )[0];

    const roles = await client.clients.listRoles({
      id: realmManagementClient.id,
      realm: realm,
    });
    this.logger.debug('Retrieved realm-management roles.', LOG_CONTEXT);

    const roleMapping = {
      realm: realm,
      id: user.id,
      clientUniqueId: realmManagementClient.id,
      roles: [],
    };

    for (const role of roles) {
      // Note: there appears to be some issue with accessing the composite realm-admin role from master realm client context.
      // Add all the roles except for roles that are not default granted to the master realm service account with create-realm role.
      if (role.name === 'realm-admin' || role.name === 'impersonation') {
        continue;
      }

      roleMapping.roles.push({
        id: role.id,
        name: role.name,
      });
    }

    this.logger.debug(`Adding realm management roles to user: ${util.inspect(roleMapping)}`, LOG_CONTEXT);
    await client.users.addClientRoleMappings(roleMapping);

    this.logger.debug(`Adding tenant admin role to user.`, LOG_CONTEXT);
    await client.users.addClientRoleMappings({
      id: user.id,
      realm: realm,
      clientUniqueId: tenantServiceClientId,
      roles: [
        {
          id: tenantAdminRole.id,
          name: tenantAdminRole.name,
        },
      ],
    });

    this.logger.info(`Created admin user (ID: ${user.id}) for realm '${realm}'.`, LOG_CONTEXT);
  }

  /**
   * Grants the optional adsp-cli-admin client scope (see createAdspCliAdminClientScopeConfig) visibility into
   * realm-management's manage-clients/manage-users roles. This doesn't grant those roles to anyone — it only
   * lets a login that explicitly requests the scope surface them for a user who already has them, so nx-adsp's
   * Keycloak-admin provisioning generators can work through the shared adsp-cli client without adsp-cli itself
   * ever requesting (or being granted) that scope.
   */
  private async grantAdspCliAdminScopeMapping(client: KeycloakAdminClient, realm: string): Promise<void> {
    const realmManagementClient = (
      await client.clients.find({
        clientId: 'realm-management',
        realm,
      })
    )[0];

    const manageClientsRole = await client.clients.findRole({
      realm,
      id: realmManagementClient.id,
      roleName: 'manage-clients',
    });
    const manageUsersRole = await client.clients.findRole({
      realm,
      id: realmManagementClient.id,
      roleName: 'manage-users',
    });

    const adminScope = await client.clientScopes.findOneByName({ realm, name: ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME });

    await client.clientScopes.addClientScopeMappings({ id: adminScope.id, client: realmManagementClient.id, realm }, [
      { id: manageClientsRole.id, name: manageClientsRole.name },
      { id: manageUsersRole.id, name: manageUsersRole.name },
    ]);

    this.logger.debug(
      `Granted manage-clients/manage-users scope mapping to '${ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME}' client scope.`,
      LOG_CONTEXT,
    );
  }

  /**
   * Adds the kc-admin-api client scope to the tenant webapp client as a default scope, so the user's token passes the
   * audience check of Keycloak 26.8.2 and later on Admin REST API calls.
   *
   * The assignment is imperative, because declaring defaultClientScopes on the client representation suppresses the
   * realm's default scope assignment (see createAdspCliAdminScope). Older Keycloak versions have no such scope, and
   * need nothing.
   */
  private async grantKcAdminApiScope(client: KeycloakAdminClient, realm: string, webappClientId: string) {
    const scope = await client.clientScopes.findOneByName({ realm, name: KC_ADMIN_API_CLIENT_SCOPE_NAME });
    if (!scope) {
      this.logger.info(
        `Realm '${realm}' has no '${KC_ADMIN_API_CLIENT_SCOPE_NAME}' client scope; skipping its assignment.`,
        LOG_CONTEXT,
      );
      return;
    }

    await client.clients.addDefaultClientScope({ realm, id: webappClientId, clientScopeId: scope.id });
    this.logger.debug(
      `Assigned '${KC_ADMIN_API_CLIENT_SCOPE_NAME}' client scope to the tenant webapp client of realm '${realm}'.`,
      LOG_CONTEXT,
    );
  }

  private async addServiceClientRolesToUser(
    client: KeycloakAdminClient,
    realm: string,
    userId: string,
    mapping: { client: string; roles: string[] },
  ): Promise<void> {
    const serviceClient = (await client.clients.find({ realm, clientId: mapping.client }))[0];
    const roles = await Promise.all(
      mapping.roles.map((roleName) => client.clients.findRole({ realm, id: serviceClient.id, roleName })),
    );
    await client.users.addClientRoleMappings({
      realm,
      id: userId,
      clientUniqueId: serviceClient.id,
      roles: roles.map((r) => ({ id: r.id, name: r.name })),
    });
  }

  /**
   * Explicitly adds a client's role restrictions via the scope-mappings API. The clientScopeMappings key in the
   * realm creation JSON sets the same restriction declaratively but KC 24 does not apply it. Source clients absent
   * from the realm are skipped so a not-yet-registered optional service does not break realm creation.
   */
  private async grantClientScopeMappings(
    client: KeycloakAdminClient,
    realm: string,
    clientId: string,
    mappings: { client: string; roles: string[] }[],
  ): Promise<void> {
    this.logger.debug(`Granting client scope mappings to '${clientId}' in realm '${realm}'...`, LOG_CONTEXT);

    const targetClient = (await client.clients.find({ realm, clientId }))[0];

    for (const mapping of mappings) {
      const sourceClient = (await client.clients.find({ realm, clientId: mapping.client }))[0];
      if (!sourceClient) {
        this.logger.debug(
          `Client '${mapping.client}' not found in realm '${realm}' — skipping scope mapping.`,
          LOG_CONTEXT,
        );
        continue;
      }

      const roles = await Promise.all(
        mapping.roles.map((roleName) => client.clients.findRole({ realm, id: sourceClient.id, roleName })),
      );

      await client.clients.addClientScopeMappings(
        { realm, id: targetClient.id, client: sourceClient.id },
        roles.map((r) => ({ id: r.id, name: r.name })),
      );
    }

    this.logger.info(`Granted client scope mappings to '${clientId}' in realm '${realm}'.`, LOG_CONTEXT);
  }

  /**
   * Grants the CI client's service account (created automatically by Keycloak when
   * serviceAccountsEnabled: true) the roles in ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS. Combined with
   * fullScopeAllowed: false, its tokens will carry exactly those roles and nothing else.
   */
  private async grantCiClientServiceAccountRoles(client: KeycloakAdminClient, realm: string): Promise<void> {
    this.logger.debug(
      `Granting service account roles to '${ADSP_CLI_CI_CLIENT_ID}' in realm '${realm}'...`,
      LOG_CONTEXT,
    );

    const ciClient = (await client.clients.find({ realm, clientId: ADSP_CLI_CI_CLIENT_ID }))[0];
    const { id: userId } = await client.clients.getServiceAccountUser({ realm, id: ciClient.id });

    for (const mapping of ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS) {
      await this.addServiceClientRolesToUser(client, realm, userId, mapping);
    }

    this.logger.info(`Granted service account roles to '${ADSP_CLI_CI_CLIENT_ID}' in realm '${realm}'.`, LOG_CONTEXT);
  }

  /**
   * Creates the optional client scope `<prefix><realm>` in master, holding the rotation notice roles of the new
   * realm's `<realm>-realm` client, and attaches it to the notice job's client. The job asks for one realm's scope per
   * token, so its tokens stay small however many realms exist. Best effort: the notices are not worth failing a realm
   * creation, and tools/keycloak/setup-rotation-notice-scopes.mjs repairs a missed scope.
   */
  private async createRotationNoticeScope(realm: string): Promise<void> {
    await this.createRealmScope(realm, 'rotation notice', ROTATION_NOTICE_JOB_REALM_ROLES, this.noticeJob);
  }

  /**
   * Creates the `<prefix><realm>` scope of the membership reader, holding only MEMBERSHIP_READER_REALM_ROLES of the new
   * realm, the same way as the rotation notice scope. tools/keycloak/setup-realm-scopes.mjs repairs a missed one.
   */
  private async createMembershipScope(realm: string): Promise<void> {
    await this.createRealmScope(realm, 'membership', MEMBERSHIP_READER_REALM_ROLES, this.membershipReader);
  }

  /**
   * Creates the `<prefix><realm>` scope of the unified workspace registrar, holding only manage-clients of the new
   * realm, the same way as the membership scope. tools/keycloak/setup-realm-scopes.mjs repairs a missed one.
   */
  private async createWorkspaceRegistrarScope(realm: string): Promise<void> {
    await this.createRealmScope(
      realm,
      'unified workspace registrar',
      WORKSPACE_REGISTRAR_REALM_ROLES,
      this.workspaceRegistrar,
    );
  }

  /**
   * Creates the `<prefix><realm>` scope of the realm permissions monitor, holding only
   * REALM_PERMISSIONS_MONITOR_REALM_ROLES of the new realm, the same way as the membership scope.
   * tools/keycloak/setup-realm-scopes.mjs repairs a missed one.
   */
  private async createRealmPermissionsMonitorScope(realm: string): Promise<void> {
    await this.createRealmScope(
      realm,
      'realm permissions monitor',
      REALM_PERMISSIONS_MONITOR_REALM_ROLES,
      this.realmPermissionsMonitor,
    );
  }

  private async createRealmScope(
    realm: string,
    label: string,
    roleNames: string[],
    reader?: RealmScopeClient,
  ): Promise<void> {
    if (!reader?.createAdminClient) {
      return;
    }

    const { clientId, scopePrefix, createAdminClient } = reader;
    try {
      const client = await createAdminClient();
      const [readerClient] = await client.clients.find({ realm: MASTER_REALM, clientId });
      if (!readerClient) {
        this.logger.debug(`${label} client '${clientId}' not found; skipping.`, LOG_CONTEXT);
        return;
      }

      const [realmClient] = await client.clients.find({ realm: MASTER_REALM, clientId: `${realm}-realm` });
      const roles = (
        await Promise.all(
          roleNames.map((roleName) => client.clients.findRole({ realm: MASTER_REALM, id: realmClient.id, roleName })),
        )
      ).filter((role) => !!role);

      const name = `${scopePrefix}${realm}`;
      await client.clientScopes.create({ realm: MASTER_REALM, ...createRealmScopeConfig(name) });
      const scope = await client.clientScopes.findOneByName({ realm: MASTER_REALM, name });
      await client.clientScopes.addClientScopeMappings(
        { realm: MASTER_REALM, id: scope.id, client: realmClient.id },
        roles.map(({ id, name }) => ({ id, name })),
      );
      await client.clients.addOptionalClientScope({
        realm: MASTER_REALM,
        id: readerClient.id,
        clientScopeId: scope.id,
      });
      this.logger.info(`Created ${label} scope '${name}'.`, LOG_CONTEXT);
    } catch (err) {
      this.logger.warn(`Failed to create ${label} scope for realm '${realm}': ${err}`, LOG_CONTEXT);
    }
  }

  /**
   * Creates the adsp-cli-admin client scope and assigns it to the adsp-cli client as an optional scope.
   *
   * The assignment must be per-client. The realm-level alternative (clientScopes.addDefaultOptionalClientScope)
   * only seeds the optional scopes of clients created AFTER it runs — verified against KC 24.0.5 — and adsp-cli
   * is created earlier, inside the realm creation payload, so it would never pick the scope up. Declaring
   * optionalClientScopes on the client representation instead is also wrong: supplying either scope list
   * suppresses KC's realm-default scope assignment entirely, stripping email/profile/roles from the client
   * (that is the bug PR #5646 fixed by moving to this imperative call in the first place).
   */
  private async createAdspCliAdminScope(client: KeycloakAdminClient, realm: string): Promise<void> {
    await client.clientScopes.create({ realm, ...createAdspCliAdminClientScopeConfig() });

    const adminScope = await client.clientScopes.findOneByName({ realm, name: ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME });
    const adspCliClient = (await client.clients.find({ realm, clientId: 'adsp-cli' }))[0];

    await client.clients.addOptionalClientScope({
      realm,
      id: adspCliClient.id,
      clientScopeId: adminScope.id,
    });

    this.logger.debug(
      `Created '${ADSP_CLI_ADMIN_CLIENT_SCOPE_NAME}' client scope and assigned to adsp-cli as optional.`,
      LOG_CONTEXT,
    );
  }

  private async createCoreIdentityProvider(
    client: KeycloakAdminClient,
    clientSecret: string,
    clientId: string,
    flowAlias: string,
    realm: string,
  ): Promise<{ id: string }> {
    this.logger.debug(`Creating core identity provider for realm '${realm}...`, LOG_CONTEXT);

    const issuer = `${this.keycloakRootUrl}/auth/realms/core`;
    const authorizationUrl = `${this.keycloakRootUrl}/auth/realms/core/protocol/openid-connect/auth`;
    const tokenUrl = `${this.keycloakRootUrl}/auth/realms/core/protocol/openid-connect/token`;
    const logoutUrl = `${this.keycloakRootUrl}/auth/realms/core/protocol/openid-connect/logout`;
    const userInfoUrl = `${this.keycloakRootUrl}/auth/realms/core/protocol/openid-connect/userinfo`;
    const jwksUrl = `${this.keycloakRootUrl}/auth/realms/core/protocol/openid-connect/certs`;

    const config: IdentityProviderRepresentation & { realm: string } = {
      alias: 'core',
      providerId: 'keycloak-oidc',
      enabled: true,
      trustEmail: true,
      firstBrokerLoginFlowAlias: flowAlias,
      displayName: 'GoA Single Sign-On',
      storeToken: false,
      linkOnly: false,
      addReadTokenRoleOnCreate: false,
      realm,
      config: {
        loginHint: 'true',
        clientId,
        clientSecret,
        issuer,
        tokenUrl,
        userInfoUrl,
        authorizationUrl,
        logoutUrl,
        clientAuthMethod: 'client_secret_basic',
        syncMode: 'IMPORT',
        validateSignature: 'true',
        useJwksUrl: 'true',
        jwksUrl,
        pkceEnabled: 'true',
        pkceMethod: 'S256',
      },
    };

    const result = await client.identityProviders.create(config);
    this.logger.info(`Created core identity provider with client '${clientId}' for realm '${realm}.`, LOG_CONTEXT);

    return result;
  }

  private async createBrokerClient(
    client: KeycloakAdminClient,
    realm: string,
    secret: string,
    clientId: string,
  ): Promise<{ id: string }> {
    this.logger.debug(`Creating IdP broker client in core realm for ${realm} realm...`, LOG_CONTEXT);

    const redirectUrl = `${this.keycloakRootUrl}/auth/realms/${realm}/broker/core/endpoint/*`;

    const config: ClientRepresentation & { realm: string } = {
      id: uuidv4(),
      clientId,
      description: `Client used to support the IdP of realm ${realm}`,
      secret,
      redirectUris: [redirectUrl],
      realm: this.managementRealm,
      publicClient: false,
      authorizationServicesEnabled: false,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      standardFlowEnabled: true,
      serviceAccountsEnabled: true,
    };
    const result = await client.clients.create(config);

    this.logger.info(`Created IdP broker client in core realm for ${realm} realm.`, LOG_CONTEXT);
    return result;
  }

  private async createAuthenticationFlow(client: KeycloakAdminClient, realm: string): Promise<string> {
    this.logger.debug(`Creating authentication flow to tenant public client for realm ${realm}...`, LOG_CONTEXT);

    const flowAlias = 'GOA SSO Login Flow';
    const authFlow = {
      id: uuidv4(),
      alias: flowAlias,
      realm,
      description:
        'An authentication flow that allows GOA SSO as new keycloak account or link to existing (usually Admin) account.',
      providerId: 'basic-flow',
      topLevel: true,
      builtIn: false,
    };

    await client.authenticationManagement.createFlow(authFlow);

    // Have issue of creating executions with the authentication flow. Add executions separately...
    const executionUrl = `${this.keycloakRootUrl}/auth/admin/realms/${realm}/authentication/flows/${flowAlias}/executions/execution`;
    const executionsUrl = `${this.keycloakRootUrl}/auth/admin/realms/${realm}/authentication/flows/${flowAlias}/executions`;

    // Can we preset the id here?
    const userExecution = {
      provider: 'idp-create-user-if-unique',
    };

    const idpLinkExecution = {
      provider: 'idp-auto-link',
    };

    const headers = {
      Authorization: `Bearer ${client.accessToken}`,
      'Content-Type': 'application/json',
    };

    await axios.post(executionUrl, userExecution, { headers });
    await axios.post(executionUrl, idpLinkExecution, { headers });

    // Note: tried to add requirement: 'ALTERNATIVE' in creation, but it does not work.
    const { data: executions } = await axios.get(executionsUrl, { headers });

    for (const execution of executions) {
      const updatePayload = {
        id: execution.id,
        requirement: 'ALTERNATIVE',
      };
      await axios.put(executionsUrl, updatePayload, { headers });
    }

    this.logger.info(`Created authentication flow to tenant public client for realm ${realm}...`, LOG_CONTEXT);

    return authFlow.alias;
  }

  private async validateRealmCreation(client: KeycloakAdminClient, realm: string): Promise<void> {
    this.logger.debug(`Validating new tenant realm '${realm}'...`, LOG_CONTEXT);
    const clientName = this.brokerClientName(realm);
    const brokerClient = await client.clients.find({
      clientId: clientName,
      realm: this.managementRealm,
    });

    if (brokerClient.length === 0) {
      throw new InvalidOperationError(`Cannot find broker client: ${clientName}`);
    }

    const newRealm = await client.realms.findOne({
      realm: realm,
    });

    if (!newRealm) {
      throw new InvalidOperationError(`Cannot find the tenant realm: ${realm}`);
    }
    this.logger.info(
      `Validated new tenant realm '${realm}' and associated broker client '${clientName}'.`,
      LOG_CONTEXT,
    );
  }

  async createRealm(
    registeredClients: ServiceClient[],
    { name, realm, adminEmail }: Omit<Tenant, 'id'>,
  ): Promise<void> {
    this.logger.info(`Creating realm '${realm}' for tenant '${name}'...`, LOG_CONTEXT);
    const step = <T>(description: string, action: () => Promise<T>) =>
      this.runStep('create', realm, description, action);
    const serviceClients = withBuiltInServiceClients(registeredClients);
    const brokerClientSecret = uuidv4();
    const tenantPublicClientId = uuidv4();
    const subscriberAppPublicClientId = uuidv4();
    const apiAppPublicClientId = uuidv4();
    const adspCliPublicClientId = uuidv4();
    const adspCliCiClientId = uuidv4();
    const adspMcpPublicClientId = uuidv4();
    const brokerClient = this.brokerClientName(realm);

    let client = await step('get admin client', () => this.createAdminClient());
    await step('create IdP broker client', () =>
      this.createBrokerClient(client, realm, brokerClientSecret, brokerClient),
    );

    this.logger.debug(`Creating realm '${realm}' with base configuration...`, LOG_CONTEXT);
    const publicClientConfig = createWebappClientConfig(tenantPublicClientId);
    const subscriberAppPublicClientConfig = createSubscriberAppPublicClientConfig(subscriberAppPublicClientId);
    const apiAppPublicClientConfig = createApiAppPublicClientConfig(apiAppPublicClientId);
    const adspCliPublicClientConfig = createAdspCliPublicClientConfig(adspCliPublicClientId);
    const adspCliCiClientConfig = createAdspCliCiClientConfig(adspCliCiClientId);
    const adspMcpPublicClientConfig = createAdspMcpPublicClientConfig(adspMcpPublicClientId);
    const formAppClients = createFormAppClientConfigs();
    if (formAppClients.missingHosts.length) {
      this.logger.warn(
        `Realm '${realm}' gets no client for ${formAppClients.missingHosts.join(', ')}, because the setting is empty. ` +
          'Set it, then run tools/keycloak/backfill-form-app-clients.mjs.',
        LOG_CONTEXT,
      );
    }

    const clients = serviceClients.map((registeredClient) =>
      createPlatformServiceConfig(registeredClient.serviceId, ...registeredClient.roles),
    );

    const realmConfig: RealmRepresentation = {
      id: realm,
      realm: realm,
      displayName: name,
      displayNameHtml: name,
      loginTheme: 'ads-theme',
      accountTheme: 'ads-theme',
      ...createRealmSecurityConfig(),
      clients: [
        subscriberAppPublicClientConfig,
        publicClientConfig,
        apiAppPublicClientConfig,
        adspCliPublicClientConfig,
        adspCliCiClientConfig,
        adspMcpPublicClientConfig,
        ...formAppClients.clients,
        ...clients.map((c) => c.client),
      ],
      roles: {
        client: clients.reduce((cs, c) => ({ ...cs, [c.client.clientId]: c.clientRoles }), {}),
      },
      clientScopeMappings: {
        'adsp-cli': ADSP_CLI_CLIENT_SCOPE_MAPPINGS,
        [ADSP_CLI_CI_CLIENT_ID]: ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS,
      },
      enabled: true,
    };

    this.logger.debug(`New realm configuration: ${util.inspect(realmConfig)}`, LOG_CONTEXT);

    await step('create realm with base configuration', () => client.realms.create(realmConfig));
    this.logger.info(`Created realm '${realm}' with base configuration.`, LOG_CONTEXT);

    // Re-authenticate the admin client. This is necessary because the original access token does not include access
    // to the new realm that was just created.
    if (this.tenantAdminScope) {
      await step('create realm admin scope', async () => {
        for (const definition of this.tenantAdminScope.definitionsFor([REALM_SCOPE], realm)) {
          await this.tenantAdminScope.scopes.ensure(definition);
        }
      });
    }
    client = await step('get realm admin client', () => this.realmAdminClient(realm, REALM_SCOPE));

    // Find the tenant admin role
    const tenantServiceClient = await step('find tenant service client', async () => {
      const [found] = await client.clients.find({ realm, clientId: 'urn:ads:platform:tenant-service' });
      return found;
    });
    this.logger.debug(`Found tenant service client: ${tenantServiceClient?.id}`, LOG_CONTEXT);

    const tenantAdminRole = await step('find tenant admin role', () =>
      client.clients.findRole({
        realm,
        id: tenantServiceClient.id,
        roleName: TenantServiceRoles.TenantAdmin,
      }),
    );
    this.logger.debug(`Found tenant service client admin role: ${tenantAdminRole?.id}`, LOG_CONTEXT);

    await step('create adsp-cli admin scope', () => this.createAdspCliAdminScope(client, realm));
    await step('create tenant admin composite role', () =>
      this.createTenantAdminComposite(client, serviceClients, realm, tenantAdminRole),
    );
    await step('grant adsp-cli admin scope mapping', () => this.grantAdspCliAdminScopeMapping(client, realm));
    await step('grant adsp-cli client scope mappings', () =>
      this.grantClientScopeMappings(client, realm, 'adsp-cli', ADSP_CLI_CLIENT_SCOPE_MAPPINGS),
    );
    await step(`grant ${ADSP_MCP_CLIENT_ID} client scope mappings`, () =>
      this.grantClientScopeMappings(client, realm, ADSP_MCP_CLIENT_ID, []),
    );

    const flowAlias = await step('create authentication flow', () => this.createAuthenticationFlow(client, realm));
    await step('create core identity provider', () =>
      this.createCoreIdentityProvider(client, brokerClientSecret, brokerClient, flowAlias, realm),
    );
    await step('create admin user', () =>
      this.createAdminUser(client, realm, adminEmail, tenantServiceClient.id, tenantAdminRole),
    );
    await step('grant CI client service account roles', () => this.grantCiClientServiceAccountRoles(client, realm));
    await step('create rotation notice scope', () => this.createRotationNoticeScope(realm));
    await step('create membership scope', () => this.createMembershipScope(realm));
    await step('create workspace registrar scope', () => this.createWorkspaceRegistrarScope(realm));
    await step('create realm permissions monitor scope', () => this.createRealmPermissionsMonitorScope(realm));

    await step(`grant ${KC_ADMIN_API_CLIENT_SCOPE_NAME} scope to the tenant webapp client`, () =>
      this.grantKcAdminApiScope(client, realm, publicClientConfig.id),
    );

    await step('validate realm', () => this.validateRealmCreation(client, realm));
  }

  private async deleteKeycloakRealm(kcClient: KeycloakAdminClient, realm: string): Promise<boolean> {
    try {
      this.logger.info(`Deleting realm '${realm}'...`, LOG_CONTEXT);

      await kcClient.realms.del({
        realm: realm,
      });

      this.logger.info(`Deleted realm '${realm}'.`, LOG_CONTEXT);
      return true;
    } catch (err) {
      // A tenant whose provisioning stopped before the realm was created has no realm to delete.
      if (err?.response?.status === 404) {
        this.logger.info(`Realm '${realm}' doesn't exist; nothing to delete.`, LOG_CONTEXT);
        return true;
      }
      this.logger.error(`Failed to delete realm '${realm}': ${describeError(err)}`, LOG_CONTEXT);
      return false;
    }
  }

  private async deleteKeycloakBrokerClient(kcClient: KeycloakAdminClient, realm: string): Promise<boolean> {
    try {
      this.logger.info(`Deleting IdP broker client of realm '${realm}' in core realm...`, LOG_CONTEXT);

      const clientsOnCore = await kcClient.clients.find({
        realm: 'core',
      });
      const brokerClient = clientsOnCore.find((client) => {
        return client.clientId === this.brokerClientName(realm);
      });

      // If broker client isn't found, that's ok... since end result is the same.
      if (brokerClient) {
        await kcClient.clients.del({
          id: brokerClient.id,
          realm: 'core',
        });
        this.logger.info(`Deleted IdP broker client (ID: ${brokerClient.id}) of realm '${realm}'.`, LOG_CONTEXT);
      } else {
        this.logger.info(`IdP broker client of realm '${realm}' doesn't exist; nothing to delete.`, LOG_CONTEXT);
      }

      return true;
    } catch (err) {
      this.logger.error(`Failed to delete IdP broker client of realm '${realm}': ${describeError(err)}`, LOG_CONTEXT);

      return false;
    }
  }

  async disableRealm(tenant: Tenant): Promise<void> {
    await this.setRealmEnabled(tenant, false);
  }

  async enableRealm(tenant: Tenant): Promise<void> {
    await this.setRealmEnabled(tenant, true);
  }

  private async setRealmEnabled({ realm }: Tenant, enabled: boolean): Promise<void> {
    if (!realm) {
      return;
    }

    const step = <T>(description: string, action: () => Promise<T>) =>
      this.runStep(enabled ? 'enable' : 'disable', realm, description, action);

    this.logger.info(`${enabled ? 'Enabling' : 'Disabling'} realm '${realm}'...`, LOG_CONTEXT);
    const client = await step('get realm admin client', () => this.realmAdminClient(realm, REALM_SCOPE));
    await step('update realm', () => client.realms.update({ realm }, { enabled }));

    // The broker client in the management realm is what allows sign in to the tenant realm through core.
    await step('update IdP broker client', async () => {
      const brokerClientId = this.brokerClientName(realm);
      const clientsOnCore = await client.clients.find({ realm: this.managementRealm, clientId: brokerClientId });
      const brokerClient = clientsOnCore.find((c) => c.clientId === brokerClientId);
      if (brokerClient) {
        await client.clients.update({ realm: this.managementRealm, id: brokerClient.id }, { enabled });
      }
    });
    this.logger.info(`${enabled ? 'Enabled' : 'Disabled'} realm '${realm}'.`, LOG_CONTEXT);
  }

  async deleteRealm({ realm }: Tenant): Promise<boolean> {
    if (!realm) {
      return true;
    }

    let client: KeycloakAdminClient;
    try {
      client = await this.createAdminClient();
    } catch (err) {
      this.logger.error(`Failed to get an admin client to delete realm '${realm}': ${describeError(err)}`, LOG_CONTEXT);
      return false;
    }
    const brokerDeleted = await this.deleteKeycloakBrokerClient(client, realm);
    // Without a realm token, a realm that is already gone still gets its 404.
    const realmClient = await this.realmAdminClient(realm, REALM_SCOPE).catch((err) => {
      this.logger.warn(`Failed to get a token for realm '${realm}': ${err}`, LOG_CONTEXT);
      return client;
    });
    const realmDeleted = await this.deleteKeycloakRealm(realmClient, realm);
    if (realmDeleted) {
      await this.removeTenantAdminScopes(realm);
    }

    return brokerDeleted && realmDeleted;
  }

  async findRealmRoles(realm: string): Promise<RoleRepresentation[]> {
    const client = await this.realmAdminClient(realm, REALM_SCOPE);
    return client.roles.find({ realm });
  }

  async findUserId(realm: string, email: string): Promise<string> {
    const client = await this.realmAdminClient(realm, REALM_SCOPE);
    const url = `${this.keycloakRootUrl}/auth/admin/realms/${realm}/users`;
    const headers = {
      Authorization: `Bearer ${client.accessToken}`,
    };

    try {
      const response = await axios.get(url, {
        headers,
        params: {
          email,
          exact: true,
        },
      });
      const users = response.data;
      if (users.length === 0) return null;

      return response.data[0].id;
    } catch (error) {
      const errMessage = `Failed to find user id by email ${email} in ${realm} due to ${error.message}`;
      this.logger.error(errMessage);
      throw new Error(`Failed to find user id in ${realm}.`);
    }
  }

  async checkUserDefaultIdpInCore(userId: string): Promise<boolean> {
    const client = await this.createAdminClient();

    const fetchIdPUrl = `${this.keycloakRootUrl}/auth/admin/realms/core/users/${userId}/federated-identity`;
    const headers = {
      Authorization: `Bearer ${client.accessToken}`,
    };

    try {
      const { data } = await axios.get<IdentityProviderResponse>(fetchIdPUrl, { headers });
      const defaultIdp = data.find((idp) => idp.identityProvider === DEFAULT_IDP_NAME);
      return defaultIdp !== undefined;
    } catch (err) {
      const errMessage = `Failed to check the ${DEFAULT_IDP_NAME} IdP in core for user ${userId} due to ${err.message}`;
      this.logger.error(errMessage);
      throw new InvalidOperationError(errMessage);
    }
  }

  async deleteUserIdp(userId: string, realm, idpName = 'goa-ad') {
    const client = await this.realmAdminClient(realm, REALM_SCOPE);
    const deleteGoAIdPUrl = `${this.keycloakRootUrl}/auth/admin/realms/${encodeURIComponent(realm)}/users/${encodeURIComponent(
      userId,
    )}/federated-identity/${encodeURIComponent(idpName)}`;
    const headers = {
      Authorization: `Bearer ${client.accessToken}`,
    };

    try {
      await axios.delete(deleteGoAIdPUrl, { headers });
    } catch (err) {
      const errMessage = `Failed to delete the IdP ${idpName} from user ${userId} due to ${err.message}`;
      this.logger.error(errMessage);
      throw new InvalidOperationError(errMessage);
    }
  }
}
