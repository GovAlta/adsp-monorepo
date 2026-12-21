import {
  AdspId,
  adspId,
  AuditService,
  DomainEvent,
  EventService,
  hasRequiredRole,
  hasServiceRole,
  isAllowedTenant,
  isAllowedUser,
  UnauthorizedUserError,
  User,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import { createValidationHandler, InvalidOperationError, NotFoundError, decodeAfter } from '@core-services/core-common';
import { toAcceptedJob } from '@core-services/job-common';
import { RequestHandler, Router } from 'express';
import * as HttpStatusCodes from 'http-status-codes';
import { checkSchema, param, query } from 'express-validator';
import { Logger } from 'winston';
import { valueWritten } from '../events';
import { NamespaceEntity } from '../model';
import {
  EventResourceRollupRepository,
  ServiceMetricRollupJobRepository,
  ServiceMetricRollupRepository,
  ValuesRepository,
} from '../repository';
import {
  ExportServiceRoles,
  MetricCriteria,
  MetricInterval,
  ResourceRollupSource,
  ServiceUserRoles,
  Value,
  ValueCriteria,
  ValueOrder,
} from '../types';
import { getTrailingCompletedDayRange } from '../jobs/serviceMetricRollup';
import {
  failInterruptedServiceMetricRollupJobs,
  formatDay,
  SERVICE_METRIC_ROLLUP_JOB_FAILED,
  runServiceMetricRollupJob,
} from '../jobs/serviceMetricRollupRun';
import { eventResourceRollupSources } from '../serviceMetricRollupMappings';
import { parseMetricCriteria } from './metricCriteria';
import { parsePayloadSearchQuery, validatePayloadSearchQuery } from './payloadSearch';

interface ValueRouterProps {
  logger: Logger;
  repository: ValuesRepository;
  serviceMetricRollupRepository: ServiceMetricRollupRepository;
  serviceMetricRollupTrailingDays: number;
  serviceMetricRollupJobRepository: ServiceMetricRollupJobRepository;
  serviceMetricRollupJobTimeoutMinutes: number;
  eventResourceRollupRepository: EventResourceRollupRepository;
  eventService: EventService;
  auditService: AuditService;
}

const mapValue = (value: Value) => {
  if (value) {
    const { tenantId: _tenantId, ...result } = value;

    return result;
  } else {
    return null;
  }
};

export const readValues: RequestHandler = async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const user = req.user;
    const { namespace } = req.params;

    if (!tenant && !user.isCore) {
      throw new InvalidOperationError('Tenant context is required for operation.');
    }

    const [namespaces] = await req.getConfiguration<Record<string, NamespaceEntity>>();
    const entity = namespaces?.[namespace];
    if (!entity) {
      throw new NotFoundError('namespace', namespace);
    }

    const names = req.query.names
      ? (req.query.names as string).split(',').map((name) => name.trim())
      : Object.keys(entity.definitions);

    let results: { name: string; value: Value }[] = await Promise.all(
      names.map(async (name) => {
        const result = entity.definitions[name] && (await entity.definitions[name].readValues(user, tenant?.id, 1));
        if (!result) return null;
        return {
          name,
          value: result && result.results[0],
        };
      }),
    );

    results = results.filter((name) => {
      return name !== null;
    });

    if (results.length === 0) {
      throw new NotFoundError('names within namespace', namespace);
    }

    res.send({
      [namespace]: results.reduce((v, c) => ({ ...v, [c.name]: mapValue(c.value) }), {}),
    });
  } catch (err) {
    next(err);
  }
};

