import * as schedule from 'node-schedule';
import type { Logger } from 'winston';
import { DEFAULT_RULES, mergeRules } from '../rules';
import type { RealmScan } from '../traversal';
import { scanRealm } from '../traversal';
import {
  createRealmPermissionsMonitorJob,
  reportDate,
  scheduleRealmPermissionsMonitorJob,
} from './realmPermissionsMonitor';

jest.mock('../traversal', () => ({ scanRealm: jest.fn() }));
jest.mock('node-schedule', () => ({ scheduleJob: jest.fn() }));

describe('realm permissions monitor job', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
  const scanRealmMock = scanRealm as jest.Mock;
  const scheduleJob = schedule.scheduleJob as jest.Mock;
  const tenantRepository = { find: jest.fn() };
  const fileService = { typeExists: jest.fn(), upload: jest.fn() };
  const createReader = jest.fn();
  const startedAt = new Date('2026-12-31T07:00:00.000Z');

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
      return [{ realm: 'acme' }, { realm: 'beta' }];
    });
    createReader.mockImplementation(async (realm) => ({ realm }));
    scanRealmMock.mockImplementation(async (_reader, realm) => scan(realm));
    fileService.typeExists.mockResolvedValue(true);
    fileService.upload.mockResolvedValue({ urn: 'urn', id: 'file', filename: 'file' });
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
    expect(messages('info')).toContain('REALM-PERMISSIONS-MONITOR realm-excluded realm=beta');
  });

  it('logs a failing realm as an error and continues with the next', async () => {
    createReader.mockImplementation(async (realm) => {
      if (realm === 'acme') {
        throw new Error('invalid_scope');
      }
      return { realm };
    });

    await run();

    expect(messages('error')).toContain('REALM-PERMISSIONS-MONITOR realm-failed realm=acme reason=Error: invalid_scope');
    expect(scanRealmMock.mock.calls.map(([, realm]) => realm)).toEqual(['beta', 'core']);
    expect(messages('info').find((m) => m.includes('summary'))).toContain('failed=1');
  });

  it('logs an external user as an error with the user ID and email domain, never the email or username', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm) => scan(realm, realm === 'acme' ? { users: [externalAdmin] } : {}));

    await run();

    const [line] = messages('error').filter((m) => m.includes('user-external'));
    expect(line).toBe(
      'REALM-PERMISSIONS-MONITOR user-external realm=acme user=user-1 domain=gmail.com roles=manage-users via=direct',
    );
    expect(line).not.toContain('j.smith');
  });

  it('logs a truncated realm as a warning', async () => {
    scanRealmMock.mockImplementation(async (_reader, realm) =>
      scan(realm, realm === 'beta' ? { truncated: true, clientCount: 600, clientsScanned: 500 } : {}),
    );

    await run();

    expect(messages('warn')).toContain('REALM-PERMISSIONS-MONITOR realm-truncated realm=beta clients=600 scanned=500');
  });

  it('uploads a markdown and a JSON report to the report tenant, named for the run date', async () => {
    await run();

    expect(fileService.typeExists).toHaveBeenCalledWith(
      expect.objectContaining({ resource: '/tenants/platform-id' }),
      'realm-permissions-report',
    );
    expect(fileService.upload.mock.calls.map(([tenantId, type, recordId, filename]) => [
      `${tenantId}`,
      type,
      recordId,
      filename,
    ])).toEqual([
      [
        'urn:ads:platform:tenant-service:v2:/tenants/platform-id',
        'realm-permissions-report',
        'run-1',
        'realm-permissions-report-2026-12-31.md',
      ],
      [
        'urn:ads:platform:tenant-service:v2:/tenants/platform-id',
        'realm-permissions-report',
        'run-1',
        'realm-permissions-report-2026-12-31.json',
      ],
    ]);
  });

  it.each([
    ['the report tenant realm is not set', () => run(DEFAULT_RULES, ''), 'is not set'],
    ['no tenant has the report realm', () => run(DEFAULT_RULES, 'unknown-realm'), 'no tenant has realm unknown-realm'],
    [
      'the file type is missing',
      () => {
        fileService.typeExists.mockResolvedValue(false);
        return run();
      },
      'file type realm-permissions-report not found',
    ],
    [
      'the upload fails',
      () => {
        fileService.upload.mockRejectedValue(new Error('403'));
        return run();
      },
      'upload failed',
    ],
  ])('logs report-not-stored and completes the run when %s', async (_case, act, reason) => {
    await act();

    expect(messages('error').find((m) => m.includes('report-not-stored'))).toContain(reason);
    expect(messages('info').find((m) => m.includes('summary'))).toContain('stored=false');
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
      reportTenantRealm: '',
    });

    const first = job();
    await job();
    release();
    await first;

    expect(messages('warn')).toContain('REALM-PERMISSIONS-MONITOR Previous run is still in progress; skipping.');
  });

  it('names the report for the date in Alberta, not UTC', () => {
    // 22:00 or 23:00 on Dec 31 in Alberta, depending on the offset, while already Jan 1 in UTC.
    expect(reportDate(new Date('2027-01-01T05:00:00.000Z'))).toBe('2026-12-31');
  });

  describe('scheduleRealmPermissionsMonitorJob', () => {
    const props = {
      logger,
      tenantRepository,
      getRules: async () => DEFAULT_RULES,
      fileService,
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
