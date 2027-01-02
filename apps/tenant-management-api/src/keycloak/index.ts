import type KcAdminClient from '@keycloak/keycloak-admin-client';
import { Logger } from 'winston';
import { environment } from '../environments/environment';
import { MembershipReader, RealmService } from '../tenant';
import {
  createAllTenantRealmAdminScopes,
  createTenantRealmAdminScopes,
  TENANT_REALM_ADMIN_SETUP_SCOPE,
} from './configuration';
import { KeycloakRealmServiceImpl, TenantAdminScope } from './keycloak';
import { createMembershipReader } from './membership';
import { createScopedClientFactory, createScopeManager } from './realm-scope';
import { createInitialAccessTokenFactory } from './registrar';
import { REALM_VIEW_SCOPE } from './tenant-realm-admin-scopes';

interface Options {
  baseUrl?: string;
  realmName?: string;
  // Defaults to the tenant realm admin client.
  clientId?: string;
  clientSecret?: string;
  scopes?: string[];
}

const defaultOptions: Options = {
  baseUrl: environment.KEYCLOAK_ROOT_URL + '/auth',
  realmName: 'master',
};

/**
 * Paul Li July-8th-2024: https://github.com/keycloak/keycloak-nodejs-admin-client/issues/523
 * We need to re-visit dynamicImport after we change the CommonJS to EMS.
 */

const dynamicImport = async (packageName: string) => new Function(`return import('${packageName}')`)();

export async function createkcAdminClient(opts?: Options): Promise<KcAdminClient> {
  const KcAdminClient = (await dynamicImport('@keycloak/keycloak-admin-client')).default;
  const { clientId, clientSecret, scopes, ...clientOptions } = opts ?? {};
  const client = new KcAdminClient({
    ...defaultOptions,
    ...clientOptions,
  });

  // Client credentials grant shouldn't require username and password.
  await client.auth({
    username: null,
    password: null,
    grantType: 'client_credentials',
    clientId: clientId ?? environment.KEYCLOAK_TENANT_REALM_ADMIN_CLIENT_ID,
    clientSecret: clientSecret ?? environment.KEYCLOAK_TENANT_REALM_ADMIN_CLIENT_SECRET,
    scopes,
  });

  return client;
}

// A master realm service account that signs in with the `<scopePrefix><realm>` scopes of the realms it works on.
interface RealmScopedClientProps {
  clientId: string;
  clientSecret: string;
  scopePrefix: string;
}

interface MembershipReaderProps extends RealmScopedClientProps {
  logger: Logger;
}

/**
 * Reads memberships as a master realm service account with "Full scope allowed" off. Each token asks for the
 * `<prefix><realm>` scopes of one batch of realms, each holding only view-users and view-clients of that realm.
 */
export function createKeycloakMembershipReader({
  logger,
  clientId,
  clientSecret,
  scopePrefix,
}: MembershipReaderProps): MembershipReader {
  return createMembershipReader(logger, (realms) =>
    createkcAdminClient({ clientId, clientSecret, scopes: realms.map((realm) => `${scopePrefix}${realm}`) }),
  );
}

/**
 * Creates one-use initial access tokens in tenant realms as the unified workspace registrar, a master realm service
 * account with "Full scope allowed" off; each token asks for one realm's `<prefix><realm>` scope, holding only
 * manage-clients.
 */
export function createKeycloakInitialAccessTokens({
  clientId,
  clientSecret,
  scopePrefix,
}: RealmScopedClientProps): (realm: string) => Promise<string> {
  return createInitialAccessTokenFactory(
    (scopes) => createkcAdminClient({ clientId, clientSecret, scopes }),
    scopePrefix,
  );
}

interface RealmServiceProps {
  logger: Logger;
  KEYCLOAK_ROOT_URL: string;
  noticeJob?: { clientId: string; scopePrefix: string; scopeAdminClientId?: string; scopeAdminClientSecret?: string };
  membershipReader?: { clientId: string; scopePrefix: string };
  workspaceRegistrar?: { clientId: string; scopePrefix: string };
  // Tenant realm admin tokens per realm; off, every token carries all the roles of the client.
  realmAdminScoped?: boolean;
}

function createTenantAdminScope(logger: Logger): TenantAdminScope {
  const clientId = environment.KEYCLOAK_TENANT_REALM_ADMIN_CLIENT_ID;
  const scopes = createScopeManager(logger, () =>
    createkcAdminClient({ scopes: [TENANT_REALM_ADMIN_SETUP_SCOPE.name] }),
  );
  return {
    clients: createScopedClientFactory({
      manager: scopes,
      createClient: (requested) => createkcAdminClient({ scopes: requested }),
    }),
    scopes,
    definitionsFor: (scopeNames, realm) => createTenantRealmAdminScopes(scopeNames, realm, clientId),
    allDefinitionsFor: (realm) => createAllTenantRealmAdminScopes(realm, clientId),
  };
}

/**
 * Tokens of the tenant realm admin that carry only one realm's `realm-<realm>-view` scope: view-users, view-clients and
 * view-realm of that realm. A missing scope is created on the first sign-in that Keycloak rejects with invalid_scope.
 */
export function createTenantRealmViewTokens(logger: Logger): (realm: string) => Promise<string> {
  const { clients, definitionsFor } = createTenantAdminScope(logger);
  return async (realm) => (await clients.withScopes(...definitionsFor([REALM_VIEW_SCOPE], realm))).accessToken;
}

export function createKeycloakRealmService({
  logger,
  KEYCLOAK_ROOT_URL,
  noticeJob,
  membershipReader,
  workspaceRegistrar,
  realmAdminScoped,
}: RealmServiceProps): RealmService {
  const { scopeAdminClientId, scopeAdminClientSecret, ...job } = noticeJob ?? {};
  // Without its own client no scope is created: tenant-realm-admin can't create scopes in master.
  const createScopeAdminClient =
    scopeAdminClientId && scopeAdminClientSecret
      ? () => createkcAdminClient({ clientId: scopeAdminClientId, clientSecret: scopeAdminClientSecret })
      : undefined;
  return new KeycloakRealmServiceImpl(
    logger,
    KEYCLOAK_ROOT_URL,
    'core',
    createkcAdminClient,
    noticeJob && {
      ...(job as { clientId: string; scopePrefix: string }),
      createAdminClient: createScopeAdminClient,
    },
    membershipReader && { ...membershipReader, createAdminClient: createScopeAdminClient },
    workspaceRegistrar && { ...workspaceRegistrar, createAdminClient: createScopeAdminClient },
    realmAdminScoped ? createTenantAdminScope(logger) : undefined,
  );
}
