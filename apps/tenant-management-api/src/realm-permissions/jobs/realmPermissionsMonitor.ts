import { AdspId, instrumentJob } from '@abgov/adsp-service-sdk';
import type { FileService } from '@core-services/job-common';
import * as schedule from 'node-schedule';
import { Readable } from 'stream';
import { v4 as uuidv4 } from 'uuid';
import type { Logger } from 'winston';
import type { TenantRepository } from '../../tenant/repository';
import { REALM_PERMISSIONS_REPORT } from '../fileTypes';
import { allRecords, emptyRealmResult, evaluateRealm, isMonitored, RealmResult } from '../findings';
import { createRealmReaderFactory, describeKeycloakError, CreateRealmReader } from '../keycloak';
import { buildJsonReport, buildMarkdownReport, RunReport } from '../report';
import type { RealmPermissionsRules, ReportedSeverity } from '../rules';
import { scanRealm, SCAN_STEPS } from '../traversal';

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
  /** The file service URL from the directory, logged so a report can be traced to where it was written. */
  getFileServiceUrl: () => Promise<URL>;
  /** Realm of the tenant that stores the reports. */
  reportTenantRealm: string;
  now?: () => Date;
  createRunId?: () => string;
}

// Logs carry the Keycloak user ID and email domain, never the email or username: admin usernames are emails.
// Each finding line starts with the run and realm scope, so it can be traced to its run and tenant.
function logRealm(
  logger: Logger,
  scope: string,
  { users, groups, serviceAccounts, defaultRole, compositeRoles }: RealmResult,
) {
  const log = (severity: ReportedSeverity, checks: string[], details: string) => {
    const message = `${LOG_PREFIX} ${checks.join(',')} ${scope} ${details}`;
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

/**
 * yyyy-mm-dd-HHmm in the schedule's time zone, so a midnight run is named for the day it starts and runs on the same
 * day (every 15 minutes in dev) get distinct names.
 */
export function reportStamp(at: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: SCHEDULE_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}`;
}

async function storeReport(
  { logger, tenantRepository, fileService, getFileServiceUrl, reportTenantRealm }: RealmPermissionsMonitorJobProps,
  report: RunReport,
  stamp: string,
): Promise<boolean> {
  const uploaded: string[] = [];
  const notStored = (step: string, reason: string) => {
    logger.error(
      `${LOG_PREFIX} report-not-stored runId=${report.runId} step=${step} ` +
        `uploaded=${uploaded.join(',') || '(none)'} reason=${reason}`,
      LOG_CONTEXT,
    );
    return false;
  };
  const logStep = (step: string, details: string) =>
    logger.info(`${LOG_PREFIX} report-step runId=${report.runId} step=${step} ${details}`, LOG_CONTEXT);

  let step = 'find-report-tenant';
  try {
    if (!reportTenantRealm) {
      return notStored(step, 'REALM_PERMISSIONS_REPORT_TENANT_REALM is not set');
    }
    const [tenant] = await tenantRepository.find({ realmEquals: reportTenantRealm });
    if (!tenant) {
      return notStored(step, `no tenant has realm ${reportTenantRealm}`);
    }
    logStep(step, `tenant=${tenant.id} tenantName=${JSON.stringify(tenant.name ?? '')} realm=${reportTenantRealm}`);

    step = 'resolve-file-service';
    const fileServiceUrl = await getFileServiceUrl();
    logStep(step, `fileService=${fileServiceUrl.href}`);

    step = 'check-file-type';
    const tenantId = AdspId.parse(`urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`);
    if (!(await fileService.typeExists(tenantId, REALM_PERMISSIONS_REPORT))) {
      // The file service client returns false for any failure, such as a network error or a 403, as well as a
      // missing type; it logs the cause at debug.
      return notStored(
        step,
        `file type ${REALM_PERMISSIONS_REPORT} not found or not readable in tenant ${tenant.id} at ${fileServiceUrl.href}`,
      );
    }
    logStep(step, `fileType=${REALM_PERMISSIONS_REPORT} tenant=${tenant.id}`);

    const name = `${REALM_PERMISSIONS_REPORT}-${stamp}`;
    const uploads: [string, string][] = [
      ['md', buildMarkdownReport(report)],
      ['json', buildJsonReport(report)],
    ];
    for (const [extension, content] of uploads) {
      step = `upload-${extension}`;
      const filename = `${name}.${extension}`;
      const file = await fileService.upload(
        tenantId,
        REALM_PERMISSIONS_REPORT,
        report.runId,
        filename,
        Readable.from([Buffer.from(content)]),
      );
      uploaded.push(filename);
      logStep(
        step,
        `fileService=${fileServiceUrl.href} tenant=${tenant.id} fileType=${REALM_PERMISSIONS_REPORT} ` +
          `filename=${filename} fileId=${file?.id ?? '(unknown)'} urn=${file?.urn ?? '(unknown)'} bytes=${Buffer.byteLength(
            content,
          )}`,
      );
    }
    logger.info(
      `${LOG_PREFIX} report-stored runId=${report.runId} fileService=${fileServiceUrl.href} tenant=${tenant.id} ` +
        `files=${uploaded.join(',')}`,
      LOG_CONTEXT,
    );
    return true;
  } catch (err) {
    return notStored(step, describeKeycloakError(err));
  }
}

/**
 * Reviews who holds realm-management roles in every active tenant realm and core, logs each finding at its severity
 * (errors alert through the log alert rule) and stores a report in the file service. Read only; never rejects.
 */
export function createRealmPermissionsMonitorJob(props: RealmPermissionsMonitorJobProps) {
  const { logger, tenantRepository, createReader, getRules, now = () => new Date(), createRunId = uuidv4 } = props;
  let active = false;

  // The run in progress and its step, so a run failure names where it stopped.
  const state = { runId: '', step: '' };
  const logRunStep = (details: string) =>
    logger.info(`${LOG_PREFIX} run-step runId=${state.runId} step=${state.step} ${details}`, LOG_CONTEXT);

  const run = async () => {
    const started = now();
    state.runId = createRunId();
    const { runId } = state;
    logger.info(`${LOG_PREFIX} run-started runId=${runId} at=${started.toISOString()}`, LOG_CONTEXT);

    state.step = 'read-rules';
    const rules = await getRules();
    logRunStep(
      `excludedRealms=${rules.excludedRealms.length} allowedEmailDomains=${rules.allowedEmailDomains.join(',')} ` +
        `allowedServiceAccounts=${rules.allowedServiceAccounts.length}`,
    );

    state.step = 'list-tenants';
    const tenants = await tenantRepository.find({ statusEquals: 'active' });
    const realms = [...new Set([...tenants.map(({ realm }) => realm), CORE_REALM])].filter(
      (realm) => realm && realm !== MASTER_REALM,
    );
    const excluded = new Set(rules.excludedRealms);
    // Tenant realms are UUIDs, so each realm line also names its tenant.
    const tenantNames = new Map(tenants.map(({ realm, name }) => [realm, name]));
    logRunStep(
      `activeTenants=${tenants.length} realms=${realms.length} ` +
        `excluded=${realms.filter((realm) => excluded.has(realm)).length}`,
    );

    state.step = 'check-realms';
    const results: RealmResult[] = [];
    for (const [index, realm] of realms.entries()) {
      const tenantName = realm === CORE_REALM ? CORE_REALM : tenantNames.get(realm);
      const scope = `runId=${runId} realm=${realm} tenant=${JSON.stringify(tenantName ?? '(unknown)')}`;
      if (excluded.has(realm)) {
        logger.info(`${LOG_PREFIX} realm-excluded ${scope}`, LOG_CONTEXT);
        results.push(emptyRealmResult(realm, 'excluded'));
        continue;
      }

      const realmStarted = now();
      const logStep = (step: string, details = '') =>
        logger.info(`${LOG_PREFIX} realm-step ${scope} step=${step}${details ? ` ${details}` : ''}`, LOG_CONTEXT);
      // The step in progress, so a failure names where it stopped.
      let step = 'sign-in';
      logger.info(`${LOG_PREFIX} realm-started ${scope} position=${index + 1}/${realms.length}`, LOG_CONTEXT);
      try {
        const reader = await createReader(realm);
        logStep(step);
        step = SCAN_STEPS[0];
        const scan = await scanRealm(reader, realm, {
          isMonitored: (role) => isMonitored(rules, role),
          builtInClients: rules.builtInClients,
          maxClients: rules.maxClientsPerRealm,
          onStep: (done, details) => {
            logStep(done, details);
            step = SCAN_STEPS[SCAN_STEPS.indexOf(done) + 1] ?? 'evaluate';
          },
        });
        step = 'evaluate';
        const result = evaluateRealm(scan, rules);
        logStep(step);
        logRealm(logger, scope, result);
        if (result.truncated) {
          logger.warn(
            `${LOG_PREFIX} realm-truncated ${scope} clients=${scan.clientCount} scanned=${scan.clientsScanned}`,
            LOG_CONTEXT,
          );
        }
        const records = allRecords(result);
        const count = (severity: ReportedSeverity) => records.filter((r) => r.severity === severity).length;
        logger.info(
          `${LOG_PREFIX} realm-completed ${scope} status=${result.status} error=${count('error')} ` +
            `warn=${count('warn')} info=${count('info')} durationMs=${now().getTime() - realmStarted.getTime()}`,
          LOG_CONTEXT,
        );
        results.push(result);
      } catch (err) {
        const reason = describeKeycloakError(err);
        logger.error(`${LOG_PREFIX} realm-failed ${scope} step=${step} reason=${reason}`, LOG_CONTEXT);
        results.push(emptyRealmResult(realm, 'failed', reason));
      }
    }

    const failed = results.filter(({ status }) => status === 'failed').length;
    logRunStep(`checked=${results.length - failed} failed=${failed}`);

    state.step = 'store-report';
    const report: RunReport = {
      runId,
      checkedAt: started.toISOString(),
      allowedEmailDomains: rules.allowedEmailDomains,
      allowSubdomains: rules.allowSubdomains,
      realms: results,
    };
    const stored = await storeReport(props, report, reportStamp(started));

    const records = results.flatMap(allRecords);
    const severityCount = (severity: ReportedSeverity) => records.filter((r) => r.severity === severity).length;
    const statusCount = (status: RealmResult['status']) => results.filter((r) => r.status === status).length;
    logger.info(
      `${LOG_PREFIX} run-completed runId=${runId} realms=${results.length} error=${severityCount('error')} ` +
        `warn=${severityCount('warn')} info=${severityCount('info')} failed=${statusCount('failed')} ` +
        `truncated=${results.filter((r) => r.truncated).length} excluded=${statusCount('excluded')} ` +
        `stored=${stored} durationMs=${now().getTime() - started.getTime()}`,
      LOG_CONTEXT,
    );
  };

  return async (): Promise<void> => {
    // Nothing may escape: node-schedule doesn't handle a rejected job, and an unhandled rejection can stop the pod.
    try {
      if (active) {
        logger.warn(
          `${LOG_PREFIX} run-skipped runningRunId=${state.runId} runningStep=${state.step} ` +
            'reason=previous run is still in progress',
          LOG_CONTEXT,
        );
        return;
      }
      active = true;
      state.runId = '(not started)';
      state.step = 'start';
      try {
        await run();
      } catch (err) {
        logger.error(
          `${LOG_PREFIX} run-failed runId=${state.runId} step=${state.step} reason=${describeKeycloakError(err)}`,
          LOG_CONTEXT,
        );
      } finally {
        active = false;
      }
    } catch (err) {
      try {
        logger.error(`${LOG_PREFIX} run-failed runId=${state.runId} step=${state.step} reason=${err}`, LOG_CONTEXT);
      } catch {
        // The logger itself failed; there is nowhere left to report it.
      }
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

  props.logger.info(`${LOG_PREFIX} scheduled cron="${cron}" timeZone=${SCHEDULE_TIME_ZONE}`, LOG_CONTEXT);
  return job;
}
