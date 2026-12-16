import axios, { AxiosError, AxiosInstance } from 'axios';

// Grafana's folder and dashboard permission levels.
export const VIEW = 1;
export const EDIT = 2;

export interface GrafanaUser {
  id: number;
  login: string;
}

export interface GrafanaTeam {
  id: number;
  name: string;
}

export interface GrafanaTeamMember {
  userId: number;
  login: string;
}

export interface GrafanaFolder {
  uid: string;
  title: string;
}

// A folder or dashboard permission. Inherited ones come from the folder and can't be set on a dashboard.
export interface GrafanaPermission {
  userId?: number;
  teamId?: number;
  role?: string;
  permission: number;
  inherited?: boolean;
}

/**
 * Tenant Grafana's HTTP API, as the gateway uses it to administer teams and folders. Tenant Grafana has no admin user
 * or password: the gateway calls it through the auth proxy as an org Admin (CS-6053), and as a user to look that user
 * up. All API paths are here, so the move from /api to /apis in Grafana 13 is a change to this file only.
 */
export interface GrafanaAdminClient {
  // As the user, which creates them on first use: Grafana's ID of the user.
  userOf(login: string, name: string): Promise<GrafanaUser>;
  // As the user: the teams they're a member of.
  teamsOf(login: string, name: string): Promise<GrafanaTeam[]>;
  findTeam(name: string): Promise<GrafanaTeam | undefined>;
  // Teams whose name contains the query.
  searchTeams(query: string): Promise<GrafanaTeam[]>;
  createTeam(name: string): Promise<number>;
  deleteTeam(teamId: number): Promise<void>;
  teamMembers(teamId: number): Promise<GrafanaTeamMember[]>;
  addTeamMember(teamId: number, userId: number): Promise<void>;
  removeTeamMember(teamId: number, userId: number): Promise<void>;
  getFolder(uid: string): Promise<GrafanaFolder | undefined>;
  createFolder(uid: string, title: string): Promise<void>;
  renameFolder(uid: string, title: string): Promise<void>;
  // Deletes the folder and the dashboards in it.
  deleteFolder(uid: string): Promise<void>;
  folderPermissions(uid: string): Promise<GrafanaPermission[]>;
  // Replaces all of the folder's permissions.
  setFolderPermissions(uid: string, items: GrafanaPermission[]): Promise<void>;
  // UIDs of the dashboards in a folder.
  dashboardsIn(folderUid: string): Promise<string[]>;
  dashboardPermissions(uid: string): Promise<GrafanaPermission[]>;
  // Replaces the dashboard's own permissions; the folder's still apply.
  setDashboardPermissions(uid: string, items: GrafanaPermission[]): Promise<void>;
}

const PATHS = {
  user: '/api/user',
  userTeams: '/api/user/teams',
  teamSearch: '/api/teams/search',
  teams: '/api/teams',
  team: (teamId: number) => `/api/teams/${teamId}`,
  teamMembers: (teamId: number) => `/api/teams/${teamId}/members`,
  teamMember: (teamId: number, userId: number) => `/api/teams/${teamId}/members/${userId}`,
  folders: '/api/folders',
  folder: (uid: string) => `/api/folders/${encodeURIComponent(uid)}`,
  folderPermissions: (uid: string) => `/api/folders/${encodeURIComponent(uid)}/permissions`,
  search: '/api/search',
  dashboardPermissions: (uid: string) => `/api/dashboards/uid/${encodeURIComponent(uid)}/permissions`,
};

const status = (err: unknown): number | undefined => (err as AxiosError)?.response?.status;

// Grafana answers 400, 409 or 412 for something that already exists, with a message saying so.
function alreadyExists(err: unknown): boolean {
  const message = JSON.stringify((err as AxiosError)?.response?.data ?? '');
  return [400, 409, 412].includes(status(err)) && /already|exists/i.test(message);
}

const toItem = ({ userId, teamId, role, permission }: GrafanaPermission) =>
  userId ? { userId, permission } : teamId ? { teamId, permission } : { role, permission };

interface GrafanaAdminClientProps {
  grafanaUrl: string;
  // Grafana login the gateway administers as, through the auth proxy with Role Admin.
  adminLogin: string;
}

