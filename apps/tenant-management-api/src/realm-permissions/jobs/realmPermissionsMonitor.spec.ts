import * as schedule from 'node-schedule';
import type { Logger } from 'winston';
import { DEFAULT_RULES, mergeRules } from '../rules';
import type { RealmScan } from '../traversal';
import { scanRealm } from '../traversal';
import {
  createRealmPermissionsMonitorJob,
  reportStamp,
  scheduleRealmPermissionsMonitorJob,
} from './realmPermissionsMonitor';

jest.mock('../traversal', () => ({ ...jest.requireActual('../traversal'), scanRealm: jest.fn() }));
jest.mock('node-schedule', () => ({ scheduleJob: jest.fn() }));

describe('realm permissions monitor job', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
  const scanRealmMock = scanRealm as jest.Mock;
  const scheduleJob = schedule.scheduleJob as jest.Mock;
  const tenantRepository = { find: jest.fn() };
  const fileService = { typeExists: jest.fn(), upload: jest.fn() };
  const createReader = jest.fn();
  const getFileServiceUrl = jest.fn();
  const startedAt = new Date('2026-07-01T06:00:00.000Z');

  const scan = (realm: string, overrides: Partial<RealmScan> = {}): RealmScan => ({
    realm,
    truncated: false,
    clientCount: 1,
    clientsScanned: 1,
    clients: {},
    defaultRole: { name: `default-roles-${realm}`, paths: {} },
    users: [],
    groups: [],
    composites: [],
    ...overrides,
  });
  const externalAdmin = {
    id: 'user-1',
    username: 'j.smith@gmail.com',
    email: 'j.smith@gmail.com',
    enabled: true,
    grants: [{ via: 'direct', reaches: ['manage-users'] }],
  };

  const run = (rules = DEFAULT_RULES, reportTenantRealm = 'platform-realm') =>
    createRealmPermissionsMonitorJob({
      logger,
      tenantRepository,
      createReader,
      getRules: async () => rules,
      fileService,
      getFileServiceUrl,
      reportTenantRealm,
      now: () => startedAt,
      createRunId: () => 'run-1',
    })();

  const messages = (level: 'info' | 'warn' | 'error' | 'debug') =>
    (logger[level] as jest.Mock).mock.calls.map(([message]) => message as string);

  beforeEach(() => {
    jest.resetAllMocks();
    tenantRepository.find.mockImplementation(async (criteria) => {
      if (criteria?.realmEquals) {
        return criteria.realmEquals === 'platform-realm' ? [{ id: 'platform-id', realm: 'platform-realm' }] : [];
      }
      return [
        { realm: 'acme', name: 'Acme Corp' },
        { realm: 'beta', name: 'Beta' },
      ];
    });
    createReader.mockImplementation(async (realm) => ({ realm }));
    scanRealmMock.mockImplementation(async (_reader, realm) => scan(realm));
    fileService.typeExists.mockResolvedValue(true);
    getFileServiceUrl.mockResolvedValue(new URL('https://file-service.test/'));
    fileService.upload.mockImplementation(async (_tenantId, _type, _recordId, filename) => ({
      urn: `urn:ads:platform:file-service:v1:/files/id-${filename}`,
      id: `id-${filename}`,
      filename,
    }));
  });

  it('checks the active tenant realms and core, signing in once per realm', async () => {
    await run();

    expect(tenantRepository.find).toHaveBeenCalledWith({ statusEquals: 'active' });
    expect(createReader.mock.calls.map(([realm]) => realm)).toEqual(['acme', 'beta', 'core']);
  });

  it('never checks the master realm', async () => {
    tenantRepository.find.mockResolvedValueOnce([{ realm: 'master' }, { realm: 'acme' }]);

    await run();

    expect(createReader.mock.calls.map(([realm]) => realm)).toEqual(['acme', 'core']);
  });

  it('skips excluded realms and logs them', async () => {
    await run(mergeRules(DEFAULT_RULES, { excludedRealms: ['beta'] }));

    expect(createReader).not.toHaveBeenCalledWith('beta');
    expect(messages('info')).toContain('REALM-PERMISSIONS-MONITOR realm-excluded runId=run-1 realm=beta tenant="Beta"');
  });

  it('logs a failing realm as an error and continues with the next', async () => {
    createReader.mockImplementation(async (realm) => {
      if (realm === 'acme') {
        throw new Error('invalid_scope');
      }
      return { realm };
    });

    await run();

    expect(messages('error')).toContain(
      'REALM-PERMISSIONS-MONITOR realm-failed runId=run-1 realm=acme tenant="Acme Corp" step=sign-in reason=Error: invalid_scope',
    );
    expect(scanRealmMock.mock.calls.map(([, realm]) => realm)).toEqual(['beta', 'core']);
    expect(messages('info').find((m) => m.includes('run-completed'))).toContain('failed=1');
  });

  it('logs the start of the run, each step of a realm and its completion, in order', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm, { onStep }) => {
      onStep('list-clients', 'clients=7 candidates=1 scanned=1 truncated=false');
      onStep('list-roles', 'roles=20');
      onStep('read-default-role', `role=default-roles-${realm} reaches=0`);
      onStep('resolve-roles', 'held=3 composites=0');
      onStep('read-holders', 'users=1 groups=0');
      return scan(realm);
    });

    await run();

    const lines = messages('info');
    expect(lines.slice(0, 3)).toEqual([
      'REALM-PERMISSIONS-MONITOR run-started runId=run-1 at=2026-07-01T06:00:00.000Z',
      'REALM-PERMISSIONS-MONITOR run-step runId=run-1 step=read-rules excludedRealms=0 allowedEmailDomains=gov.ab.ca ' +
        'allowedServiceAccounts=1',
      'REALM-PERMISSIONS-MONITOR run-step runId=run-1 step=list-tenants activeTenants=2 realms=3 excluded=0',
    ]);
    const acme = lines.filter((m) => m.includes('realm=acme'));
    expect(acme).toEqual([
      'REALM-PERMISSIONS-MONITOR realm-started runId=run-1 realm=acme tenant="Acme Corp" position=1/3',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=sign-in',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=list-clients clients=7 candidates=1 scanned=1 truncated=false',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=list-roles roles=20',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=read-default-role role=default-roles-acme reaches=0',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=resolve-roles held=3 composites=0',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=read-holders users=1 groups=0',
      'REALM-PERMISSIONS-MONITOR realm-step runId=run-1 realm=acme tenant="Acme Corp" step=evaluate',
      'REALM-PERMISSIONS-MONITOR realm-completed runId=run-1 realm=acme tenant="Acme Corp" status=ok error=0 warn=0 info=0 durationMs=0',
    ]);
    expect(lines).toContain('REALM-PERMISSIONS-MONITOR run-step runId=run-1 step=check-realms checked=3 failed=0');
    expect(lines.at(-1)).toMatch(/^REALM-PERMISSIONS-MONITOR run-completed runId=run-1 realms=3 .*stored=true/);
  });

  it('names the step a realm failed in', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm, { onStep }) => {
      onStep('list-clients', 'clients=7');
      if (realm === 'acme') {
        throw new Error('403 Forbidden');
      }
      return scan(realm);
    });

    await run();

    expect(messages('error')).toEqual([
      'REALM-PERMISSIONS-MONITOR realm-failed runId=run-1 realm=acme tenant="Acme Corp" step=list-roles reason=Error: 403 Forbidden',
    ]);
  });

  it('logs a run failure with the run ID and the step it stopped in', async () => {
    tenantRepository.find.mockRejectedValue(new Error('database down'));

    await run();

    expect(messages('error')).toEqual([
      'REALM-PERMISSIONS-MONITOR run-failed runId=run-1 step=list-tenants reason=Error: database down',
    ]);
  });

  it('logs an external user as an error with the user ID and email domain, never the email or username', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm) =>
      scan(realm, realm === 'acme' ? { users: [externalAdmin] } : {}),
    );

    await run();

    const [line] = messages('error').filter((m) => m.includes('user-external'));
    expect(line).toBe(
      'REALM-PERMISSIONS-MONITOR user-external runId=run-1 realm=acme tenant="Acme Corp" user=user-1 domain=gmail.com roles=manage-users via=direct',
    );
    expect(line).not.toContain('j.smith');
  });

  it('logs a truncated realm as a warning', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm) =>
      scan(realm, realm === 'beta' ? { truncated: true, clientCount: 600, clientsScanned: 500 } : {}),
    );

    await run();

    expect(messages('warn')).toContain(
      'REALM-PERMISSIONS-MONITOR realm-truncated runId=run-1 realm=beta tenant="Beta" clients=600 scanned=500',
    );
  });

  it('uploads a markdown and a JSON report to the report tenant, named for the run date', async () => {
    await run();

    expect(fileService.typeExists).toHaveBeenCalledWith(
      expect.objectContaining({ resource: '/tenants/platform-id' }),
      'realm-permissions-report',
    );
    expect(
      fileService.upload.mock.calls.map(([tenantId, type, recordId, filename]) => [
        `${tenantId}`,
        type,
        recordId,
        filename,
      ]),
    ).toEqual([
      [
        'urn:ads:platform:tenant-service:v2:/tenants/platform-id',
        'realm-permissions-report',
        'run-1',
        'realm-permissions-report-2026-07-01-0000.md',
      ],
      [
        'urn:ads:platform:tenant-service:v2:/tenants/platform-id',
        'realm-permissions-report',
        'run-1',
        'realm-permissions-report-2026-07-01-0000.json',
      ],
    ]);
  });

  it.each([
    [
      'the report tenant realm is not set',
      () => run(DEFAULT_RULES, ''),
      'step=find-report-tenant uploaded=(none) reason=REALM_',
    ],
    [
      'no tenant has the report realm',
      () => run(DEFAULT_RULES, 'unknown-realm'),
      'step=find-report-tenant uploaded=(none) reason=no tenant has realm unknown-realm',
    ],
    [
      'the file type is missing',
      () => {
        fileService.typeExists.mockResolvedValue(false);
        return run();
      },
      'step=check-file-type uploaded=(none) reason=file type realm-permissions-report not found or not readable in tenant platform-id at https://file-service.test/',
    ],
    [
      'the upload fails',
      () => {
        fileService.upload.mockRejectedValue(new Error('403'));
        return run();
      },
      'step=upload-md uploaded=(none) reason=Error: 403',
    ],
  ])('logs report-not-stored and completes the run when %s', async (_case, act, reason) => {
    await act();

    expect(messages('error').find((m) => m.includes('report-not-stored'))).toContain(reason);
    expect(messages('info').find((m) => m.includes('run-completed'))).toContain('stored=false');
  });

  it('logs where the report was written: the file service, tenant, file type and each file', async () => {
    await run();

    const lines = messages('info').filter((m) => m.includes('report-'));
    expect(lines).toEqual([
      'REALM-PERMISSIONS-MONITOR report-step runId=run-1 step=find-report-tenant tenant=platform-id tenantName="" ' +
        'realm=platform-realm',
      'REALM-PERMISSIONS-MONITOR report-step runId=run-1 step=resolve-file-service fileService=https://file-service.test/',
      'REALM-PERMISSIONS-MONITOR report-step runId=run-1 step=check-file-type fileType=realm-permissions-report ' +
        'tenant=platform-id',
      expect.stringMatching(
        /^REALM-PERMISSIONS-MONITOR report-step runId=run-1 step=upload-md fileService=https:\/\/file-service\.test\/ tenant=platform-id fileType=realm-permissions-report filename=realm-permissions-report-2026-07-01-0000\.md fileId=id-realm-permissions-report-2026-07-01-0000\.md urn=urn:ads:platform:file-service:v1:\/files\/id-realm-permissions-report-2026-07-01-0000\.md bytes=\d+$/,
      ),
      expect.stringContaining('step=upload-json'),
      'REALM-PERMISSIONS-MONITOR report-stored runId=run-1 fileService=https://file-service.test/ tenant=platform-id ' +
        'files=realm-permissions-report-2026-07-01-0000.md,realm-permissions-report-2026-07-01-0000.json',
    ]);
  });

  it('logs which files were stored when a later upload fails', async () => {
    fileService.upload
      .mockResolvedValueOnce({ urn: 'urn:md', id: 'md', filename: 'x.md' })
      .mockRejectedValueOnce(new Error('timeout'));

    await run();

    expect(messages('error')).toEqual([
      'REALM-PERMISSIONS-MONITOR report-not-stored runId=run-1 step=upload-json ' +
        'uploaded=realm-permissions-report-2026-07-01-0000.md reason=Error: timeout',
    ]);
  });

  it('logs a file service that cannot be found in the directory', async () => {
    getFileServiceUrl.mockRejectedValue(new Error('directory unavailable'));

    await run();

    expect(messages('error')).toEqual([
      'REALM-PERMISSIONS-MONITOR report-not-stored runId=run-1 step=resolve-file-service uploaded=(none) ' +
        'reason=Error: directory unavailable',
    ]);
    expect(fileService.upload).not.toHaveBeenCalled();
  });

  it('never rejects, even when logging fails', async () => {
    (logger.info as jest.Mock).mockImplementation(() => {
      throw new Error('log transport down');
    });
    (logger.error as jest.Mock).mockImplementation(() => {
      throw new Error('log transport down');
    });

    await expect(run()).resolves.toBeUndefined();
  });

  it('skips a run while the previous one is still in progress', async () => {
    let release: () => void;
    tenantRepository.find.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve([]);
        }),
    );
    const job = createRealmPermissionsMonitorJob({
      logger,
      tenantRepository,
      createReader,
      getRules: async () => DEFAULT_RULES,
      fileService,
      getFileServiceUrl,
      reportTenantRealm: '',
    });

    const first = job();
    await job();
    release();
    await first;

    expect(messages('warn')).toEqual([
      expect.stringMatching(
        /^REALM-PERMISSIONS-MONITOR run-skipped runningRunId=\S+ runningStep=read-rules reason=previous run is still in progress$/,
      ),
    ]);
  });

  it('names the report for the date and time in Alberta, not UTC', () => {
    // 22:30 on Jul 1 in Alberta (UTC-6), while already Jul 2 in UTC. Summer times are UTC-6 under both the old
    // Alberta rules and the newer time zone data, so the test doesn't depend on the Node version's tzdata.
    expect(reportStamp(new Date('2026-07-02T04:30:00.000Z'))).toBe('2026-07-01-2230');
    expect(reportStamp(new Date('2026-07-01T06:15:00.000Z'))).toBe('2026-07-01-0015');
  });

  describe('scheduleRealmPermissionsMonitorJob', () => {
    const props = {
      logger,
      tenantRepository,
      getRules: async () => DEFAULT_RULES,
      fileService,
      getFileServiceUrl,
      reportTenantRealm: 'platform-realm',
      cron: '0 0 * * *',
      keycloak: { rootUrl: 'https://access.test', clientId: 'monitor', clientSecret: 'secret', scopePrefix: 'rpm-' },
    };

    it('schedules the job in the America/Edmonton time zone', () => {
      scheduleJob.mockReturnValueOnce({});

      scheduleRealmPermissionsMonitorJob(props);

      expect(scheduleJob).toHaveBeenCalledWith({ rule: '0 0 * * *', tz: 'America/Edmonton' }, expect.any(Function));
    });

    it('throws on an invalid schedule', () => {
      scheduleJob.mockReturnValueOnce(null);

      expect(() => scheduleRealmPermissionsMonitorJob({ ...props, cron: 'not a cron' })).toThrow(
        'Invalid realm permissions monitor schedule: not a cron',
      );
    });

    it('does not schedule the job when the monitor client has no secret', () => {
      const job = scheduleRealmPermissionsMonitorJob({ ...props, keycloak: { ...props.keycloak, clientSecret: '' } });

      expect(job).toBeNull();
      expect(scheduleJob).not.toHaveBeenCalled();
      expect(messages('warn')[0]).toContain('REALM_PERMISSIONS_MONITOR_CLIENT_SECRET is not set');
    });
  });
});
