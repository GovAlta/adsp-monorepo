import { randomBytes, randomUUID } from 'crypto';
import type { SignInStore } from '../signIn/store';
import { tenantNameKey } from './tenantName';

const CONFIRMATION_TTL_MS = 10 * 60_000;
// Long enough to follow provisioning to the end; the tenant itself outlives it, and a later call finds the name taken.
const CREATED_TTL_MS = 24 * 60 * 60_000;

export interface TenantConfirmation {
  callerSub: string;
  name: string;
  environment: string;
  /** The URL elicitation the confirmation link answers; completing it tells the caller's client to retry. */
  elicitationId: string;
}

interface StoredConfirmation extends TenantConfirmation {
  expiresAt: number;
}

export interface CreationConfirmationsOptions {
  /** Shared with sign-in, so a confirmation opened on one replica can be used on another. */
  store: SignInStore;
  /** Which ADSP environment this server creates tenants in, shown on the page and bound into each confirmation. */
  environment: string;
  now?: () => number;
}

export interface CreationConfirmations {
  /** Reuses the caller's open confirmation for the same name, so repeated calls don't add entries. */
  open(callerSub: string, name: string): Promise<{ state: string; elicitationId: string }>;
  find(state: string): Promise<TenantConfirmation | undefined>;
  /** For the page, once its browser has signed in as the caller. Undefined when the confirmation is gone. */
  issueFormToken(state: string): Promise<string | undefined>;
  /** Uses up the form token and the confirmation, so a tenant is created at most once per confirmation. */
  confirm(formToken: string): Promise<TenantConfirmation | undefined>;
  cancel(formToken: string): Promise<void>;
  recordCreated(callerSub: string, name: string, tenantId: string): Promise<void>;
  findCreated(callerSub: string, name: string): Promise<string | undefined>;
  /** After the tenant was rolled back, so the caller can ask to create it again. */
  forgetCreated(callerSub: string, name: string): Promise<void>;
}

const randomToken = () => randomBytes(32).toString('base64url');
const confirmationKey = (state: string) => `tenant-confirm:${state}`;
const formTokenKey = (formToken: string) => `tenant-confirm-form:${formToken}`;
// Names are letters and spaces only, so neither part can carry the ':' that separates them.
const openForKey = (callerSub: string, name: string) => `tenant-confirm-for:${callerSub}:${tenantNameKey(name)}`;
const createdKey = (callerSub: string, name: string) => `tenant-created:${callerSub}:${tenantNameKey(name)}`;

const withoutExpiry = ({ expiresAt: _expiresAt, ...confirmation }: StoredConfirmation): TenantConfirmation =>
  confirmation;

export function createCreationConfirmations({
  store,
  environment,
  now = Date.now,
}: CreationConfirmationsOptions): CreationConfirmations {
  const isLive = (stored: StoredConfirmation | undefined): stored is StoredConfirmation =>
    !!stored && stored.environment === environment && stored.expiresAt > now();

  async function findStored(state: string): Promise<StoredConfirmation | undefined> {
    const stored = await store.get<StoredConfirmation>(confirmationKey(state));
    return isLive(stored) ? stored : undefined;
  }

  async function takeWithFormToken(formToken: string): Promise<StoredConfirmation | undefined> {
    const state = await store.take<string>(formTokenKey(formToken));
    if (!state) {
      return undefined;
    }
    const stored = await store.take<StoredConfirmation>(confirmationKey(state));
    if (!stored) {
      return undefined;
    }
    const openFor = openForKey(stored.callerSub, stored.name);
    if ((await store.get<string>(openFor)) === state) {
      await store.delete(openFor);
    }
    return isLive(stored) ? stored : undefined;
  }

  return {
    async open(callerSub, name) {
      const openFor = openForKey(callerSub, name);
      const existingState = await store.get<string>(openFor);
      const existing = existingState === undefined ? undefined : await findStored(existingState);
      if (existingState && existing) {
        return { state: existingState, elicitationId: existing.elicitationId };
      }

      const state = randomToken();
      const confirmation: StoredConfirmation = {
        callerSub,
        name,
        environment,
        elicitationId: randomUUID(),
        expiresAt: now() + CONFIRMATION_TTL_MS,
      };
      await store.set(confirmationKey(state), confirmation, CONFIRMATION_TTL_MS);
      await store.set(openFor, state, CONFIRMATION_TTL_MS);
      return { state, elicitationId: confirmation.elicitationId };
    },

    async find(state) {
      const stored = await findStored(state);
      return stored && withoutExpiry(stored);
    },

    async issueFormToken(state) {
      const stored = await findStored(state);
      if (!stored) {
        return undefined;
      }
      const formToken = randomToken();
      await store.set(formTokenKey(formToken), state, stored.expiresAt - now());
      return formToken;
    },

    async confirm(formToken) {
      const stored = await takeWithFormToken(formToken);
      return stored && withoutExpiry(stored);
    },

    async cancel(formToken) {
      await takeWithFormToken(formToken);
    },

    async recordCreated(callerSub, name, tenantId) {
      await store.set(createdKey(callerSub, name), tenantId, CREATED_TTL_MS);
    },

    async findCreated(callerSub, name) {
      return store.get<string>(createdKey(callerSub, name));
    },

    async forgetCreated(callerSub, name) {
      await store.delete(createdKey(callerSub, name));
    },
  };
}
