import { AdspId } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { RedisClient } from 'redis';
import { Logger } from 'winston';
import { Grant, GrantStore } from './grants';
import { EDIT, GrafanaAdminClient, GrafanaPermission, VIEW } from './grafana';
import {
  createTenantGrafanaLifecycle,
  createTenantLookup,
  RECONCILE_LOCK_KEY,
  scheduleReconcile,
  TenantInfo,
  TenantLookup,
} from './lifecycle';

// Tenant Grafana in memory: teams and members, folders with permissions, and dashboards with their own permissions.
function fakeGrafana() {
  let nextId = 100;
  const users = new Map<string, number>();
  const teams = new Map<number, { name: string; members: Set<number> }>();
  // A new folder gets Grafana's default role permissions.
  const folders = new Map<string, { title: string; permissions: GrafanaPermission[] }>();
  const dashboards = new Map<string, { folderUid: string; permissions: GrafanaPermission[] }>();
  const loginOf = (userId: number) => [...users].find(([, id]) => id === userId)?.[0];
  const userOf = (login: string) => {
    if (!users.has(login)) {
      users.set(login, nextId++);
    }
    return { id: users.get(login), login };
  };

  const client: jest.Mocked<GrafanaAdminClient> = {
    userOf: jest.fn(async (login, _name) => userOf(login)),
    teamsOf: jest.fn(async (login, _name) =>
      [...teams].filter(([, t]) => t.members.has(userOf(login).id)).map(([id, t]) => ({ id, name: t.name })),
    ),
    findTeam: jest.fn(async (name) => {
      const found = [...teams].find(([, t]) => t.name === name);
      return found ? { id: found[0], name } : undefined;
    }),
    searchTeams: jest.fn(async (query) =>
      [...teams].filter(([, t]) => t.name.includes(query)).map(([id, t]) => ({ id, name: t.name })),
    ),
    createTeam: jest.fn(async (name) => {
      const id = nextId++;
      teams.set(id, { name, members: new Set() });
      return id;
    }),
    deleteTeam: jest.fn(async (id) => void teams.delete(id)),
    teamMembers: jest.fn(async (id) =>
      [...teams.get(id).members].map((userId) => ({ userId, login: loginOf(userId) })),
    ),
    addTeamMember: jest.fn(async (id, userId) => void teams.get(id).members.add(userId)),
    removeTeamMember: jest.fn(async (id, userId) => void teams.get(id)?.members.delete(userId)),
    getFolder: jest.fn(async (uid) => (folders.has(uid) ? { uid, title: folders.get(uid).title } : undefined)),
    createFolder: jest.fn(async (uid, title) => {
      folders.set(uid, {
        title,
        permissions: [
          { role: 'Viewer', permission: VIEW },
          { role: 'Editor', permission: EDIT },
        ],
      });
    }),
    renameFolder: jest.fn(async (uid, title) => void (folders.get(uid).title = title)),
    deleteFolder: jest.fn(async (uid) => {
      folders.delete(uid);
      for (const [dashboard, { folderUid }] of dashboards) {
        if (folderUid === uid) dashboards.delete(dashboard);
      }
    }),
    folderPermissions: jest.fn(async (uid) => folders.get(uid).permissions),
    setFolderPermissions: jest.fn(async (uid, items) => void (folders.get(uid).permissions = items)),
    dashboardsIn: jest.fn(async (uid) => [...dashboards].filter(([, d]) => d.folderUid === uid).map(([id]) => id)),
    dashboardPermissions: jest.fn(async (uid) => [
      ...folders.get(dashboards.get(uid).folderUid).permissions.map((p) => ({ ...p, inherited: true })),
      ...dashboards.get(uid).permissions,
    ]),
    setDashboardPermissions: jest.fn(async (uid, items) => void (dashboards.get(uid).permissions = items)),
  };

  return {
    client,
    teams,
    folders,
    dashboards,
    // A dashboard saved by a user, who gets Admin on it, as Grafana does for a creator.
    save: (uid: string, folderUid: string, login: string) =>
      dashboards.set(uid, { folderUid, permissions: [{ userId: userOf(login).id, permission: 4 }] }),
    memberLogins: (teamName: string) =>
      [...([...teams.values()].find((t) => t.name === teamName)?.members ?? [])].map(loginOf).sort(),
  };
}

