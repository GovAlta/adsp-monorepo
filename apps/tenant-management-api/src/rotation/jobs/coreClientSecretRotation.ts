import { instrumentJob } from '@abgov/adsp-service-sdk';
import * as schedule from 'node-schedule';
import { Logger } from 'winston';
import { TenantEntity, TenantRepository } from '../../tenant';
import {
  BrokerClientRepresentation,
  CoreClientSecretRotationClient,
  IdentityProviderRepresentation,
} from '../keycloak';

const LOG_CONTEXT = { context: 'BrokerSecretRotationJob' };
// Every message starts with this, so the job's lines can be found by text as well as by context.
const LOG_PREFIX = 'BROKER-SECRET-ROTATION';
const DAY_MS = 24 * 60 * 60 * 1000;

// Testing only: until the feature is signed off, rotate just the dev test realm. Replace with real selection logic
// (or remove) before enabling the job anywhere else.
export const CORE_CLIENT_SECRET_ROTATION_REALM_ALLOWLIST = ['b6aff762-20f8-4c5d-88d3-c38ae16d1937'];
// Testing only: every five minutes. The intended production schedule is daily.
export const CORE_CLIENT_SECRET_ROTATION_CRON = '*/5 * * * *';
// Testing only: a low age so a dev test realm rotates on the next run. The intended production value is 90.
export const CORE_CLIENT_SECRET_ROTATION_MAX_AGE_DAYS = 1;
export const CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN = 10;

// Handles both the axios error shape and the keycloak admin client's; never includes request bodies.
function describeError(err: unknown): string {
  const { response, responseData, config } = (err ?? {}) as {
    response?: { status?: number; url?: string; data?: unknown };
    responseData?: unknown;
    config?: { url?: string };
  };
  if (!response) {
    return `${err}`;
  }
  const data = responseData ?? response.data;
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  return `${err} (status: ${response.status}, url: ${response.url ?? config?.url}, response: ${body})`;
}

function getCreationTime(client: BrokerClientRepresentation): Date | null {
  const value = client.attributes?.['client.secret.creation.time'];
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) {
    return null;
  }

  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) {
    return null;
  }

  return new Date(seconds * 1000);
}

function getSecretAgeDays(client: BrokerClientRepresentation, now: Date): number | null {
  const createdAt = getCreationTime(client);
  return createdAt ? Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS) : null;
}

// Rotates when the secret is old enough, or when its age is unknown.
function needsRotation(ageDays: number | null): boolean {
  return ageDays === null || ageDays >= CORE_CLIENT_SECRET_ROTATION_MAX_AGE_DAYS;
}

function verifyIdentityProviderUpdate(
  previous: IdentityProviderRepresentation,
  current: IdentityProviderRepresentation | null,
): boolean {
  if (!current) {
    return false;
  }

  return (
    current.enabled !== false &&
    current.alias === 'core' &&
    current.providerId === previous.providerId &&
    current.config?.clientId === previous.config?.clientId
  );
}

function getBrokerClientId(realm: string): string {
  return `broker-${realm}`;
}

interface ProcessOutcome {
  rotated: number;
  skipped: number;
  failed: number;
}

export interface CoreClientSecretRotationJobProps {
  logger: Logger;
  tenantRepository: Pick<TenantRepository, 'find'>;
  createKeycloak: (realm: string) => Promise<CoreClientSecretRotationClient>;
  now?: () => Date;
}

// Runs one step of a realm's rotation and tags a failure with the step, so the log shows where it stopped.
async function runStep<T>(step: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    throw new Error(`Step '${step}' failed: ${describeError(err)}`);
  }
}

