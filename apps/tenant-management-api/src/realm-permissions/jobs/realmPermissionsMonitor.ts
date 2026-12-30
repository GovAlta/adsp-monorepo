import { AdspId, instrumentJob } from '@abgov/adsp-service-sdk';
import type { FileService } from '@core-services/job-common';
import * as schedule from 'node-schedule';
import { Readable } from 'stream';
import { v4 as uuidv4 } from 'uuid';
import type { Logger } from 'winston';
import type { TenantRepository } from '../../tenant/repository';
import { REALM_PERMISSIONS_REPORT } from '../fileTypes';
import {
  allRecords,
  emptyRealmResult,
  evaluateRealm,
  isMonitored,
  RealmResult,
} from '../findings';
import { createRealmReaderFactory, describeKeycloakError, CreateRealmReader } from '../keycloak';
import { buildJsonReport, buildMarkdownReport, RunReport } from '../report';
import type { RealmPermissionsRules, ReportedSeverity } from '../rules';
import { scanRealm } from '../traversal';

const LOG_CONTEXT = { context: 'RealmPermissionsMonitorJob' };
export const LOG_PREFIX = 'REALM-PERMISSIONS-MONITOR';
export const CORE_REALM = 'core';
const MASTER_REALM = 'master';
export const SCHEDULE_TIME_ZONE = 'America/Edmonton';

export interface RealmPermissionsMonitorJobProps {
  logger: Logger;
  tenantRepository: Pick<TenantRepository, 'find'>;
  /** Signs in with only the realm's scope. Called once per realm per run. */
  createReader: CreateRealmReader;
  getRules: () => Promise<RealmPermissionsRules>;
  fileService: Pick<FileService, 'typeExists' | 'upload'>;
  /** Realm of the tenant that stores the reports. */
  reportTenantRealm: string;
  now?: () => Date;
  createRunId?: () => string;
}

// Logs carry the Keycloak user ID and email domain, never the email or username: admin usernames are emails.
function logRealm(logger: Logger, { realm, users, groups, serviceAccounts, defaultRole, compositeRoles }: RealmResult) {
  const log = (severity: ReportedSeverity, checks: string[], details: string) => {
    const message = `${LOG_PREFIX} ${checks.join(',')} realm=${realm} ${details}`;
    if (severity === 'error') {
      logger.error(message, LOG_CONTEXT);
    } else if (severity === 'warn') {
      logger.warn(message, LOG_CONTEXT);
    } else {
      // A nightly run has hundreds of info findings; they are in the report.
      logger.debug(message, LOG_CONTEXT);
    }
  };

  for (const u of users) {
    log(
      u.severity,
      u.checks,
      `user=${u.id} domain=${u.emailDomain ?? '(none)'} roles=${u.roles.join(',')} via=${u.via.join('; ')}`,
    );
  }
  for (const s of serviceAccounts) {
    log(
      s.severity,
      s.checks,
      `client=${s.clientId} roles=${s.roles.join(',')} notAllowed=${s.notAllowedRoles.join(',') || '(none)'} ` +
        `via=${s.via.join('; ')}`,
    );
  }
  for (const g of groups) {
    log(
      g.severity,
      g.checks,
      `group=${g.path} members=${g.memberCount} externalMembers=${g.externalMemberCount} roles=${g.roles.join(',')}`,
    );
  }
  if (defaultRole) {
    log(defaultRole.severity, defaultRole.checks, `role=${defaultRole.name} roles=${defaultRole.roles.join(',')}`);
  }
  for (const c of compositeRoles) {
    log(
      c.severity,
      c.checks,
      `role=${c.client ? `${c.client}/` : ''}${c.name} roles=${c.roles.join(',')} ` +
        `holders=users:${c.holders.users},groups:${c.holders.groups}`,
    );
  }
}

/** yyyy-mm-dd in the schedule's time zone, so a midnight run is named for the day it starts. */
export function reportDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SCHEDULE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

async function storeReport(
  { logger, tenantRepository, fileService, reportTenantRealm }: RealmPermissionsMonitorJobProps,
  report: RunReport,
  date: string,
): Promise<boolean> {
  const notStored = (reason: string) => {
    logger.error(`${LOG_PREFIX} report-not-stored runId=${report.runId} reason=${reason}`, LOG_CONTEXT);
    return false;
  };

  try {
    if (!reportTenantRealm) {
      return notStored('REALM_PERMISSIONS_REPORT_TENANT_REALM is not set');
    }
    const [tenant] = await tenantRepository.find({ realmEquals: reportTenantRealm });
    if (!tenant) {
      return notStored(`no tenant has realm ${reportTenantRealm}`);
    }
    const tenantId = AdspId.parse(`urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`);
    if (!(await fileService.typeExists(tenantId, REALM_PERMISSIONS_REPORT))) {
      return notStored(`file type ${REALM_PERMISSIONS_REPORT} not found in the report tenant`);
    }

    const name = `${REALM_PERMISSIONS_REPORT}-${date}`;
    await fileService.upload(
      tenantId,
      REALM_PERMISSIONS_REPORT,
      report.runId,
      `${name}.md`,
      Readable.from([Buffer.from(buildMarkdownReport(report))]),
    );
    await fileService.upload(
      tenantId,
      REALM_PERMISSIONS_REPORT,
      report.runId,
      `${name}.json`,
      Readable.from([Buffer.from(buildJsonReport(report))]),
    );
    logger.info(`${LOG_PREFIX} Stored report ${name} (.md and .json) in tenant ${tenant.id}.`, LOG_CONTEXT);
    return true;
  } catch (err) {
    return notStored(`upload failed: ${describeKeycloakError(err)}`);
  }
}