const grant = (tenantId: string, name: string): Grant => ({
  tenantId,
  name,
  realm: tenantId,
  checkedAt: 0,
  expiresAt: Date.now() + 600000,
});

describe('tenant Grafana lifecycle', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const acme: TenantInfo = { tenantId: 'a1', name: 'Acme' };
  const bravo: TenantInfo = { tenantId: 'b2', name: 'Bravo' };
  let grafana: ReturnType<typeof fakeGrafana>;
  let grants: Map<string, Grant[]>;
  let tenants: jest.Mocked<TenantLookup>;

  beforeEach(() => {
    jest.clearAllMocks();
    grafana = fakeGrafana();
    grants = new Map();
    tenants = {
      activeTenants: jest.fn().mockResolvedValue([acme, bravo]),
      exists: jest.fn().mockResolvedValue(true),
    };
  });

  const grantStore: GrantStore = {
    save: jest.fn(),
    find: jest.fn(async (login) => grants.get(login) ?? []),
    remove: jest.fn(),
  };
  const lifecycle = () =>
    createTenantGrafanaLifecycle({
      logger: loggerMock,
      grafana: grafana.client,
      grantStore,
      tenants,
      gatewayUrl: 'https://metrics.example/',
      adminLogin: 'adsp:gateway',
    });
  const ann = { sub: 'ann', login: 'core:ann', name: 'Ann' };

  describe('ensureTenant', () => {
    it('creates the team and a folder only that team can see and edit, and returns the folder link', async () => {
      const { teamId, folderUrl } = await lifecycle().ensureTenant(acme);

      expect(grafana.teams.get(teamId).name).toBe('tenant-a1');
      expect(grafana.folders.get('tenant-a1')).toEqual({ title: 'Acme', permissions: [{ teamId, permission: EDIT }] });
      expect(folderUrl).toBe('https://metrics.example/dashboards/f/tenant-a1/');
    });

    it('changes nothing for a tenant that is set up, and follows a rename', async () => {
      const subject = lifecycle();
      await subject.ensureTenant(acme);
      jest.clearAllMocks();

      await subject.ensureTenant(acme);
      expect(grafana.client.createTeam).not.toHaveBeenCalled();
      expect(grafana.client.createFolder).not.toHaveBeenCalled();
      expect(grafana.client.setFolderPermissions).not.toHaveBeenCalled();

      await subject.ensureTenant({ tenantId: 'a1', name: 'Acme Corp' });
      expect(grafana.folders.get('tenant-a1').title).toBe('Acme Corp');
    });

    it('uses the team another replica created first', async () => {
      grafana.client.findTeam.mockResolvedValueOnce(undefined);
      grafana.client.createTeam.mockImplementationOnce(async () => {
        grafana.teams.set(7, { name: 'tenant-a1', members: new Set() });
        throw new Error('Team name taken');
      });

      expect((await lifecycle().ensureTenant(acme)).teamId).toBe(7);
    });
  });

  describe('syncUser', () => {
    it("puts the user on their granted tenants' teams, setting up a tenant not reconciled yet", async () => {
      await lifecycle().syncUser(ann, [grant('a1', 'Acme'), grant('b2', 'Bravo')]);

      expect(grafana.memberLogins('tenant-a1')).toEqual(['core:ann']);
      expect(grafana.memberLogins('tenant-b2')).toEqual(['core:ann']);
      expect(grafana.folders.has('tenant-b2')).toBe(true);
    });

    it('takes the user off a team they lost, with their own permissions on dashboards in that folder', async () => {
      const subject = lifecycle();
      await subject.syncUser(ann, [grant('a1', 'Acme'), grant('b2', 'Bravo')]);
      grafana.save('copy', 'tenant-a1', 'core:ann');
      grafana.save('other', 'tenant-a1', 'core:bob');

      await subject.syncUser(ann, [grant('b2', 'Bravo')]);

      expect(grafana.memberLogins('tenant-a1')).toEqual([]);
      expect(grafana.memberLogins('tenant-b2')).toEqual(['core:ann']);
      expect(grafana.dashboards.get('copy').permissions).toEqual([]);
      // Another user's permission is left for the reconcile.
      expect(grafana.dashboards.get('other').permissions).toHaveLength(1);
    });

    it('leaves teams that are not tenant teams alone', async () => {
      const teamId = await grafana.client.createTeam('platform-staff');
      await grafana.client.addTeamMember(teamId, (await grafana.client.userOf('core:ann', 'Ann')).id);

      await lifecycle().syncUser(ann, []);

      expect(grafana.memberLogins('platform-staff')).toEqual(['core:ann']);
    });
  });

  describe('reconcile', () => {
    it('sets up every active tenant before anyone signs in', async () => {
      const result = await lifecycle().reconcile();

      expect(result.tenants).toBe(2);
      expect([...grafana.folders.keys()].sort()).toEqual(['tenant-a1', 'tenant-b2']);
    });

    it('removes the team and folder of a tenant tenant service no longer has, and keeps an archived one', async () => {
      const subject = lifecycle();
      await subject.reconcile();
      tenants.activeTenants.mockResolvedValue([acme]);
      // b2 was purged.
      tenants.exists.mockResolvedValueOnce(false);

      expect((await subject.reconcile()).removedTenants).toBe(1);
      expect(grafana.folders.has('tenant-b2')).toBe(false);
      expect(grafana.memberLogins('tenant-b2')).toEqual([]);
      expect(tenants.exists).toHaveBeenCalledWith('b2');

      // Archived: tenant service still has it.
      await subject.ensureTenant(bravo);
      tenants.exists.mockResolvedValueOnce(true);
      expect((await subject.reconcile()).removedTenants).toBe(0);
      expect(grafana.folders.has('tenant-b2')).toBe(true);
    });

    it("removes nothing when it can't tell whether a tenant was deleted, or can't read the tenants", async () => {
      const subject = lifecycle();
      await subject.reconcile();
      tenants.activeTenants.mockResolvedValue([]);
      tenants.exists.mockResolvedValue(undefined);

      expect((await subject.reconcile()).removedTenants).toBe(0);
      // A failed address or token lookup, even a 404 from Keycloak, is logged and the next run tries again.
      tenants.exists.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
      expect((await subject.reconcile()).removedTenants).toBe(0);
      expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('Not Found'), expect.anything());
      tenants.activeTenants.mockRejectedValue(new Error('tenant service unavailable'));
      await expect(subject.reconcile()).rejects.toThrow('tenant service unavailable');

      expect([...grafana.folders.keys()].sort()).toEqual(['tenant-a1', 'tenant-b2']);
    });

    it("removes members whose grants don't include the tenant any more, but not the gateway itself", async () => {
      const subject = lifecycle();
      await subject.syncUser(ann, [grant('a1', 'Acme')]);
      await subject.syncUser({ sub: 'bob', login: 'core:bob', name: 'Bob' }, [grant('a1', 'Acme')]);
      const { teamId } = await subject.ensureTenant(acme);
      await grafana.client.addTeamMember(teamId, (await grafana.client.userOf('adsp:gateway', 'Gateway')).id);
      grafana.save('ann-copy', 'tenant-a1', 'core:ann');
      // Ann's role was removed (or her grants expired); Bob still has his.
      grants.set('core:bob', [grant('a1', 'Acme')]);

      expect((await subject.reconcile()).removedMembers).toBe(1);
      expect(grafana.memberLogins('tenant-a1')).toEqual(['adsp:gateway', 'core:bob']);
      expect(grafana.dashboards.get('ann-copy').permissions).toEqual([]);
    });

    it("removes creators' own permissions from dashboards in tenant folders, keeping team and role ones (F3)", async () => {
      const subject = lifecycle();
      await subject.reconcile();
      grafana.save('copy', 'tenant-a1', 'core:bob');
      grafana.dashboards
        .get('copy')
        .permissions.push({ teamId: 55, permission: VIEW }, { role: 'Editor', permission: VIEW });
      grants.set('core:bob', [grant('a1', 'Acme')]);

      expect((await subject.reconcile()).strippedDashboards).toBe(1);
      expect(grafana.dashboards.get('copy').permissions).toEqual([
        { teamId: 55, permission: VIEW },
        { role: 'Editor', permission: VIEW },
      ]);
      expect((await subject.reconcile()).strippedDashboards).toBe(0);
    });

    it('carries on with the other tenants when one fails', async () => {
      grafana.client.createFolder.mockRejectedValueOnce(new Error('Grafana error'));

      expect((await lifecycle().reconcile()).tenants).toBe(1);
      expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('Acme'), expect.anything());
    });
  });

  describe('scheduleReconcile', () => {
    const redis = (reply: string | null) =>
      ({
        set: jest.fn((...args) => args[args.length - 1](null, reply)),
      }) as unknown as RedisClient & { set: jest.Mock };
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('reconciles on the replica that takes the lock for the interval', async () => {
      const redisClient = redis('OK');
      const reconcile = jest
        .fn()
        .mockResolvedValue({ tenants: 2, removedTenants: 0, removedMembers: 0, strippedDashboards: 0 });

      const stop = scheduleReconcile({
        logger: loggerMock,
        lifecycle: { reconcile } as never,
        redisClient,
        intervalMs: 300000,
        owner: 'pod-1',
      });
      await flush();
      stop();

      expect(redisClient.set).toHaveBeenCalledWith(
        RECONCILE_LOCK_KEY,
        'pod-1',
        'PX',
        300000,
        'NX',
        expect.any(Function),
      );
      expect(reconcile).toHaveBeenCalledTimes(1);
    });

    it('skips when another replica holds the lock, and logs a failed reconcile', async () => {
      const reconcile = jest.fn();
      const stopSkipped = scheduleReconcile({
        logger: loggerMock,
        lifecycle: { reconcile } as never,
        redisClient: redis(null),
        intervalMs: 300000,
        owner: 'pod-2',
      });
      await flush();
      stopSkipped();
      expect(reconcile).not.toHaveBeenCalled();

      const failing = jest.fn().mockRejectedValue(new Error('Grafana unavailable'));
      const stop = scheduleReconcile({
        logger: loggerMock,
        lifecycle: { reconcile: failing } as never,
        redisClient: redis('OK'),
        intervalMs: 300000,
        owner: 'pod-1',
      });
      await flush();
      stop();
      expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining('Grafana unavailable'), expect.anything());
    });
  });
});