export function readValue(repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = req.tenant;
      const user = req.user;
      const { namespace, name } = req.params;
      const {
        top: topValue,
        after,
        timestampMax: timestampMaxValue,
        timestampMin: timestampMinValue,
        context: contextValue,
        correlationId,
        value,
        url,
        order,
      } = req.query;

      if (!tenant && !user.isCore) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      if (
        !isAllowedTenant(user, tenant?.id, true) ||
        !hasServiceRole(user, [ServiceUserRoles.Reader, ExportServiceRoles.ExportJob])
      ) {
        throw new UnauthorizedUserError('read values', user);
      }

      const top = topValue ? parseInt(topValue as string) : 10;
      const criteria: ValueCriteria = {
        namespace,
        name,
        timestampMax: timestampMaxValue ? new Date(timestampMaxValue as string) : null,
        timestampMin: timestampMinValue ? new Date(timestampMinValue as string) : null,
        context: contextValue ? JSON.parse(contextValue as string) : null,
        correlationId: correlationId as string,
        tenantId: tenant?.id,
        value: value as string,
        url: url as string,
        ...parsePayloadSearchQuery(req.query),
      };

      const result = await repository.readValues(top, after as string, criteria, (order as ValueOrder) || 'desc');
      res.send({
        [namespace]: {
          [name]: result.results.map(mapValue),
        },
        page: result.page,
      });
    } catch (err) {
      next(err);
    }
  };
}

export function countValue(repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = req.tenant;
      const user = req.user;
      const { namespace, name } = req.params;
      const {
        timestampMax: timestampMaxValue,
        timestampMin: timestampMinValue,
        context: contextValue,
        correlationId,
      } = req.query;

      if (!tenant) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      if (!isAllowedTenant(user, tenant.id, true) || !hasServiceRole(user, ServiceUserRoles.Reader)) {
        throw new UnauthorizedUserError('read values', user);
      }

      const criteria: ValueCriteria = {
        namespace,
        name,
        timestampMax: timestampMaxValue ? new Date(timestampMaxValue as string) : null,
        timestampMin: timestampMinValue ? new Date(timestampMinValue as string) : null,
        context: contextValue ? JSON.parse(contextValue as string) : null,
        correlationId: correlationId as string,
        tenantId: tenant.id,
      };

      const count = await repository.countValues(criteria);
      res.send({
        namespace,
        name,
        count,
      });
    } catch (err) {
      next(err);
    }
  };
}

export function readMetrics(repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = req.tenant;
      const user = req.user as User;
      const { namespace, name } = req.params;
      const { interval: intervalValue, criteria: criteriaValue, top: topValue, after } = req.query;
      const interval = (intervalValue as string) || 'daily';
      const { intervalMin, intervalMax, metricLike } = parseMetricCriteria(criteriaValue);

      const criteria: MetricCriteria = {
        interval: interval as MetricInterval,
        intervalMax,
        intervalMin,
        metricLike,
      };
      const top = topValue ? parseInt(topValue as string) : 100;

      if (!tenant) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      if (!isAllowedTenant(user, tenant.id, true) || !hasServiceRole(user, ServiceUserRoles.Reader)) {
        throw new UnauthorizedUserError('read values', user);
      }

      const result = await repository.readMetrics(tenant.id, namespace, name, top, after as string, criteria);
      res.send(result);
    } catch (err) {
      next(err);
    }
  };
}

export function readMetric(repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = req.tenant;
      const user = req.user as User;
      const { namespace, name, metric } = req.params;
      const { interval: intervalValue, criteria: criteriaValue, top: topValue, after } = req.query;
      const interval = (intervalValue as string) || 'daily';
      const { intervalMin, intervalMax } = parseMetricCriteria(criteriaValue);

      const criteria: MetricCriteria = {
        interval: interval as MetricInterval,
        intervalMax,
        intervalMin,
      };
      const top = topValue ? parseInt(topValue as string) : 100;

      if (!tenant) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      if (!isAllowedTenant(user, tenant.id, true) || !hasServiceRole(user, ServiceUserRoles.Reader)) {
        throw new UnauthorizedUserError('read values', user);
      }

      const result = await repository.readMetric(tenant.id, namespace, name, metric, top, after as string, criteria);
      res.send(result);
    } catch (err) {
      next(err);
    }
  };
}

