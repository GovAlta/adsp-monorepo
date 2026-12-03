import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import type ClientRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientRepresentation';
import { ClientRotationState } from './decision';
import type { RotationMode } from './configuration';
import {
  ATTRIBUTES,
  CONDITION_ACCESS_TYPE,
  CONDITION_CLIENT_ROLES,
  KEYCLOAK_PAGE_SIZE,
  ROTATION_EXECUTOR,
  ROTATION_POLICY,
  ROTATION_PROFILE,
  ROTATION_ROLE,
  TENANT_ADMIN_ROLE,
  TENANT_SERVICE_CLIENT_ID,
} from './constants';

export * from './constants';

// Key-order-insensitive comparison; Keycloak reorders keys and adds defaults when it returns policies.
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

export interface RealmUser {
  id: string;
  username: string;
  name?: string;
  email: string;
}

export interface RotationClient {
  id: string;
  clientId: string;
  name?: string;
  contacts: string[];
  state: ClientRotationState;
}

// Keycloak stores `client.secret.*.time` as epoch seconds and our markers as ISO strings; accept both.
export function parseTimestamp(value?: string): Date | undefined {
  if (!value) {
    return undefined;
  }
  const date = /^\d+$/.test(value) ? new Date(Number(value) * 1000) : new Date(value);
  return isNaN(date.getTime()) ? undefined : date;
}

export function toState(attributes: Record<string, string> = {}): ClientRotationState {
  return {
    expiry: parseTimestamp(attributes[ATTRIBUTES.expiry]),
    rotatedExpiry: parseTimestamp(attributes[ATTRIBUTES.rotatedExpiry]),
    noticeSentFor: parseTimestamp(attributes[ATTRIBUTES.noticeSentFor]),
    noticeSentAt: parseTimestamp(attributes[ATTRIBUTES.noticeSentAt]),
    lastRotated: parseTimestamp(attributes[ATTRIBUTES.lastRotated]),
    revokedNoticeSentFor: parseTimestamp(attributes[ATTRIBUTES.revokedNoticeSentFor]),
  };
}

function toContacts(value?: string): string[] {
  return (value ?? '')
    .split(',')
    .map((contact) => contact.trim())
    .filter((contact) => !!contact);
}

/** Keycloak Admin API operations used by the rotation job and API. Never returns a secret. */
export class RotationKeycloakClient {
  constructor(private readonly client: KeycloakAdminClient) {}

  async listRealms(): Promise<string[]> {
    const realms = await this.client.realms.find({ briefRepresentation: true });
    return realms.map(({ realm }) => realm).filter((realm) => !!realm && realm !== 'master');
  }

  /**
   * Creates or updates the realm's profile and policy for the mode: `selected` limits it to clients with the
   * opt-in role. For `off` it only disables an existing policy.
   * The periods are in seconds, as Keycloak stores them.
   */
  async ensurePolicy(
    realm: string,
    expirationPeriod: number,
    rotatedExpirationPeriod: number,
    mode: RotationMode = 'selected',
  ): Promise<boolean> {
    if (mode === 'off') {
      return this.disablePolicy(realm);
    }

    const profiles = await this.client.clientPolicies.listProfiles({ realm });
    const policies = await this.client.clientPolicies.listPolicies({ realm });

    const profile = {
      name: ROTATION_PROFILE,
      description: 'ADSP client secret rotation',
      executors: [
        {
          executor: ROTATION_EXECUTOR,
          configuration: {
            'expiration-period': String(expirationPeriod),
            'rotated-expiration-period': String(rotatedExpirationPeriod),
            // Keycloak 25 rejects the profile without this; equal to the expiry period lets rotation happen at any time.
            'remaining-rotation-period': String(expirationPeriod),
          },
        },
      ],
    };
    const policy = {
      name: ROTATION_POLICY,
      description: 'ADSP client secret rotation, for clients with the rotation-enabled role',
      enabled: true,
      profiles: [ROTATION_PROFILE],
      conditions: [
        { condition: CONDITION_ACCESS_TYPE, configuration: { 'is-negative-logic': false, type: ['confidential'] } },
        {
          condition: CONDITION_CLIENT_ROLES,
          configuration: { 'is-negative-logic': false, roles: [ROTATION_ROLE] },
        },
      ],
    };

    const currentProfile = profiles.profiles?.find(({ name }) => name === ROTATION_PROFILE);
    const currentPolicy = policies.policies?.find(({ name }) => name === ROTATION_POLICY);
    const profileChanged = stableStringify(currentProfile?.executors) !== stableStringify(profile.executors);
    const policyChanged = stableStringify(currentPolicy) !== stableStringify(policy);

    if (profileChanged) {
      const others = (profiles.profiles ?? []).filter(({ name }) => name !== ROTATION_PROFILE);
      await this.client.clientPolicies.createProfiles({ realm, profiles: [...others, profile] });
    }
    if (policyChanged) {
      const others = (policies.policies ?? []).filter(({ name }) => name !== ROTATION_POLICY);
      await this.client.clientPolicies.updatePolicy({ realm, policies: [...others, policy] });
    }
    return profileChanged || policyChanged;
  }

