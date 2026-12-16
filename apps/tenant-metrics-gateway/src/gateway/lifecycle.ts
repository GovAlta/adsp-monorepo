import { adspId, ServiceDirectory, TenantService, TokenProvider, toTenantMetricLabel } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { RedisClient } from 'redis';
import { Logger } from 'winston';
import { Grant, GrantStore } from './grants';
import { EDIT, GrafanaAdminClient, GrafanaPermission } from './grafana';
import { GatewayUser } from './types';

const LOG_CONTEXT = { context: 'TenantGrafanaLifecycle' };
const TENANT_PREFIX = 'tenant-';

// Each tenant's team, and the folder for the tenant's own dashboards (copies of the shared templates), in tenant Grafana.
export const tenantTeamName = (tenantId: string): string => `${TENANT_PREFIX}${tenantId}`;
export const tenantFolderUid = (tenantId: string): string => `${TENANT_PREFIX}${tenantId}`;
const tenantIdOf = (name: string): string | undefined =>
  name.startsWith(TENANT_PREFIX) ? name.slice(TENANT_PREFIX.length) : undefined;

export interface TenantInfo {
  // Bare tenant ID, as on the metrics and grants.
  tenantId: string;
  name: string;
}

export interface TenantLookup {
  // Active tenants. Throws when they can't be read, so nothing is removed on a partial answer.
  activeTenants(): Promise<TenantInfo[]>;
  // Whether tenant service still has the tenant (archived counts); undefined when its answer can't be read. Throws when
  // the tenant service address or a token can't be had, so only tenant service's own 404 says the tenant is gone.
  exists(tenantId: string): Promise<boolean | undefined>;
}

interface TenantLookupProps {
  tenantService: TenantService;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
}

export function createTenantLookup({ tenantService, directory, tokenProvider }: TenantLookupProps): TenantLookup {
  return {
    async activeTenants() {
      const tenants = await tenantService.getTenants();
      return tenants.map(({ id, name }) => ({ tenantId: toTenantMetricLabel(id), name }));
    },
    async exists(tenantId) {
      const tenantServiceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:tenant-service:v2`);
      const token = await tokenProvider.getAccessToken();
      try {
        // The gateway's service account is a core user, which tenant service still answers for an archived tenant.
        await axios.get(`${tenantServiceUrl.href.replace(/\/$/, '')}/tenants/${encodeURIComponent(tenantId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 10000,
        });
        return true;
      } catch (err) {
        return err.response?.status === 404 ? false : undefined;
      }
    },
  };
}

export interface ReconcileResult {
  tenants: number;
  removedTenants: number;
  removedMembers: number;
  strippedDashboards: number;
}

export interface TenantGrafanaLifecycle {
  // Makes sure the tenant's team and folder exist, with only the team on the folder; returns the folder's link.
  ensureTenant(tenant: TenantInfo): Promise<{ teamId: number; folderUrl: string }>;
  // Makes the user a member of the teams of their granted tenants, and of no other tenant's team.
  syncUser(user: GatewayUser, grants: Grant[]): Promise<void>;
  // Every tenant's team and folder, removal for purged tenants, members without a grant, and creators' permissions.
  reconcile(): Promise<ReconcileResult>;
}

interface TenantGrafanaLifecycleProps {
  logger: Logger;
  grafana: GrafanaAdminClient;
  grantStore: GrantStore;
  tenants: TenantLookup;
  gatewayUrl: string;
  // The gateway's own Grafana login, which may be on the teams it creates and is never removed.
  adminLogin: string;
}

const userItems = (permissions: GrafanaPermission[]) =>
  permissions.filter(({ userId, inherited }) => !inherited && userId);

/**
 * Tenant teams and folders in tenant Grafana (CS-6055). Each tenant has a team and a folder only that team can see and
 * edit, so members can save copies of the shared templates there; membership follows the gateway's grants. Grafana
 * gives a dashboard's creator Admin on it, which would outlast their membership, so those user permissions are removed
 * and the folder's team permission is the only way in.
 */