export function readPlatformMetrics(repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user as User;
      const { namespace, name } = req.params;
      const { interval: intervalValue, criteria: criteriaValue } = req.query;
      const interval = (intervalValue as string) || 'daily';
      const { intervalMin, intervalMax, metricLike } = parseMetricCriteria(criteriaValue);

      const criteria: MetricCriteria = {
        interval: interval as MetricInterval,
        intervalMax,
        intervalMin,
        metricLike,
      };

      // Platform metrics reveal data across every tenant, so this is restricted to core users with
      // the dedicated role; the tenant-scoped value-reader role does not carry this permission.
      if (!user?.isCore || !hasRequiredRole(user, ServiceUserRoles.PlatformMetricsReader)) {
        throw new UnauthorizedUserError('read platform metrics', user);
      }

      const result = await repository.readPlatformMetrics(namespace, name, criteria);
      res.send(result);
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Count the distinct resources (such as PDF templates) a tenant's events named over a period.
 *
 * Only the sources the rollup maintains are accepted, and only their own event names: the rollup has
 * rows for nothing else, so any other combination would silently read as fewer resources than there
 * are.
 */
export function countDistinctEventResources(
  repository: EventResourceRollupRepository,
  sources: ResourceRollupSource[] = eventResourceRollupSources,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = req.tenant;
      const user = req.user as User;
      const {
        namespace,
        contextKey,
        names: namesValue,
        intervalMin: intervalMinValue,
        intervalMax: intervalMaxValue,
      } = req.query as Record<string, string>;

      if (!tenant) {
        throw new InvalidOperationError('Tenant context is required for operation.');
      }

      if (!isAllowedTenant(user, tenant.id, true) || !hasServiceRole(user, ServiceUserRoles.Reader)) {
        throw new UnauthorizedUserError('read values', user);
      }

      const source = sources.find(
        (candidate) => candidate.namespace === namespace && candidate.contextKey === contextKey,
      );
      if (!source) {
        throw new InvalidOperationError(`Distinct ${contextKey} is not rolled up for ${namespace} events.`);
      }

      const names = namesValue ? namesValue.split(',').map((name) => name.trim()) : source.names;
      const unknownNames = names.filter((name) => !source.names.includes(name));
      if (unknownNames.length > 0) {
        throw new InvalidOperationError(`Events ${unknownNames.join(', ')} are not rolled up for ${namespace}.`);
      }

      const from = new Date(intervalMinValue);
      const to = new Date(intervalMaxValue);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        throw new InvalidOperationError('intervalMin and intervalMax must be ISO 8601 timestamps.');
      }
      if (from >= to) {
        throw new InvalidOperationError('intervalMin must be before intervalMax.');
      }
      // No cap on the span: the days coverage holds cost the same however many there are, and only
      // what the backfill has not reached yet is read from the event log. The repository bounds that
      // read with a statement timeout instead, since it is the actual cost a cap would guess at.

      const count = await repository.countDistinct({
        tenant: tenant.id.toString(),
        namespace,
        names,
        contextKey,
        from,
        to,
      });

      res.send({
        namespace,
        contextKey,
        names,
        intervalMin: from.toISOString(),
        intervalMax: to.toISOString(),
        count,
      });
    } catch (err) {
      next(err);
    }
  };
}

export const assertUserCanWrite: RequestHandler = async (req, _res, next) => {
  try {
    const user = req.user;
    const { tenantId: tenantIdValue } = req.body;

    // Use the specified tenantId or the tenant resolved by the tenant handler.
    const tenantId = tenantIdValue ? AdspId.parse(tenantIdValue as string) : req.tenant?.id || user.tenantId;

    if (!tenantId) {
      throw new InvalidOperationError('Cannot write value without tenant context');
    }

    if (!isAllowedTenant(user, tenantId, true) || !hasServiceRole(user, ServiceUserRoles.Writer)) {
      throw new UnauthorizedUserError('write value', user);
    }

    req['tenantId'] = tenantId;
    next();
  } catch (err) {
    next(err);
  }
};