  /** Whether the realm has an enabled ADSP rotation policy. */
  async isPolicyEnabled(realm: string): Promise<boolean> {
    const { policies } = await this.client.clientPolicies.listPolicies({ realm });
    return !!policies?.find(({ name }) => name === ROTATION_POLICY)?.enabled;
  }

  /**
   * The mode the realm's policy is actually in: `off` when it is missing or disabled, otherwise `selected`.
   * Keycloak is the source of truth for tenant realms.
   */
  async getPolicyMode(realm: string): Promise<RotationMode> {
    return (await this.isPolicyEnabled(realm)) ? 'selected' : 'off';
  }

  /** The expiration and rotated-secret expiration (seconds) the realm's rotation profile enforces, or undefined if it has none. */
  async getPolicySchedule(
    realm: string,
  ): Promise<{ expirationPeriod: number; rotatedExpirationPeriod: number } | undefined> {
    const { profiles } = await this.client.clientPolicies.listProfiles({ realm });
    const configuration = profiles
      ?.find(({ name }) => name === ROTATION_PROFILE)
      ?.executors?.find(({ executor }) => executor === ROTATION_EXECUTOR)?.configuration;
    const toSeconds = (value: unknown) => {
      const seconds = Number(value);
      return value !== undefined && value !== '' && Number.isInteger(seconds) && seconds >= 0 ? seconds : undefined;
    };
    const expirationPeriod = toSeconds(configuration?.['expiration-period']);
    const rotatedExpirationPeriod = toSeconds(configuration?.['rotated-expiration-period']);
    return expirationPeriod !== undefined && rotatedExpirationPeriod !== undefined
      ? { expirationPeriod, rotatedExpirationPeriod }
      : undefined;
  }

  /** Whether the ADSP rotation policy exists but has been switched off (a missing policy is not disabled). */
  async isPolicyDisabled(realm: string): Promise<boolean> {
    const { policies } = await this.client.clientPolicies.listPolicies({ realm });
    const current = policies?.find(({ name }) => name === ROTATION_POLICY);
    return !!current && !current.enabled;
  }

  /** Disables the realm's ADSP rotation policy, if enabled. Returns whether it changed. */
  async disablePolicy(realm: string): Promise<boolean> {
    const { policies = [] } = await this.client.clientPolicies.listPolicies({ realm });
    const current = policies.find(({ name }) => name === ROTATION_POLICY);
    if (!current?.enabled) {
      return false;
    }
    const others = policies.filter(({ name }) => name !== ROTATION_POLICY);
    await this.client.clientPolicies.updatePolicy({ realm, policies: [...others, { ...current, enabled: false }] });
    return true;
  }

  /** Confidential clients, with whether each holds the opt-in role. Skips the named clients. */
  async listClients(realm: string, skip: string[] = []): Promise<(RotationClient & { optedIn: boolean })[]> {
    const clients = await this.findConfidentialClients(realm, skip);
    const results: (RotationClient & { optedIn: boolean })[] = [];
    for (const client of clients) {
      const optedIn = await this.hasRole(realm, client);
      results.push({ ...this.toRotationClient(client), optedIn });
    }
    return results;
  }

  /** Confidential clients without the opt-in lookup, for callers that don't need to know who holds the role. */
  async listClientIds(realm: string, skip: string[] = []): Promise<RotationClient[]> {
    const clients = await this.findConfidentialClients(realm, skip);
    return clients.map((client) => this.toRotationClient(client));
  }

  private async findConfidentialClients(realm: string, skip: string[]): Promise<ClientRepresentation[]> {
    const clients = await this.fetchAll((first, max) => this.client.clients.find({ realm, first, max }));
    return clients.filter(
      (client) => !client.publicClient && !client.bearerOnly && !skip.includes(client.clientId) && !!client.id,
    );
  }

  async getClient(realm: string, clientId: string): Promise<(RotationClient & { optedIn: boolean }) | undefined> {
    const [client] = await this.client.clients.find({ realm, clientId });
    return client?.id ? { ...this.toRotationClient(client), optedIn: await this.hasRole(realm, client) } : undefined;
  }