/**
 * Reviews who holds realm-management roles in every active tenant realm and core, logs each finding at its severity
 * (errors alert through the log alert rule) and stores a report in the file service. Read only; never rejects.
 */
export function createRealmPermissionsMonitorJob(props: RealmPermissionsMonitorJobProps) {
  const { logger, tenantRepository, createReader, getRules, now = () => new Date(), createRunId = uuidv4 } = props;
  let active = false;

  const run = async () => {
    const started = now();
    const runId = createRunId();
    const rules = await getRules();
    const tenants = await tenantRepository.find({ statusEquals: 'active' });
    const realms = [...new Set([...tenants.map(({ realm }) => realm), CORE_REALM])].filter(
      (realm) => realm && realm !== MASTER_REALM,
    );
    const excluded = new Set(rules.excludedRealms);

    const results: RealmResult[] = [];
    for (const realm of realms) {
      if (excluded.has(realm)) {
        logger.info(`${LOG_PREFIX} realm-excluded realm=${realm}`, LOG_CONTEXT);
        results.push(emptyRealmResult(realm, 'excluded'));
        continue;
      }
      try {
        const scan = await scanRealm(await createReader(realm), realm, {
          isMonitored: (role) => isMonitored(rules, role),
          builtInClients: rules.builtInClients,
          maxClients: rules.maxClientsPerRealm,
        });
        const result = evaluateRealm(scan, rules);
        logRealm(logger, result);
        if (result.truncated) {
          logger.warn(
            `${LOG_PREFIX} realm-truncated realm=${realm} clients=${scan.clientCount} scanned=${scan.clientsScanned}`,
            LOG_CONTEXT,
          );
        }
        results.push(result);
      } catch (err) {
        const reason = describeKeycloakError(err);
        logger.error(`${LOG_PREFIX} realm-failed realm=${realm} reason=${reason}`, LOG_CONTEXT);
        results.push(emptyRealmResult(realm, 'failed', reason));
      }
    }

    const report: RunReport = {
      runId,
      checkedAt: started.toISOString(),
      allowedEmailDomains: rules.allowedEmailDomains,
      allowSubdomains: rules.allowSubdomains,
      realms: results,
    };
    const stored = await storeReport(props, report, reportDate(started));

    const records = results.flatMap(allRecords);
    const severityCount = (severity: ReportedSeverity) => records.filter((r) => r.severity === severity).length;
    const statusCount = (status: RealmResult['status']) => results.filter((r) => r.status === status).length;
    logger.info(
      `${LOG_PREFIX} summary runId=${runId} realms=${results.length} error=${severityCount('error')} ` +
        `warn=${severityCount('warn')} info=${severityCount('info')} failed=${statusCount('failed')} ` +
        `truncated=${results.filter((r) => r.truncated).length} excluded=${statusCount('excluded')} ` +
        `stored=${stored} durationMs=${now().getTime() - started.getTime()}`,
      LOG_CONTEXT,
    );
  };

  return async (): Promise<void> => {
    if (active) {
      logger.warn(`${LOG_PREFIX} Previous run is still in progress; skipping.`, LOG_CONTEXT);
      return;
    }
    active = true;
    try {
      await run();
    } catch (err) {
      logger.error(`${LOG_PREFIX} Run failed: ${describeKeycloakError(err)}`, LOG_CONTEXT);
    } finally {
      active = false;
    }
  };
}

export interface ScheduleRealmPermissionsMonitorJobProps extends Omit<RealmPermissionsMonitorJobProps, 'createReader'> {
  cron: string;
  keycloak: { rootUrl: string; clientId: string; clientSecret: string; scopePrefix: string };
}

/** Schedules the job; returns null without scheduling when the monitor client has no secret. */
export function scheduleRealmPermissionsMonitorJob({
  cron,
  keycloak,
  ...props
}: ScheduleRealmPermissionsMonitorJobProps): schedule.Job | null {
  if (!keycloak.clientSecret) {
    props.logger.warn(
      `${LOG_PREFIX} REALM_PERMISSIONS_MONITOR_CLIENT_SECRET is not set; the realm permissions monitor is not scheduled.`,
      LOG_CONTEXT,
    );
    return null;
  }

  const createReader = createRealmReaderFactory({
    keycloakRootUrl: keycloak.rootUrl,
    clientId: keycloak.clientId,
    clientSecret: keycloak.clientSecret,
    scopePrefix: keycloak.scopePrefix,
  });
  const job = schedule.scheduleJob(
    { rule: cron, tz: SCHEDULE_TIME_ZONE },
    instrumentJob('realm-permissions-monitor', createRealmPermissionsMonitorJob({ ...props, createReader }), {
      logger: props.logger,
    }),
  );
  if (!job) {
    throw new Error(`Invalid realm permissions monitor schedule: ${cron}`);
  }

  props.logger.info(`Scheduled realm permissions monitor job: ${cron} (${SCHEDULE_TIME_ZONE}).`, LOG_CONTEXT);
  return job;
}