export function writeValue(logger: Logger, eventService: EventService, repository: ValuesRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { namespace, name } = req.params;
      const tenantId: AdspId = req['tenantId'];

      logger.debug(`Processing write value ${namespace}:${name}...`, {
        context: 'value-router',
        tenantId: tenantId?.toString(),
        user: formatUserForLog(user),
      });

      let namespaces: Record<string, NamespaceEntity>;
      try {
        [namespaces] = await req.getConfiguration<Record<string, NamespaceEntity>>(tenantId);
      } catch (err) {
        // Catch and log error on configuration retrieval.
        // The value service is biased to writing the value even if the definition retrieval fails.
        logger.warn(
          `Error encountered retrieving value configuration; value will be written without definition: ${err}`,
          {
            context: 'value-router',
            tenantId: tenantId?.toString(),
            user: formatUserForLog(user),
          },
        );
      }

      const valuesToWrite = Array.isArray(req.body) ? req.body : [req.body];
      const events: DomainEvent[] = [];
      const prepared = valuesToWrite
        .map((valueToWrite) => {
          try {
            const { tenantId: _tenantId, timestamp: timestampValue, ...value } = valueToWrite;

            // Handle either value write with envelop included or not.
            let valueRecord: Omit<Value, 'tenantId'> =
              (value as Value).value === undefined
                ? {
                    context: {},
                    correlationId: null,
                    timestamp: new Date(),
                    value,
                  }
                : {
                    ...value,
                    timestamp: timestampValue ? new Date(timestampValue) : new Date(),
                  };

            // Write via the definition (which will validate) or directly if there is no definition.
            const definition = namespaces?.[namespace]?.definitions[name];
            if (definition) {
              valueRecord = definition.prepareWrite(tenantId, valueRecord);

              if (definition.sendWriteEvent) {
                events.push(valueWritten(req.user, namespace, name, { tenantId, ...valueRecord }));
              }
            }

            return valueRecord;
          } catch (err) {
            logger.warn(`Error encountered writing value ${namespace}:${name}: ${err}`, {
              context: 'value-router',
              tenantId: tenantId?.toString(),
              user: formatUserForLog(user),
            });

            return;
          }
        })
        .filter((value) => !!value);

      const results = await repository.writeValues(namespace, name, tenantId, prepared);
      for (const event of events) {
        eventService.send(event);
      }

      logger.info(
        `${results.length} of ${valuesToWrite.length} requested values for ${namespace}:${name} written by ${formatUserForLog(user)}.`,
        {
          context: 'value-router',
          tenantId: tenantId?.toString(),
          user: formatUserForLog(user),
        },
      );

      // Return an array if the original write is an array.
      if (Array.isArray(req.body)) {
        res.send(results.map(mapValue));
      } else {
        res.send(mapValue(results[0]));
      }
    } catch (err) {
      next(err);
    }
  };
}

const VALUE_SERVICE_ID = adspId`urn:ads:platform:value-service`;
const ROLLUP_JOBS_PATH = '/service-metric-rollups/jobs';

export function runServiceMetricRollup(
  logger: Logger,
  repository: ServiceMetricRollupRepository,
  jobRepository: ServiceMetricRollupJobRepository,
  trailingDays: number,
  auditService: AuditService,
  jobTimeoutMinutes: number,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user as User;
      const { start: startValue, end: endValue, tenantId: tenantIdValue } = req.body || {};

      if (!isAllowedTenant(user, null, true) || !hasServiceRole(user, ServiceUserRoles.Writer)) {
        throw new UnauthorizedUserError('run service metric rollup', user);
      }

      const range =
        startValue || endValue
          ? {
              start: toStartOfUtcDay(new Date(startValue || endValue)),
              end: toStartOfUtcDay(new Date(endValue || startValue)),
            }
          : getTrailingCompletedDayRange(trailingDays);

      const lastCompletedDay = toStartOfUtcDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
      if (range.start > range.end) {
        throw new InvalidOperationError('Rollup start date must be before or equal to end date.');
      }
      if (range.end > lastCompletedDay) {
        throw new InvalidOperationError('Cannot roll up the current partial day or a future day.');
      }

      const tenant: string | undefined = (user.isCore ? tenantIdValue : user.tenantId?.toString()) || undefined;

      // A job left behind by a stopped replica would otherwise block every overlapping run until the next restart.
      await failInterruptedServiceMetricRollupJobs(jobRepository, logger, jobTimeoutMinutes);
      const inProgress = await jobRepository.findActiveOverlap(range, tenant);
      if (inProgress) {
        // The job is only named to a caller who could read it: a tenant user cannot read a core all-tenant run.
        const visible = user.isCore || inProgress.tenant === tenant;
        throw new InvalidOperationError(
          `A service metric rollup over an overlapping range is already in progress${visible ? ` (job ${inProgress.id})` : ''}.`,
          { statusCode: HttpStatusCodes.CONFLICT },
        );
      }

      const job = await jobRepository.create({ tenant, createdBy: { id: user.id, name: user.name || user.id }, range });

      // ?wait=true keeps the original synchronous contract for existing callers: the request waits for the run
      // and responds 200 with the rollup count. The run is still tracked as a job, so overlap checks apply.
      if (req.query.wait === 'true') {
        await runServiceMetricRollupJob({ logger, repository, jobRepository, auditService, user, job });
        const finished = await jobRepository.get(job.id);
        if (finished?.status !== 'completed') {
          throw new Error(finished?.error || SERVICE_METRIC_ROLLUP_JOB_FAILED);
        }
        res.send({
          start: formatDay(range.start),
          end: formatDay(range.end),
          tenant: tenant || null,
          rollups: finished.rollups ?? 0,
        });
        return;
      }

      const { location, body } = toAcceptedJob(VALUE_SERVICE_ID, '/value/v1', ROLLUP_JOBS_PATH, job);
      res.status(HttpStatusCodes.ACCEPTED).location(location).send(body);

      // Not awaited: the run outlives the request, and the job record carries its outcome.
      void runServiceMetricRollupJob({ logger, repository, jobRepository, auditService, user, job });
    } catch (err) {
      next(err);
    }
  };
}