  async setOptIn(realm: string, clientId: string, enabled: boolean): Promise<void> {
    const [client] = await this.client.clients.find({ realm, clientId });
    if (!client?.id) {
      throw new Error(`Client ${clientId} not found in realm.`);
    }
    const existing = await this.client.clients.findRole({ realm, id: client.id, roleName: ROTATION_ROLE });
    if (enabled && !existing) {
      await this.client.clients.createRole({ realm, id: client.id, name: ROTATION_ROLE });
    } else if (!enabled && existing) {
      await this.client.clients.delRole({ realm, id: client.id, roleName: ROTATION_ROLE });
    }
  }

  /** Adds the opt-in role by Keycloak id in one call. A client that already holds it (409) is left as is. */
  async addOptInRole(realm: string, id: string): Promise<void> {
    try {
      await this.client.clients.createRole({ realm, id, name: ROTATION_ROLE });
    } catch (err) {
      if ((err as { response?: { status?: number } })?.response?.status !== 409) {
        throw err;
      }
    }
  }

  /** Sets or clears attributes. A null value deletes the attribute. */
  async setAttributes(realm: string, id: string, values: Record<string, string | null>): Promise<void> {
    const client = await this.client.clients.findOne({ realm, id });
    const attributes = { ...(client.attributes ?? {}) };
    for (const [key, value] of Object.entries(values)) {
      if (value === null) {
        delete attributes[key];
      } else {
        attributes[key] = value;
      }
    }
    await this.client.clients.update({ realm, id }, { ...client, attributes });
  }

  /** Regenerates the secret. The response is discarded so a secret is never held or logged. */
  async regenerateSecret(realm: string, id: string): Promise<void> {
    await this.client.clients.generateNewClientSecret({ realm, id });
  }

  /** Deletes the previous (rotated) secret, ending the overlap early. The current secret is untouched. */
  async invalidatePreviousSecret(realm: string, id: string): Promise<void> {
    await this.client.clients.invalidateSecret({ realm, id });
  }

  /** Number of tenant admins with an email address. They are always notified, so rotation needs at least one. */
  async countRealmAdminContacts(realm: string): Promise<number> {
    return (await this.listRealmAdmins(realm)).length;
  }

  /** Enabled tenant admins of the realm that have an email address. */
  async listRealmAdmins(realm: string): Promise<Omit<RealmUser, 'username'>[]> {
    const [tenantService] = await this.client.clients.find({ realm, clientId: TENANT_SERVICE_CLIENT_ID });
    if (!tenantService?.id) {
      return [];
    }
    const admins = await this.fetchAll((first, max) =>
      this.client.clients.findUsersWithRole({
        realm,
        id: tenantService.id as string,
        roleName: TENANT_ADMIN_ROLE,
        first,
        max,
      }),
    );
    return admins
      .filter(({ email, enabled }) => !!email && enabled !== false)
      .map(({ id, firstName, lastName, email }) => ({
        id: id as string,
        name: [firstName, lastName].filter((part) => !!part).join(' ') || undefined,
        email: email as string,
      }));
  }

  /** Enabled users of the realm with an email address whose name, username or email matches the text. */
  async searchUsers(realm: string, search: string): Promise<RealmUser[]> {
    const users = await this.fetchAll((first, max) =>
      this.client.users.find({ realm, search, first, max, briefRepresentation: true }),
    );
    return users
      .filter(({ email, enabled }) => !!email && enabled !== false)
      .map(({ id, username, firstName, lastName, email }) => ({
        id: id as string,
        username: username as string,
        name: [firstName, lastName].filter((part) => !!part).join(' ') || undefined,
        email: email as string,
      }));
  }

  /** Reads every page of a Keycloak list endpoint, so large realms are not cut off. */
  private async fetchAll<T>(fetchPage: (first: number, max: number) => Promise<T[]>): Promise<T[]> {
    const results: T[] = [];
    for (let first = 0; ; first += KEYCLOAK_PAGE_SIZE) {
      const page = await fetchPage(first, KEYCLOAK_PAGE_SIZE);
      results.push(...page);
      if (page.length < KEYCLOAK_PAGE_SIZE) {
        return results;
      }
    }
  }

  private async hasRole(realm: string, client: ClientRepresentation): Promise<boolean> {
    return !!(await this.client.clients.findRole({ realm, id: client.id as string, roleName: ROTATION_ROLE }));
  }

  private toRotationClient(client: ClientRepresentation): RotationClient {
    const attributes = (client.attributes ?? {}) as Record<string, string>;
    return {
      id: client.id as string,
      clientId: client.clientId as string,
      name: client.name,
      contacts: toContacts(attributes[ATTRIBUTES.contact]),
      state: toState(attributes),
    };
  }
}