async function rotateRealm(
  logger: Logger,
  tenant: TenantEntity,
  now: Date,
  createKeycloak: CoreClientSecretRotationJobProps['createKeycloak'],
): Promise<'rotated' | 'skipped'> {
  const { realm } = tenant;
  const brokerClientId = getBrokerClientId(realm);
  const label = `${LOG_PREFIX} [${realm}]:`;
  const info = (message: string) => logger.info(`${label} ${message}`, LOG_CONTEXT);
  const debug = (message: string) => logger.debug(`${label} ${message}`, LOG_CONTEXT);
  const warn = (message: string) => logger.warn(`${label} ${message}`, LOG_CONTEXT);

  info(`Starting rotation of ${brokerClientId}.`);
  const keycloak = await runStep('sign in to keycloak', () => createKeycloak(realm));
  debug('Signed in to keycloak with the realm scope.');

  const brokerClient = await runStep('find broker client', () => keycloak.findBrokerClient(brokerClientId));
  if (!brokerClient) {
    warn(`Skipping: broker client ${brokerClientId} was not found in core.`);
    return 'skipped';
  }
  debug(`Found broker client ${brokerClientId}.`);

  // The secret rotated by the previous run stayed valid until now, so in-flight broker logins could finish.
  try {
    await keycloak.invalidateRotatedBrokerSecret(brokerClient.id);
    info('Invalidated the previously rotated secret.');
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 404) {
      debug('There is no previously rotated secret to invalidate.');
    } else {
      warn(`Unable to invalidate the previously rotated secret: ${describeError(err)}`);
    }
  }

  const idp = await runStep('read core identity provider', () => keycloak.getCoreIdentityProvider());
  if (!idp) {
    warn('Skipping: the core identity provider was not found.');
    return 'skipped';
  }
  debug('Read the core identity provider.');

  const ageDays = getSecretAgeDays(brokerClient, now);
  if (!needsRotation(ageDays)) {
    info(
      `Not rotating: the secret is ${ageDays} day(s) old and rotates at ${CORE_CLIENT_SECRET_ROTATION_MAX_AGE_DAYS}.`,
    );
    return 'skipped';
  }
  info(
    ageDays === null
      ? 'Rotating: the secret creation time is unknown.'
      : `Rotating: the secret is ${ageDays} day(s) old.`,
  );

  await runStep('rotate broker secret', () => keycloak.rotateBrokerSecret(brokerClient.id));
  info('Generated a new broker secret in core.');

  const secret = await runStep('read rotated secret', async () => {
    const value = await keycloak.getBrokerSecret(brokerClient.id);
    if (!value) {
      throw new Error('Keycloak returned no secret value.');
    }
    return value;
  });
  debug('Read the new broker secret.');

  await runStep('update core identity provider', () =>
    keycloak.updateCoreIdentityProvider({ ...idp, config: { ...(idp.config ?? {}), clientSecret: secret } }),
  );
  info('Wrote the new secret to the core identity provider.');

  await runStep('verify core identity provider', async () => {
    const updatedIdp = await keycloak.getCoreIdentityProvider();
    if (!verifyIdentityProviderUpdate(idp, updatedIdp)) {
      throw new Error('The identity provider is missing, disabled or changed after the update.');
    }
  });
  info('Verified the core identity provider; the previous secret stays valid until the next run.');

  return 'rotated';
}

export function createCoreClientSecretRotationJob({
  logger,
  tenantRepository,
  createKeycloak,
  now = () => new Date(),
}: CoreClientSecretRotationJobProps): () => Promise<void> {
  let active = false;

  return async (): Promise<void> => {
    if (active) {
      logger.warn(`${LOG_PREFIX}: previous run is still in progress; skipping.`, LOG_CONTEXT);
      return;
    }

    active = true;
    try {
      const tenants = await tenantRepository.find({ statusEquals: 'active' });
      // The allowlist holds realm ids; a tenant's realm is a generated uuid, not its record id.
      const eligible = tenants
        .filter((tenant) => CORE_CLIENT_SECRET_ROTATION_REALM_ALLOWLIST.includes(tenant.realm))
        .slice(0, CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN);
      const filtered = tenants.length - eligible.length;
      const counts: ProcessOutcome = { rotated: 0, skipped: 0, failed: 0 };
      const at = now();
      logger.info(
        `${LOG_PREFIX}: starting run; ${eligible.length} of ${tenants.length} active tenant(s) are allowlisted.`,
        LOG_CONTEXT,
      );

      for (const tenant of eligible) {
        try {
          const outcome = await rotateRealm(logger, tenant, at, createKeycloak);
          if (outcome === 'rotated') {
            counts.rotated++;
          } else {
            counts.skipped++;
          }
        } catch (err) {
          counts.failed++;
          logger.error(
            `${LOG_PREFIX} [${tenant.realm}]: Failed to rotate broker secret. ${describeError(err)}`,
            LOG_CONTEXT,
          );
        }
      }

      logger.info(
        `${LOG_PREFIX}: run completed; rotated=${counts.rotated}, skipped=${counts.skipped}, failed=${counts.failed}, filtered=${filtered}, processed=${eligible.length}.`,
        LOG_CONTEXT,
      );
    } catch (err) {
      // Never let a run reject (for example when the tenant lookup fails); the next scheduled run retries.
      logger.error(`${LOG_PREFIX}: run failed: ${describeError(err)}`, LOG_CONTEXT);
    } finally {
      active = false;
    }
  };
}

export function scheduleCoreClientSecretRotationJob(
  props: CoreClientSecretRotationJobProps & { cron: string },
): schedule.Job {
  const job = schedule.scheduleJob(
    { rule: props.cron, tz: 'Etc/UTC' },
    instrumentJob('broker-secret-rotation', createCoreClientSecretRotationJob(props), { logger: props.logger }),
  );
  if (!job) {
    throw new Error(`Invalid broker secret rotation schedule: ${props.cron}`);
  }

  props.logger.info(`${LOG_PREFIX}: scheduled job ${props.cron} (UTC).`, LOG_CONTEXT);
  return job;
}