export function getServiceMetricRollupJob(
  logger: Logger,
  jobRepository: ServiceMetricRollupJobRepository,
  jobTimeoutMinutes: number,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user as User;
      const { jobId } = req.params;

      let job = await jobRepository.get(jobId);
      // A tenant user can only see their own tenant's jobs; anything else reads as not found.
      if (!job || (!user.isCore && (!job.tenant || job.tenant !== user.tenantId?.toString()))) {
        throw new NotFoundError('service metric rollup job', jobId);
      }
      if (job.createdBy.id !== user.id && !isAllowedUser(user, null, ServiceUserRoles.Writer, true)) {
        throw new UnauthorizedUserError('read service metric rollup job', user);
      }
      // A poller should learn that a job outlived the timeout without waiting for a restart or another run.
      // This runs only after the access checks, so a caller who can't read the job can't change it either.
      if (job.status === 'queued' || job.status === 'running') {
        if (
          (await failInterruptedServiceMetricRollupJobs(jobRepository, logger, jobTimeoutMinutes, new Date(), job.id)) >
          0
        ) {
          job = (await jobRepository.get(jobId)) ?? job;
        }
      }

      res.send({
        urn: `${VALUE_SERVICE_ID}:v1:${ROLLUP_JOBS_PATH}/${job.id}`,
        id: job.id,
        status: job.status,
        start: formatDay(job.range.start),
        end: formatDay(job.range.end),
        tenant: job.tenant ?? null,
        createdBy: job.createdBy,
        createdAt: job.createdAt.toISOString(),
        updatedAt: job.updatedAt.toISOString(),
        result: job.status === 'completed' ? { rollups: job.rollups ?? 0 } : null,
        error: job.error ?? null,
      });
    } catch (err) {
      next(err);
    }
  };
}

function toStartOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export const createValueRouter = ({
  logger,
  repository,
  serviceMetricRollupRepository,
  serviceMetricRollupTrailingDays,
  serviceMetricRollupJobRepository,
  serviceMetricRollupJobTimeoutMinutes,
  eventResourceRollupRepository,
  eventService,
  auditService,
}: ValueRouterProps): Router => {
  const valueRouter = Router();

  const validateNamespaceNameHandler = createValidationHandler(
    ...checkSchema(
      {
        namespace: { isString: true, isLength: { options: { min: 1, max: 50 } } },
        name: { isString: true, isLength: { options: { min: 1, max: 50 } } },
      },
      ['params'],
    ),
  );

  valueRouter.get(
    '/:namespace/values',
    createValidationHandler(
      param('namespace').isString().isLength({ min: 1, max: 50 }),
      query('names').optional().isString(),
    ),
    readValues,
  );

  valueRouter.post(
    '/service-metric-rollups/run',
    createValidationHandler(
      ...checkSchema(
        {
          start: { optional: true, isISO8601: true },
          end: { optional: true, isISO8601: true },
          tenantId: { optional: true, isString: true },
        },
        ['body'],
      ),
      query('wait').optional().isIn(['true', 'false']),
    ),
    runServiceMetricRollup(
      logger,
      serviceMetricRollupRepository,
      serviceMetricRollupJobRepository,
      serviceMetricRollupTrailingDays,
      auditService,
      serviceMetricRollupJobTimeoutMinutes,
    ),
  );

  valueRouter.get(
    `${ROLLUP_JOBS_PATH}/:jobId`,
    createValidationHandler(param('jobId').isUUID()),
    getServiceMetricRollupJob(logger, serviceMetricRollupJobRepository, serviceMetricRollupJobTimeoutMinutes),
  );

  valueRouter.get(
    '/event-resources/distinct-count',
    createValidationHandler(
      ...checkSchema(
        {
          namespace: { isString: true, isLength: { options: { min: 1, max: 50 } } },
          contextKey: { isString: true, isLength: { options: { min: 1, max: 50 } } },
          names: { optional: true, isString: true },
          intervalMin: { isISO8601: true },
          intervalMax: { isISO8601: true },
        },
        ['query'],
      ),
    ),
    countDistinctEventResources(eventResourceRollupRepository),
  );

  valueRouter.get(
    '/:namespace/values/:name',
    validateNamespaceNameHandler,
    createValidationHandler(
      ...checkSchema(
        {
          top: { optional: true, isInt: { options: { min: 1, max: 5000 } } },
          after: { optional: true, isString: true, custom: { options: (value) => !isNaN(decodeAfter(value)) } },
          order: { optional: true, isIn: { options: [['asc', 'desc']] } },
          correlationId: { optional: true, isString: true },
          context: { optional: true, isJSON: true },
          timestampMin: { optional: true, isISO8601: true },
          timestampMax: { optional: true, isISO8601: true },
        },
        ['query'],
      ),
      query('payloadPath').custom((_value, { req }) => validatePayloadSearchQuery(req.query)),
    ),
    readValue(repository),
  );

  valueRouter.get(
    '/:namespace/values/:name/count',
    validateNamespaceNameHandler,
    createValidationHandler(
      ...checkSchema(
        {
          correlationId: { optional: true, isString: true },
          context: { optional: true, isJSON: true },
          timestampMin: { optional: true, isISO8601: true },
          timestampMax: { optional: true, isISO8601: true },
        },
        ['query'],
      ),
    ),
    countValue(repository),
  );

  valueRouter.get(
    '/:namespace/values/:name/metrics',
    validateNamespaceNameHandler,
    createValidationHandler(
      query('interval').optional().isString(),
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        }),
    ),
    readMetrics(repository),
  );

  valueRouter.get(
    '/:namespace/values/:name/platform-metrics',
    validateNamespaceNameHandler,
    createValidationHandler(query('interval').optional().isString(), query('criteria').optional().isString()),
    readPlatformMetrics(repository),
  );

  valueRouter.get(
    '/:namespace/values/:name/metrics/:metric',
    createValidationHandler(
      ...checkSchema(
        {
          namespace: { isString: true, isLength: { options: { min: 1, max: 50 } } },
          name: { isString: true, isLength: { options: { min: 1, max: 50 } } },
          metric: { isString: true, isLength: { options: { min: 1, max: 100 } } },
        },
        ['params'],
      ),
      query('interval').optional().isString(),
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        }),
    ),
    readMetric(repository),
  );

  valueRouter.post(
    '/:namespace/values/:name',
    assertUserCanWrite,
    validateNamespaceNameHandler,
    createValidationHandler(
      ...checkSchema(
        {
          timestamp: {
            optional: true,
            isISO8601: true,
          },
          context: {
            optional: { options: { nullable: true } },
            isObject: true,
          },
          correlationId: {
            optional: { options: { nullable: true } },
            isString: true,
          },
        },
        ['body'],
      ),
    ),
    writeValue(logger, eventService, repository),
  );

  return valueRouter;
};
