import type { Logger } from 'winston';
import {
  CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN,
  createCoreClientSecretRotationJob,
  getCoreClientSecretRotationRealmAllowlist,
  scheduleCoreClientSecretRotationJob,
} from './coreClientSecretRotation';

describe('core client secret rotation job', () => {
  const maxAgeDays = 30;
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
  const now = new Date('2026-12-10T18:00:00.000Z');
  const DAY_SECONDS = 24 * 60 * 60;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const realm = 'allowed-realm';
  const allowedTenant = { id: 'tenant-record-id', realm };
  const blockedTenant = { id: 'other-record-id', realm: 'other-realm' };
  const tenantRepository = { find: jest.fn() };
  const createKeycloak = jest.fn();
  const keycloak = {
    findBrokerClient: jest.fn(),
    getCoreIdentityProvider: jest.fn(),
    rotateBrokerSecret: jest.fn(),
    getBrokerSecret: jest.fn(),
    updateCoreIdentityProvider: jest.fn(),
    invalidateRotatedBrokerSecret: jest.fn(),
  };

  const idp = (enabled = true) => ({
    alias: 'core',
    providerId: 'keycloak-oidc',
    enabled,
    config: { clientId: `broker-${realm}`, clientSecret: '**********' },
  });

  const brokerClient = (secretAgeDays: number) => ({
    id: 'broker-client-uuid',
    clientId: `broker-${realm}`,
    attributes: { 'client.secret.creation.time': `${nowSeconds - secretAgeDays * DAY_SECONDS}` },
  });

  const createJob = (maxAge = maxAgeDays) =>
    createCoreClientSecretRotationJob({
      logger,
      tenantRepository,
      createKeycloak,
      maxAgeDays: maxAge,
      realmAllowlist: [realm],
      now: () => now,
    });

  const createAllRealmsJob = () =>
    createCoreClientSecretRotationJob({ logger, tenantRepository, createKeycloak, maxAgeDays, now: () => now });

  beforeEach(() => {
    jest.resetAllMocks();
    tenantRepository.find.mockResolvedValue([allowedTenant]);
    createKeycloak.mockResolvedValue(keycloak);
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(maxAgeDays + 2));
    keycloak.getCoreIdentityProvider.mockResolvedValue(idp());
    keycloak.getBrokerSecret.mockResolvedValue('new-secret');
  });

  it('only processes tenants whose realm is allowlisted', async () => {
    tenantRepository.find.mockResolvedValue([blockedTenant, allowedTenant]);

    await createJob()();

    expect(createKeycloak).toHaveBeenCalledTimes(1);
    expect(createKeycloak).toHaveBeenCalledWith(realm);
  });

  describe('realm selection', () => {
    const tenants = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ id: `tenant-${i}`, realm: `realm-${i}` }));

    it('processes every active realm without an allowlist', async () => {
      tenantRepository.find.mockResolvedValue([blockedTenant, allowedTenant]);

      await createAllRealmsJob()();

      expect(createKeycloak.mock.calls).toEqual([['other-realm'], [realm]]);
    });

    it('rotates at most the per-run limit and leaves the rest for the next run', async () => {
      tenantRepository.find.mockResolvedValue(tenants(CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN + 2));

      await createAllRealmsJob()();

      expect(keycloak.rotateBrokerSecret).toHaveBeenCalledTimes(CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN);
      expect(createKeycloak).toHaveBeenCalledTimes(CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN);
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('deferred=2.'), expect.anything());
    });

    it('does not count realms skipped as too young toward the limit', async () => {
      const young = 3;
      tenantRepository.find.mockResolvedValue(tenants(young + CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN + 1));
      for (let i = 0; i < young; i++) {
        keycloak.findBrokerClient.mockResolvedValueOnce(brokerClient(0));
      }

      await createAllRealmsJob()();

      expect(keycloak.rotateBrokerSecret).toHaveBeenCalledTimes(CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN);
      expect(createKeycloak).toHaveBeenCalledTimes(young + CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN);
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(`rotated=${CORE_CLIENT_SECRET_ROTATION_MAX_REALMS_PER_RUN}, skipped=${young}`),
        expect.anything(),
      );
    });

    it.each([
      ['dev', 'https://access.adsp-dev.gov.ab.ca', undefined],
      ['local', 'http://localhost:8080', undefined],
      ['UAT', 'https://access-uat.alberta.ca', ['2ef492af-0a16-470b-9ea5-c8bfa7b08a7c']],
      ['prod', 'https://access.alberta.ca', ['6b1dd8dc-fb74-4251-a5b8-7f0920dd4166']],
      ['an unknown host', 'https://access.example.com', []],
    ])('selects the realms for %s', (_name, keycloakUrl, expected) => {
      expect(getCoreClientSecretRotationRealmAllowlist(keycloakUrl)).toEqual(expected);
    });
  });

  it('does nothing when no tenant realm is allowlisted', async () => {
    tenantRepository.find.mockResolvedValue([blockedTenant]);

    await createJob()();

    expect(createKeycloak).not.toHaveBeenCalled();
  });

  it('skips when the broker client is not found', async () => {
    keycloak.findBrokerClient.mockResolvedValue(null);

    await createJob()();

    expect(keycloak.rotateBrokerSecret).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('was not found in core'), expect.anything());
  });

  it('skips when the core identity provider is not found', async () => {
    keycloak.getCoreIdentityProvider.mockResolvedValue(null);

    await createJob()();

    expect(keycloak.rotateBrokerSecret).not.toHaveBeenCalled();
  });

  it('skips when the secret is newer than the maximum age', async () => {
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(0));

    await createJob()();

    expect(keycloak.rotateBrokerSecret).not.toHaveBeenCalled();
  });

  it('skips a secret one day younger than the configured maximum age', async () => {
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(maxAgeDays - 1));

    await createJob()();

    expect(keycloak.rotateBrokerSecret).not.toHaveBeenCalled();
  });

  it('rotates a secret exactly the configured maximum age', async () => {
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(maxAgeDays));

    await createJob()();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
  });

  it('rotates a new secret when the maximum age is 0', async () => {
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(0));

    await createJob(0)();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
  });

  it('rotates when the secret creation time is unknown', async () => {
    keycloak.findBrokerClient.mockResolvedValue({ id: 'broker-client-uuid', clientId: `broker-${realm}` });

    await createJob()();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
  });

  it('rotates the secret and writes it to the core identity provider without dropping its settings', async () => {
    await createJob()();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
    expect(keycloak.updateCoreIdentityProvider).toHaveBeenCalledWith({
      ...idp(),
      config: { clientId: `broker-${realm}`, clientSecret: 'new-secret' },
    });
  });

  it('invalidates the previously rotated secret before rotating again', async () => {
    const steps: string[] = [];
    keycloak.invalidateRotatedBrokerSecret.mockImplementation(async () => {
      steps.push('invalidate');
    });
    keycloak.rotateBrokerSecret.mockImplementation(async () => {
      steps.push('rotate');
    });

    await createJob()();

    expect(keycloak.invalidateRotatedBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
    expect(steps).toEqual(['invalidate', 'rotate']);
  });

  it('invalidates the previously rotated secret even when it is not time to rotate', async () => {
    keycloak.findBrokerClient.mockResolvedValue(brokerClient(0));

    await createJob()();

    expect(keycloak.invalidateRotatedBrokerSecret).toHaveBeenCalledWith('broker-client-uuid');
    expect(keycloak.rotateBrokerSecret).not.toHaveBeenCalled();
  });

  it('does not warn when there is no rotated secret to invalidate', async () => {
    keycloak.invalidateRotatedBrokerSecret.mockRejectedValue({ response: { status: 404 } });

    await createJob()();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('warns and still rotates when invalidation fails', async () => {
    keycloak.invalidateRotatedBrokerSecret.mockRejectedValue({ response: { status: 500 } });

    await createJob()();

    expect(keycloak.rotateBrokerSecret).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Unable to invalidate the previously rotated secret'),
      expect.anything(),
    );
  });

  it('logs a failure when the identity provider is disabled after the update', async () => {
    keycloak.getCoreIdentityProvider.mockResolvedValueOnce(idp()).mockResolvedValueOnce(idp(false));

    await createJob()();

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to rotate broker secret'),
      expect.anything(),
    );
  });

  it('does not write the identity provider when the rotated secret cannot be read', async () => {
    keycloak.getBrokerSecret.mockResolvedValue(null);

    await createJob()();

    expect(keycloak.updateCoreIdentityProvider).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
  });

  it('never logs the secret value', async () => {
    keycloak.updateCoreIdentityProvider.mockRejectedValue(new Error('update failed'));

    await createJob()();

    const logged = JSON.stringify([
      ...(logger.info as jest.Mock).mock.calls,
      ...(logger.warn as jest.Mock).mock.calls,
      ...(logger.error as jest.Mock).mock.calls,
    ]);
    expect(logged).not.toContain('new-secret');
  });

  it('does not reject when the tenant lookup fails', async () => {
    tenantRepository.find.mockRejectedValue(new Error('database down'));

    await expect(createJob()()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('database down'), expect.anything());
  });

  it('does not reject when signing in to keycloak fails', async () => {
    createKeycloak.mockRejectedValue(new Error('forbidden'));

    await expect(createJob()()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('forbidden'), expect.anything());
  });

  describe('logging', () => {
    const infoMessages = () => (logger.info as jest.Mock).mock.calls.map(([message]) => message as string);

    it('logs each step of a successful rotation', async () => {
      await createJob()();

      const messages = infoMessages().join('\n');
      [
        'BROKER-SECRET-ROTATION: starting run; 1 of 1 active tenant(s)',
        `BROKER-SECRET-ROTATION [${realm}]: Starting rotation of broker-${realm}.`,
        'Invalidated the previously rotated secret.',
        'Rotating: the secret is',
        'Generated a new broker secret in core.',
        'Wrote the new secret to the core identity provider.',
        'Verified the core identity provider',
        'BROKER-SECRET-ROTATION: run completed; rotated=1, skipped=0, failed=0',
      ].forEach((expected) => expect(messages).toContain(expected));
    });

    it('logs why a realm was not rotated when the secret is too young', async () => {
      keycloak.findBrokerClient.mockResolvedValue(brokerClient(0));

      await createJob()();

      expect(infoMessages().join('\n')).toContain(
        `Not rotating: the secret is 0 day(s) old and rotates at ${maxAgeDays}.`,
      );
    });

    it.each([
      ['sign in to keycloak', () => createKeycloak.mockRejectedValue(new Error('boom'))],
      ['find broker client', () => keycloak.findBrokerClient.mockRejectedValue(new Error('boom'))],
      ['rotate broker secret', () => keycloak.rotateBrokerSecret.mockRejectedValue(new Error('boom'))],
      ['read rotated secret', () => keycloak.getBrokerSecret.mockResolvedValue(null)],
      ['update core identity provider', () => keycloak.updateCoreIdentityProvider.mockRejectedValue(new Error('boom'))],
    ])('names the %s step when it fails', async (step, fail) => {
      fail();

      await createJob()();

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(`Step '${step}' failed`), expect.anything());
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(`BROKER-SECRET-ROTATION [${realm}]:`),
        { context: 'BrokerSecretRotationJob' },
      );
    });

    it('names the verify step when the identity provider changed', async () => {
      keycloak.getCoreIdentityProvider.mockResolvedValueOnce(idp()).mockResolvedValueOnce(idp(false));

      await createJob()();

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining("Step 'verify core identity provider' failed"),
        expect.anything(),
      );
    });
  });

  it('skips a run while the previous run is still in progress', async () => {
    let release: () => void;
    createKeycloak.mockReturnValue(new Promise((resolve) => (release = () => resolve(keycloak))));
    const job = createJob();
    const first = job();

    await job();
    release();
    await first;

    expect(createKeycloak).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'BROKER-SECRET-ROTATION: previous run is still in progress; skipping.',
      expect.anything(),
    );
  });

  it('schedules the job in Alberta time', () => {
    // Assert the rule passed to node-schedule; the computed next run depends on the runner's time zone data.
    const nodeSchedule = jest.requireActual<typeof import('node-schedule')>('node-schedule');
    const scheduleJob = jest.spyOn(nodeSchedule, 'scheduleJob');

    const job = scheduleCoreClientSecretRotationJob({
      logger,
      tenantRepository,
      createKeycloak,
      maxAgeDays,
      cron: '0 5 * * *',
    });
    job.cancel();
    const [scheduleArgs] = scheduleJob.mock.calls;
    scheduleJob.mockRestore();

    expect(scheduleArgs).toEqual([{ rule: '0 5 * * *', tz: 'America/Edmonton' }, expect.any(Function)]);
    expect(logger.info).toHaveBeenCalledWith(
      'BROKER-SECRET-ROTATION: scheduled job 0 5 * * * (America/Edmonton) for all active realms.',
      expect.anything(),
    );
  });

  it('rejects an invalid cron expression', () => {
    expect(() =>
      scheduleCoreClientSecretRotationJob({
        logger,
        tenantRepository,
        createKeycloak,
        maxAgeDays,
        cron: 'not a cron',
      }),
    ).toThrow('Invalid broker secret rotation schedule');
  });
});
