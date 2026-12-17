import { hostname } from 'os';
import type { Logger } from 'winston';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { BatchSpanProcessor, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base';
import { registerTelemetryShutdown } from './telemetryShutdown';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { createRealmStrategy, createTenantStrategy, createTokenProvider } from '../access';
import { auditDefinitions, createAuditService } from '../audit';
import { createConfigurationHandler, createConfigurationService } from '../configuration';
import { createDirectory } from '../directory';
import { createEventService } from '../event';
import { createHealthCheck } from '../healthCheck';
import { createMetricsHandler, initializeBenchmarkMetrics, initializeCacheMetrics } from '../metrics';
import { HttpDurationExemplars, httpDurationExemplars } from '../metrics/httpDurationExemplars';
import { initializeJobMetrics } from '../jobs';
import { createServiceRegistrar } from '../registration';
import { createTenantHandler, createTenantService } from '../tenant';
import {
  configureAutoInstrumentation,
  createTraceHandler,
  disableAutoInstrumentation,
  StatementRedactionSpanProcessor,
} from '../trace';
import { LogOptions, PlatformCapabilities, PlatformOptions, PlatformServices } from './types';
import { AdspId, assertAdspId, createLogger } from '../utils';

function normalizeTelemetryOptions<T extends { endpoint: string }>(options?: T | string): T | undefined {
  if (!options) {
    return undefined;
  }

  return typeof options === 'string' ? ({ endpoint: options } as T) : options;
}

export async function initializePlatform(
  {
    realm,
    serviceId,
    clientSecret,
    directoryUrl,
    accessServiceUrl,
    ignoreServiceAud,
    configurationConverter,
    combineConfiguration,
    enableConfigurationInvalidation,
    useLongConfigurationCacheTTL,
    additionalExtractors,
    tracing,
    metrics,
    audit,
    ...registration
  }: PlatformOptions,
  logOptions: Logger | LogOptions,
  service?: Partial<PlatformServices>,
): Promise<PlatformCapabilities> {
  assertAdspId(serviceId, null, 'service');

  const logger =
    ('debug' in logOptions ? logOptions : logOptions?.logger) ||
    createLogger(serviceId.toString(), (logOptions as LogOptions)?.logLevel);

  const tokenProvider = createTokenProvider({ logger, serviceId, clientSecret, accessServiceUrl, realm });
  const directory = service?.directory || createDirectory({ logger, directoryUrl });

  // Invalid or duplicate audit action names fail initialization rather than only the asynchronous registration.
  if (registration.auditActions) {
    auditDefinitions(registration.auditActions);
  }

  // Initialization is not dependent on registration, so registration completes asynchronously.
  const registrar = createServiceRegistrar({ logger, directory, tokenProvider });
  const registered = registrar
    .register({ ...registration, serviceId })
    .catch((err) => logger.warn(`Error encountered during service registration. ${err}`));

  const tenantService = service?.tenantService || createTenantService({ logger, directory, tokenProvider });
  const tenantHandler = createTenantHandler(tenantService);

  const coreStrategy = await createRealmStrategy({
    realm: 'core',
    logger,
    serviceId,
    accessServiceUrl,
    tenantService,
    ignoreServiceAud,
    additionalExtractors,
  });

  const tenantStrategy =
    realm === 'core'
      ? createTenantStrategy({
          logger,
          serviceId,
          accessServiceUrl,
          tenantService,
          ignoreServiceAud,
          additionalExtractors,
        })
      : await createRealmStrategy({
          realm,
          logger,
          serviceId,
          accessServiceUrl,
          tenantService,
          ignoreServiceAud,
          additionalExtractors,
        });

  let configurationService = service?.configurationService;
  let clearCached = function (_tenantId: AdspId, _serviceId: AdspId) {
    // no-op implementation for when configuration is externally provided.
  };
  if (!configurationService) {
    const configServiceImpl = createConfigurationService({
      serviceId,
      logger,
      directory,
      tokenProvider,
      useNamespace: registration.configuration?.useNamespace || false,
      converter: configurationConverter,
      combine: combineConfiguration,
      enableConfigurationInvalidation,
      useLongConfigurationCacheTTL,
    });
    configurationService = configServiceImpl;

    clearCached = function (tenantId: AdspId, serviceId: AdspId) {
      configServiceImpl.clearCached(tenantId, serviceId.namespace, serviceId.service);
    };
  }

  const configurationHandler = createConfigurationHandler(tokenProvider, configurationService, serviceId);

  const eventService =
    service?.eventService ||
    createEventService({
      isCore: realm === 'core',
      logger,
      serviceId,
      directory,
      tokenProvider,
      events: registration.events,
    });

  // Skip health checks on anything that's injected or anything not configured (assumed not used).
  const excludedHealthChecks = {
    directory: !!service?.directory,
    tenant: !!service?.tenantService,
    configuration: !!service?.configurationService || !registration.configurationSchema,
    event: !!service?.eventService || !registration.events || !registration.events.length,
  };

  const serviceName = serviceId.service;
  const serviceVersion = '1.0.0';
  // Providers no longer merge the default resource in @opentelemetry/sdk-* 2.x, so merge it explicitly to
  // retain the telemetry.sdk.* attributes that downstream collectors convert to metric labels.
  const resource = defaultResource().merge(
    resourceFromAttributes({
      'service.name': serviceName,
      'service.version': serviceVersion,
      // Without it, replicas send identical label sets and their series overwrite each other in the collector.
      // On OpenShift the host name is the pod name.
      'service.instance.id': process.env.OTEL_SERVICE_INSTANCE_ID?.trim() || hostname(),
    }),
  );
  const tracingOptions = normalizeTelemetryOptions(tracing);
  const metricsOptions = normalizeTelemetryOptions(metrics);

  let meterProvider: MeterProvider | undefined;
  if (metricsOptions) {
    try {
      const exemplars = tracingOptions ? new HttpDurationExemplars() : undefined;
      const config = { url: `${metricsOptions.endpoint}/v1/metrics`, headers: metricsOptions.headers };
      const metricReader = new PeriodicExportingMetricReader({
        exporter: exemplars ? exemplars.createExporter(config) : new OTLPMetricExporter(config),
        exportIntervalMillis: metricsOptions.exportIntervalMillis ?? 60000,
        exportTimeoutMillis: metricsOptions.exportTimeoutMillis ?? 30000,
      });

      meterProvider = new MeterProvider({
        resource,
        readers: [metricReader],
      });
      if (exemplars) {
        httpDurationExemplars.set(meterProvider, exemplars);
      }

      // Explicitly initialize benchmark metrics with the configured provider to avoid race conditions.
      initializeBenchmarkMetrics(meterProvider);
      initializeCacheMetrics(meterProvider);
      initializeJobMetrics(meterProvider);

      logger.info(`OpenTelemetry metrics initialized: ${serviceName} -> ${metricsOptions.endpoint}`);
    } catch (err) {
      logger.warn(
        `Failed to initialize OpenTelemetry metrics: ${err instanceof Error ? err.message : String(err)}. Metrics disabled.`,
      );
      meterProvider = undefined;
    }
  }

  const metricsHandler = await createMetricsHandler(
    serviceId,
    logger,
    tokenProvider,
    directory,
    undefined,
    meterProvider,
  );

  const auditService =
    service?.auditService ||
    createAuditService({
      ...audit,
      isCore: realm === 'core',
      logger,
      serviceId,
      directory,
      tokenProvider,
      // Only wait on registration that includes the action catalog.
      ready: registration.auditActions ? registered : undefined,
      meterProvider,
    });

  const healthCheck = createHealthCheck(
    logger,
    accessServiceUrl,
    directoryUrl,
    directory,
    excludedHealthChecks,
    meterProvider,
  );

  // Initialize tracer provider if tracing config is provided
  let tracerProvider: NodeTracerProvider | undefined;
  if (tracingOptions) {
    try {
      const endpoint = tracingOptions.endpoint;
      const sampleRate = tracingOptions.sampleRate ?? 1.0;

      const exporter = new OTLPTraceExporter({
        url: `${endpoint}/v1/traces`,
        headers: tracingOptions.headers,
      });

      // Create tracer provider with semantic attributes and its span processors.
      tracerProvider = new NodeTracerProvider({
        sampler: new TraceIdRatioBasedSampler(sampleRate),
        resource,
        spanProcessors: [
          new StatementRedactionSpanProcessor(),
          new BatchSpanProcessor(exporter, {
            maxQueueSize: 2048,
            maxExportBatchSize: 512,
            scheduledDelayMillis: 5000,
            exportTimeoutMillis: 30000,
          }),
        ],
      });

      // Configure instrumentation before registering, so a failure leaves no provider exporting spans.
      const instrumentations = configureAutoInstrumentation(tracingOptions.autoInstrumentation);

      tracerProvider.register();

      logger.info(
        `OpenTelemetry tracing initialized: ${serviceName} → ${endpoint} ` +
          `(auto-instrumentation: ${instrumentations.join(', ') || 'none'})`,
      );
    } catch (err) {
      logger.warn(
        `Failed to initialize OpenTelemetry tracing: ${err instanceof Error ? err.message : String(err)}. Tracing disabled.`,
      );
      // Not reachable through shutdownTelemetry once cleared, so shut it down here.
      tracerProvider
        ?.shutdown()
        .catch((shutdownErr) => logger.warn(`Failed to shut down OpenTelemetry tracing. ${shutdownErr}`));
      tracerProvider = undefined;
    }
  }

  if (!tracerProvider) {
    // Instrumentation may have been enabled on import (see trace/register.ts); unpatch if tracing is off.
    disableAutoInstrumentation();
  }

  // Note: Sample rate is not currently used in the SDK.
  const traceHandler = createTraceHandler({ logger, tracerProvider });

  const shutdownTelemetry = registerTelemetryShutdown({ tracerProvider, meterProvider }, logger);

  return {
    shutdownTelemetry,
    tokenProvider,
    coreStrategy,
    tenantService,
    tenantStrategy,
    tenantHandler,
    configurationService,
    configurationHandler,
    eventService,
    auditService,
    directory,
    healthCheck,
    clearCached,
    metricsHandler,
    traceHandler,
    tracerProvider,
    meterProvider,
    logger,
  };
}
