import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { createGrafanaAdminClient, EDIT, VIEW } from './grafana';

describe('grafana admin client', () => {
  let mock: InstanceType<typeof MockAdapter>;
  const create = axios.create.bind(axios);

  beforeEach(() => {
    jest.spyOn(axios, 'create').mockImplementation((config) => {
      const instance = create(config);
      mock = new MockAdapter(instance);
      return instance;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const client = () => createGrafanaAdminClient({ grafanaUrl: 'http://tenant-grafana:3000', adminLogin: 'adsp:gateway' });

  it('calls Grafana through the auth proxy as an org Admin', async () => {
    const grafana = client();
    mock.onGet('/api/teams/search').reply(200, { teams: [] });

    await grafana.findTeam('tenant-a1');

    const [request] = mock.history.get;
    expect(request.baseURL).toBe('http://tenant-grafana:3000');
    expect(request.headers).toMatchObject({ 'X-WEBAUTH-USER': 'adsp:gateway', 'X-WEBAUTH-ROLE': 'Admin' });
    expect(request.params).toEqual({ name: 'tenant-a1' });
  });

  it('looks a user up as that user, a Viewer, which creates them on first use', async () => {
    const grafana = client();
    mock.onGet('/api/user').reply(200, { id: 7, login: 'core:abc', email: 'x' });
    mock.onGet('/api/user/teams').reply(200, [{ id: 3, name: 'tenant-a1', memberCount: 2 }]);

    expect(await grafana.userOf('core:abc', 'Ann')).toEqual({ id: 7, login: 'core:abc' });
    expect(await grafana.teamsOf('core:abc', 'Ann')).toEqual([{ id: 3, name: 'tenant-a1' }]);
    for (const request of mock.history.get) {
      expect(request.headers).toMatchObject({ 'X-WEBAUTH-USER': 'core:abc', 'X-WEBAUTH-NAME': 'Ann', 'X-WEBAUTH-ROLE': 'Viewer' });
    }
  });

  it('finds a team by its exact name only', async () => {
    const grafana = client();
    mock.onGet('/api/teams/search').reply(200, { teams: [{ id: 4, name: 'tenant-a10' }, { id: 3, name: 'tenant-a1' }] });

    expect(await grafana.findTeam('tenant-a1')).toEqual({ id: 3, name: 'tenant-a1' });
    expect(await grafana.findTeam('tenant-a2')).toBeUndefined();
  });

  it('pages through team search results', async () => {
    const grafana = client();
    const page = (n: number, count: number) => ({
      teams: Array.from({ length: count }, (_, i) => ({ id: n * 1000 + i, name: `tenant-${n}-${i}` })),
    });
    mock.onGet('/api/teams/search', { params: { query: 'tenant-', perpage: 1000, page: 1 } }).reply(200, page(1, 1000));
    mock.onGet('/api/teams/search', { params: { query: 'tenant-', perpage: 1000, page: 2 } }).reply(200, page(2, 3));

    expect(await grafana.searchTeams('tenant-')).toHaveLength(1003);
  });

  it('treats adding a member who is already on the team as done', async () => {
    const grafana = client();
    mock.onPost('/api/teams/3/members').replyOnce(400, { message: 'User is already added to this team' });
    mock.onPost('/api/teams/3/members').replyOnce(403, { message: 'Permission denied' });

    await expect(grafana.addTeamMember(3, 7)).resolves.toBeUndefined();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ userId: 7 });
    await expect(grafana.addTeamMember(3, 7)).rejects.toThrow();
  });

  it('treats a member or folder that is already gone as removed', async () => {
    const grafana = client();
    mock.onDelete('/api/teams/3/members/7').reply(404);
    mock.onDelete('/api/folders/tenant-a1').reply(404);

    await expect(grafana.removeTeamMember(3, 7)).resolves.toBeUndefined();
    await expect(grafana.deleteFolder('tenant-a1')).resolves.toBeUndefined();
  });

  it('reads a missing folder as undefined, and creates one that may already exist', async () => {
    const grafana = client();
    mock.onGet('/api/folders/tenant-a1').reply(404, { message: 'folder not found' });
    mock.onPost('/api/folders').reply(409, { message: 'a folder with the same uid already exists' });

    expect(await grafana.getFolder('tenant-a1')).toBeUndefined();
    await expect(grafana.createFolder('tenant-a1', 'Acme')).resolves.toBeUndefined();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ uid: 'tenant-a1', title: 'Acme' });
  });

  it('replaces permissions with user, team and role items as Grafana expects them', async () => {
    const grafana = client();
    mock.onPost('/api/folders/tenant-a1/permissions').reply(200);
    mock.onPost('/api/dashboards/uid/d1/permissions').reply(200);

    await grafana.setFolderPermissions('tenant-a1', [{ teamId: 3, userId: 0, permission: EDIT }]);
    await grafana.setDashboardPermissions('d1', [
      { role: 'Editor', userId: 0, teamId: 0, permission: VIEW },
      { userId: 7, teamId: 0, permission: EDIT },
    ]);

    expect(JSON.parse(mock.history.post[0].data)).toEqual({ items: [{ teamId: 3, permission: EDIT }] });
    expect(JSON.parse(mock.history.post[1].data)).toEqual({
      items: [
        { role: 'Editor', permission: VIEW },
        { userId: 7, permission: EDIT },
      ],
    });
  });

  it('lists the dashboards in a folder', async () => {
    const grafana = client();
    mock.onGet('/api/search').reply(200, [{ uid: 'd1', title: 'Copy' }]);

    expect(await grafana.dashboardsIn('tenant-a1')).toEqual(['d1']);
    expect(mock.history.get[0].params).toEqual({ folderUIDs: 'tenant-a1', type: 'dash-db', limit: 5000 });
  });
});