export function createTenantGrafanaLifecycle({
  logger,
  grafana,
  grantStore,
  tenants,
  gatewayUrl,
  adminLogin,
}: TenantGrafanaLifecycleProps): TenantGrafanaLifecycle {
  // Team IDs of tenants already ensured, so a user's sync doesn't look them up again.
  const teamIds = new Map<string, number>();

  async function ensureTenant({ tenantId, name }: TenantInfo) {
    const teamName = tenantTeamName(tenantId);
    let teamId = (await grafana.findTeam(teamName))?.id;
    if (!teamId) {
      try {
        teamId = await grafana.createTeam(teamName);
        logger.info(`Created team ${teamName} for tenant ${name}.`, LOG_CONTEXT);
      } catch (err) {
        // Another replica may have created it first.
        teamId = (await grafana.findTeam(teamName))?.id;
        if (!teamId) {
          throw err;
        }
      }
    }

    const uid = tenantFolderUid(tenantId);
    const folderUrl = `${gatewayUrl.replace(/\/$/, '')}/dashboards/f/${uid}/`;
    const folder = await grafana.getFolder(uid);
    if (!folder) {
      await grafana.createFolder(uid, name);
      logger.info(`Created folder ${uid} for tenant ${name}: ${folderUrl}`, LOG_CONTEXT);
    } else if (folder.title !== name) {
      await grafana.renameFolder(uid, name);
    }

    // Only the tenant's team: this also removes Grafana's default Viewer and Editor access to a new folder.
    const permissions = (await grafana.folderPermissions(uid)).filter(({ inherited }) => !inherited);
    const onlyTeam = permissions.length === 1 && permissions[0].teamId === teamId && permissions[0].permission === EDIT;
    if (!onlyTeam) {
      await grafana.setFolderPermissions(uid, [{ teamId, permission: EDIT }]);
    }

    teamIds.set(tenantId, teamId);
    return { teamId, folderUrl };
  }

  // Removes direct user permissions from the dashboards in a tenant's folder: all users', or one user's.
  async function stripUserPermissions(tenantId: string, userId?: number): Promise<number> {
    let stripped = 0;
    for (const uid of await grafana.dashboardsIn(tenantFolderUid(tenantId))) {
      const own = (await grafana.dashboardPermissions(uid)).filter(({ inherited }) => !inherited);
      const users = userItems(own).filter((item) => userId === undefined || item.userId === userId);
      if (users.length > 0) {
        await grafana.setDashboardPermissions(
          uid,
          own.filter((item) => !users.includes(item)),
        );
        stripped++;
      }
    }
    return stripped;
  }

  async function leaveTeam(tenantId: string, teamId: number, userId: number, login: string) {
    await grafana.removeTeamMember(teamId, userId);
    await stripUserPermissions(tenantId, userId);
    logger.info(`Removed ${login} from the team of tenant ${tenantId}.`, { ...LOG_CONTEXT, user: login });
  }

  return {
    ensureTenant,

    async syncUser(user, grants) {
      const { id: userId } = await grafana.userOf(user.login, user.name);
      const granted = new Set(grants.map(({ tenantId }) => tenantId));
      const current = new Map(
        (await grafana.teamsOf(user.login, user.name)).flatMap(({ id, name }) => {
          const tenantId = tenantIdOf(name);
          return tenantId ? [[tenantId, id] as const] : [];
        }),
      );

      for (const grant of grants) {
        if (!current.has(grant.tenantId)) {
          const teamId = teamIds.get(grant.tenantId) ?? (await ensureTenant(grant)).teamId;
          await grafana.addTeamMember(teamId, userId);
        }
      }
      for (const [tenantId, teamId] of current) {
        if (!granted.has(tenantId)) {
          await leaveTeam(tenantId, teamId, userId, user.login);
        }
      }
    },

    async reconcile() {
      const result: ReconcileResult = { tenants: 0, removedTenants: 0, removedMembers: 0, strippedDashboards: 0 };
      const active = await tenants.activeTenants();
      const activeIds = new Set(active.map(({ tenantId }) => tenantId));
      for (const tenant of active) {
        try {
          await ensureTenant(tenant);
          result.tenants++;
        } catch (err) {
          logger.warn(`Failed to set up the team and folder of tenant ${tenant.name}: ${err.message}`, LOG_CONTEXT);
        }
      }

      const now = Date.now();
      for (const team of await grafana.searchTeams(TENANT_PREFIX)) {
        const tenantId = tenantIdOf(team.name);
        if (!tenantId) {
          continue;
        }
        try {
          if (!activeIds.has(tenantId) && (await tenants.exists(tenantId)) === false) {
            await grafana.deleteFolder(tenantFolderUid(tenantId));
            await grafana.deleteTeam(team.id);
            teamIds.delete(tenantId);
            result.removedTenants++;
            logger.info(`Removed the team and folder of deleted tenant ${tenantId}.`, LOG_CONTEXT);
            continue;
          }

          for (const member of await grafana.teamMembers(team.id)) {
            if (member.login === adminLogin) {
              continue;
            }
            const grants = await grantStore.find(member.login, now);
            if (!grants.some((grant) => grant.tenantId === tenantId)) {
              await leaveTeam(tenantId, team.id, member.userId, member.login);
              result.removedMembers++;
            }
          }
          result.strippedDashboards += await stripUserPermissions(tenantId);
        } catch (err) {
          logger.warn(`Failed to reconcile the team of tenant ${tenantId}: ${err.message}`, LOG_CONTEXT);
        }
      }
      return result;
    },
  };
}

interface ReconcileScheduleProps {
  logger: Logger;
  lifecycle: TenantGrafanaLifecycle;
  redisClient: RedisClient;
  intervalMs: number;
  // Identifies this replica in the lock.
  owner: string;
}

export const RECONCILE_LOCK_KEY = 'tmg:lifecycle:lock';

/**
 * Reconciles now and then every interval, on one replica at a time: a Redis lock held for the interval lets only the
 * replica that takes it run. Returns a function that stops it.
 */
export function scheduleReconcile({
  logger,
  lifecycle,
  redisClient,
  intervalMs,
  owner,
}: ReconcileScheduleProps): () => void {
  const takeLock = () =>
    new Promise<boolean>((resolve, reject) =>
      redisClient.set(RECONCILE_LOCK_KEY, owner, 'PX', intervalMs, 'NX', (err, reply) =>
        err ? reject(err) : resolve(reply === 'OK'),
      ),
    );

  const run = async () => {
    try {
      if (!(await takeLock())) {
        return;
      }
      const started = Date.now();
      const { tenants, removedTenants, removedMembers, strippedDashboards } = await lifecycle.reconcile();
      logger.info(
        `Reconciled tenant Grafana in ${Date.now() - started} ms: ${tenants} tenant(s), ${removedTenants} removed, ` +
          `${removedMembers} member(s) without a grant removed, user permissions removed from ${strippedDashboards} dashboard(s).`,
        LOG_CONTEXT,
      );
    } catch (err) {
      logger.error(`Failed to reconcile tenant Grafana: ${err.message}`, LOG_CONTEXT);
    }
  };

  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
