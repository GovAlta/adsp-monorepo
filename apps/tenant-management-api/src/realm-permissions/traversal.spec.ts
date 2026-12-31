import type { KcClient, KcGroup, KcRole, KcUser, RealmReader } from './keycloak.types';
import { scanRealm, SCAN_STEPS } from './traversal';

describe('scanRealm', () => {
  const RM = 'rm-uuid';
  const APP = 'app-uuid';
  const ACCOUNT = 'account-uuid';
  const realmRole = (id: string, composite = false): KcRole => ({ id, name: id, composite, clientRole: false });
  const clientRole = (id: string, name: string, clientUuid: string, composite = false): KcRole => ({
    id,
    name,
    composite,
    clientRole: true,
    containerId: clientUuid,
  });
  const kcUser = (id: string): KcUser => ({ id, username: id, email: `${id}@gov.ab.ca`, enabled: true });
  const group = (id: string, path: string): KcGroup => ({ id, name: path.split('/').pop(), path });

  interface Model {
    clients: KcClient[];
    realmRoles: KcRole[];
    clientRoles: Record<string, KcRole[]>;
    composites: Record<string, KcRole[]>;
    roleUsers: Record<string, KcUser[]>;
    roleGroups: Record<string, KcGroup[]>;
    children: Record<string, KcGroup[]>;
    members: Record<string, KcUser[]>;
  }

  const manageUsers = clientRole('manage-users', 'manage-users', RM);
  const viewUsers = clientRole('view-users', 'view-users', RM, true);
  const queryUsers = clientRole('query-users', 'query-users', RM);
  const realmAdmin = clientRole('realm-admin', 'realm-admin', RM, true);

  const baseModel = (): Model => ({
    clients: [
      { id: RM, clientId: 'realm-management' },
      { id: APP, clientId: 'my-app' },
      { id: ACCOUNT, clientId: 'account' },
    ],
    realmRoles: [realmRole('default-roles-acme', true), realmRole('offline_access')],
    clientRoles: { [RM]: [manageUsers, viewUsers, queryUsers, realmAdmin], [APP]: [], [ACCOUNT]: [] },
    composites: {
      'view-users': [queryUsers],
      'realm-admin': [manageUsers, viewUsers, queryUsers],
      'default-roles-acme': [realmRole('offline_access')],
    },
    roleUsers: {},
    roleGroups: {},
    children: {},
    members: {},
  });

  const fakeReader = (model: Model): jest.Mocked<RealmReader> => {
    const roleId = (roles: KcRole[], name: string) => roles.find((role) => role.name === name)?.id;
    return {
      getDefaultRole: jest.fn().mockResolvedValue({ id: 'default-roles-acme', name: 'default-roles-acme' }),
      listClients: jest.fn().mockResolvedValue(model.clients),
      listRealmRoles: jest.fn().mockResolvedValue(model.realmRoles),
      listClientRoles: jest.fn(async (uuid) => model.clientRoles[uuid] ?? []),
      getComposites: jest.fn(async (id) => model.composites[id] ?? []),
      listRealmRoleUsers: jest.fn(async (name) => model.roleUsers[roleId(model.realmRoles, name)] ?? []),
      listRealmRoleGroups: jest.fn(async (name) => model.roleGroups[roleId(model.realmRoles, name)] ?? []),
      listClientRoleUsers: jest.fn(async (uuid, name) => model.roleUsers[roleId(model.clientRoles[uuid], name)] ?? []),
      listClientRoleGroups: jest.fn(
        async (uuid, name) => model.roleGroups[roleId(model.clientRoles[uuid], name)] ?? [],
      ),
      listSubGroups: jest.fn(async (id) => model.children[id] ?? []),
      listGroupMembers: jest.fn(async (id) => model.members[id] ?? []),
    };
  };

  const options = {
    isMonitored: (role: string) => role !== 'ignored',
    builtInClients: ['realm-management', 'account'],
    maxClients: 500,
  };

  it('reports each step as it completes, in order, with its counts', async () => {
    const model = baseModel();
    model.roleUsers['manage-users'] = [kcUser('kim')];
    const onStep = jest.fn();

    await scanRealm(fakeReader(model), 'acme', { ...options, onStep });

    expect(onStep.mock.calls.map(([step]) => step)).toEqual([...SCAN_STEPS]);
    expect(onStep).toHaveBeenLastCalledWith('read-holders', 'users=1 groups=0');
  });

  it('finds a user who holds manage-users directly', async () => {
    const model = baseModel();
    model.roleUsers['manage-users'] = [kcUser('kim')];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    expect(scan.users).toEqual([
      expect.objectContaining({ id: 'kim', grants: [{ via: 'direct', reaches: ['manage-users'] }] }),
    ]);
  });

  it('keeps every role a user holds directly on the one direct route', async () => {
    const model = baseModel();
    model.roleUsers['manage-users'] = [kcUser('kim')];
    model.roleUsers['view-users'] = [kcUser('kim')];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    expect(scan.users).toHaveLength(1);
    expect(scan.users[0].grants).toHaveLength(1);
    expect(scan.users[0].grants[0].via).toBe('direct');
    expect([...scan.users[0].grants[0].reaches].sort()).toEqual(['manage-users', 'query-users', 'view-users']);
  });

  it('gives a realm-admin holder every management role it reaches, each once', async () => {
    const model = baseModel();
    model.roleUsers['realm-admin'] = [kcUser('admin')];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    const [admin] = scan.users;
    expect(admin.grants).toHaveLength(1);
    expect([...admin.grants[0].reaches].sort()).toEqual(['manage-users', 'query-users', 'realm-admin', 'view-users']);
  });

  it('finds members of a holder group and of its subgroups, with the route they inherit', async () => {
    const model = baseModel();
    model.roleGroups['manage-users'] = [group('support', '/support')];
    model.children.support = [group('tier1', '/support/tier1')];
    model.members.support = [kcUser('pat')];
    model.members.tier1 = [kcUser('lee')];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    expect(scan.users.find(({ id }) => id === 'pat').grants).toEqual([
      { via: 'group /support', reaches: ['manage-users'] },
    ]);
    expect(scan.users.find(({ id }) => id === 'lee').grants).toEqual([
      { via: 'group /support/tier1 (inherits /support)', reaches: ['manage-users'] },
    ]);
    expect(scan.groups).toEqual([
      {
        id: 'support',
        path: '/support',
        memberIds: ['pat'],
        grants: [{ via: 'group role mapping', reaches: ['manage-users'] }],
      },
      {
        id: 'tier1',
        path: '/support/tier1',
        memberIds: ['lee'],
        grants: [{ via: 'inherits /support', reaches: ['manage-users'] }],
      },
    ]);
  });

  it('follows a realm composite into a client composite that reaches manage-users', async () => {
    const model = baseModel();
    const opsAdmin = clientRole('ops-admin', 'ops-admin', APP, true);
    model.realmRoles.push(realmRole('ops', true));
    model.clientRoles[APP] = [opsAdmin];
    model.composites.ops = [opsAdmin];
    model.composites['ops-admin'] = [manageUsers];
    model.roleUsers.ops = [kcUser('jo')];
    model.roleGroups['ops-admin'] = [group('admins', '/admins')];
    model.members.admins = [kcUser('sam')];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    expect(scan.users.find(({ id }) => id === 'jo').grants).toEqual([
      { via: 'composite ops', reaches: ['manage-users'] },
    ]);
    expect(scan.users.find(({ id }) => id === 'sam').grants).toEqual([
      { via: 'group /admins → composite my-app/ops-admin', reaches: ['manage-users'] },
    ]);
    expect(scan.composites).toEqual(
      expect.arrayContaining([
        {
          name: 'ops',
          type: 'realm',
          client: undefined,
          paths: { 'manage-users': ['ops', 'my-app/ops-admin', 'realm-management/manage-users'] },
          holders: { users: 1, groups: 0 },
        },
        {
          name: 'ops-admin',
          type: 'client',
          client: 'my-app',
          paths: { 'manage-users': ['my-app/ops-admin', 'realm-management/manage-users'] },
          holders: { users: 0, groups: 1 },
        },
      ]),
    );
  });

  it('ends when composite roles form a cycle', async () => {
    const model = baseModel();
    model.realmRoles.push(realmRole('a', true), realmRole('b', true));
    model.composites.a = [realmRole('b', true)];
    model.composites.b = [realmRole('a', true), manageUsers];

    const scan = await scanRealm(fakeReader(model), 'acme', options);

    expect(scan.composites.find(({ name }) => name === 'a').paths).toEqual({
      'manage-users': ['a', 'b', 'realm-management/manage-users'],
    });
  });

  it('reports what the default role reaches without listing its users', async () => {
    const model = baseModel();
    model.realmRoles.push(realmRole('nested', true));
    model.composites['default-roles-acme'] = [realmRole('nested', true)];
    model.composites.nested = [manageUsers];
    const reader = fakeReader(model);

    const scan = await scanRealm(reader, 'acme', options);

    expect(scan.defaultRole).toEqual({
      name: 'default-roles-acme',
      paths: { 'manage-users': ['default-roles-acme', 'nested', 'realm-management/manage-users'] },
    });
    expect(reader.listRealmRoleUsers).not.toHaveBeenCalledWith('default-roles-acme');
  });

  it('skips built-in clients and caps the clients scanned, marking the realm truncated', async () => {
    const model = baseModel();
    model.clients.push({ id: 'second-uuid', clientId: 'second-app' });
    const reader = fakeReader(model);

    const scan = await scanRealm(reader, 'acme', { ...options, maxClients: 1 });

    expect(reader.listClientRoles).not.toHaveBeenCalledWith(ACCOUNT);
    expect(reader.listClientRoles).not.toHaveBeenCalledWith('second-uuid');
    expect(scan).toMatchObject({ truncated: true, clientCount: 2, clientsScanned: 1 });
  });

  it('does not look up holders of roles that reach only unmonitored roles', async () => {
    const model = baseModel();
    model.clientRoles[RM].push(clientRole('ignored', 'ignored', RM));
    const reader = fakeReader(model);

    await scanRealm(reader, 'acme', options);

    expect(reader.listClientRoleUsers).not.toHaveBeenCalledWith(RM, 'ignored');
  });

  it('fails when the realm has no realm-management client', async () => {
    const model = baseModel();
    model.clients = model.clients.filter(({ clientId }) => clientId !== 'realm-management');

    await expect(scanRealm(fakeReader(model), 'acme', options)).rejects.toThrow("Client 'realm-management' not found.");
  });
});