describe('tenant lookup', () => {
  const directory = { getServiceUrl: jest.fn().mockResolvedValue(new URL('http://tenant-service/tenant/v2')) };
  const tokenProvider = { getAccessToken: jest.fn().mockResolvedValue('service-token') };
  let mock: InstanceType<typeof MockAdapter>;

  beforeEach(() => {
    mock = new MockAdapter(axios);
  });

  afterEach(() => mock.restore());

  const lookup = (tenantService = { getTenants: jest.fn() }) =>
    createTenantLookup({ tenantService, directory, tokenProvider } as never);

  it('lists active tenants by their bare ID', async () => {
    const getTenants = jest
      .fn()
      .mockResolvedValue([
        { id: AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/61b246f3b81f800011c1478e'), name: 'Platform' },
      ]);

    expect(await lookup({ getTenants }).activeTenants()).toEqual([
      { tenantId: '61b246f3b81f800011c1478e', name: 'Platform' },
    ]);
  });

  it('tells a purged tenant (404) from one tenant service still has, or an answer it cannot read', async () => {
    mock.onGet('http://tenant-service/tenant/v2/tenants/a1').reply(200, { id: 'a1', status: 'archived' });
    mock.onGet('http://tenant-service/tenant/v2/tenants/b2').reply(404);
    mock.onGet('http://tenant-service/tenant/v2/tenants/c3').reply(503);

    expect(await lookup().exists('a1')).toBe(true);
    expect(await lookup().exists('b2')).toBe(false);
    expect(await lookup().exists('c3')).toBeUndefined();
    expect(mock.history.get[0].headers.Authorization).toBe('Bearer service-token');
  });

  it("doesn't take a 404 from the token or directory lookup for a purged tenant", async () => {
    const notFound = Object.assign(new Error('Request failed with status code 404'), { response: { status: 404 } });
    tokenProvider.getAccessToken.mockRejectedValueOnce(notFound);
    await expect(lookup().exists('a1')).rejects.toBe(notFound);
    directory.getServiceUrl.mockRejectedValueOnce(notFound);
    await expect(lookup().exists('a1')).rejects.toBe(notFound);

    expect(mock.history.get).toHaveLength(0);
  });
});