export function createGrafanaAdminClient({ grafanaUrl, adminLogin }: GrafanaAdminClientProps): GrafanaAdminClient {
  const identity = (login: string, name: string, role: string) => ({
    'X-WEBAUTH-USER': login,
    'X-WEBAUTH-NAME': name,
    'X-WEBAUTH-ROLE': role,
  });
  const admin: AxiosInstance = axios.create({
    baseURL: grafanaUrl,
    timeout: 10000,
    headers: identity(adminLogin, 'Tenant metrics gateway', 'Admin'),
  });
  // A user as the gateway's proxy makes them: always a Viewer.
  const asUser = (login: string, name: string) => ({ headers: identity(login, name, 'Viewer') });

  return {
    async userOf(login, name) {
      const { data } = await admin.get<GrafanaUser>(PATHS.user, asUser(login, name));
      return { id: data.id, login: data.login };
    },
    async teamsOf(login, name) {
      const { data } = await admin.get<GrafanaTeam[]>(PATHS.userTeams, asUser(login, name));
      return data.map(({ id, name: teamName }) => ({ id, name: teamName }));
    },
    async findTeam(name) {
      const { data } = await admin.get<{ teams: GrafanaTeam[] }>(PATHS.teamSearch, { params: { name } });
      const team = data.teams.find((t) => t.name === name);
      return team ? { id: team.id, name: team.name } : undefined;
    },
    async searchTeams(query) {
      const teams: GrafanaTeam[] = [];
      for (let page = 1; ; page++) {
        const { data } = await admin.get<{ teams: GrafanaTeam[] }>(PATHS.teamSearch, {
          params: { query, perpage: 1000, page },
        });
        teams.push(...data.teams.map(({ id, name }) => ({ id, name })));
        if (data.teams.length < 1000) {
          return teams;
        }
      }
    },
    async createTeam(name) {
      const { data } = await admin.post<{ teamId: number }>(PATHS.teams, { name });
      return data.teamId;
    },
    async deleteTeam(teamId) {
      await admin.delete(PATHS.team(teamId));
    },
    async teamMembers(teamId) {
      const { data } = await admin.get<GrafanaTeamMember[]>(PATHS.teamMembers(teamId));
      return data.map(({ userId, login }) => ({ userId, login }));
    },
    async addTeamMember(teamId, userId) {
      try {
        await admin.post(PATHS.teamMembers(teamId), { userId });
      } catch (err) {
        if (!alreadyExists(err)) {
          throw err;
        }
      }
    },
    async removeTeamMember(teamId, userId) {
      try {
        await admin.delete(PATHS.teamMember(teamId, userId));
      } catch (err) {
        if (status(err) !== 404) {
          throw err;
        }
      }
    },
    async getFolder(uid) {
      try {
        const { data } = await admin.get<GrafanaFolder>(PATHS.folder(uid));
        return { uid: data.uid, title: data.title };
      } catch (err) {
        if (status(err) === 404) {
          return undefined;
        }
        throw err;
      }
    },
    async createFolder(uid, title) {
      try {
        await admin.post(PATHS.folders, { uid, title });
      } catch (err) {
        if (!alreadyExists(err)) {
          throw err;
        }
      }
    },
    async renameFolder(uid, title) {
      await admin.put(PATHS.folder(uid), { title, overwrite: true });
    },
    async deleteFolder(uid) {
      try {
        await admin.delete(PATHS.folder(uid), { params: { forceDeleteRules: true } });
      } catch (err) {
        if (status(err) !== 404) {
          throw err;
        }
      }
    },
    async folderPermissions(uid) {
      const { data } = await admin.get<GrafanaPermission[]>(PATHS.folderPermissions(uid));
      return data;
    },
    async setFolderPermissions(uid, items) {
      await admin.post(PATHS.folderPermissions(uid), { items: items.map(toItem) });
    },
    async dashboardsIn(folderUid) {
      const { data } = await admin.get<{ uid: string }[]>(PATHS.search, {
        params: { folderUIDs: folderUid, type: 'dash-db', limit: 5000 },
      });
      return data.map(({ uid }) => uid);
    },
    async dashboardPermissions(uid) {
      const { data } = await admin.get<GrafanaPermission[]>(PATHS.dashboardPermissions(uid));
      return data;
    },
    async setDashboardPermissions(uid, items) {
      await admin.post(PATHS.dashboardPermissions(uid), { items: items.map(toItem) });
    },
  };
}
