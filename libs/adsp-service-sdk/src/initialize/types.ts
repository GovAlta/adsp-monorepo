import { RequestHandler } from 'express';
import { Strategy } from 'passport';
import { JwtFromRequestFunction } from 'passport-jwt';
import type { Logger } from 'winston';
import type { MeterProvider } from '@opentelemetry/sdk-metrics';
import type { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { TokenProvider } from '../access';
import type { AuditClientOptions, AuditService } from '../audit';
import { CombineConfiguration, ConfigurationConverter, ConfigurationService } from '../configuration';
import { ServiceDirectory } from '../directory';
import { ConfirmedEventService } from '../event';
import { PlatformHealthCheck } from '../healthCheck';
import { ServiceRegistration } from '../registration';
import { TenantService } from '../tenant';
import type { AutoInstrumentationOptions } from '../trace';
import { AdspId } from '../utils';

export interface LogOptions {
  logger?: Logger;
  logLevel?: string;
}

export interface TracingOptions {
  /**
   * OTLP exporter endpoint: URL of OTLP collector (e.g., http://otel-collector:4318).
   *
   * @type {string}
   * @memberof TracingOptions
   */
  endpoint: string;
  /**
   * Sample rate: Trace sampling rate (0.0 to 1.0).
   *
   * @type {number}
   * @memberof TracingOptions
   */
  sampleRate?: number;
  /**
   * Headers: Optional headers for OTLP exporter (e.g., authorization).
   *
   * @type {Record<string, string>}
   * @memberof TracingOptions
   */
  headers?: Record<string, string>;
  /**
   * Auto-instrumentation: HTTP, Express, Mongoose, PostgreSQL, Redis and amqplib spans, all on by
   * default. Set to false to turn all of them off, or set individual instrumentations to false,
   * e.g. `{ redis: false }`. Database statements are never recorded.
   *
   * @type {boolean | AutoInstrumentationOptions}
   * @memberof TracingOptions
   */
  autoInstrumentation?: boolean | AutoInstrumentationOptions;
}

export type TracingConfiguration = TracingOptions | string;

export interface MetricsOptions {
  /**
   * OTLP exporter endpoint: URL of OTLP collector (e.g., http://otel-collector:4318).
   *
   * @type {string}
   * @memberof MetricsOptions
   */
  endpoint: string;
  /**
   * Export interval in milliseconds for periodic metric export.
   *
   * @type {number}
   * @memberof MetricsOptions
   */
  exportIntervalMillis?: number;
  /**
   * Export timeout in milliseconds for periodic metric export.
   *
   * @type {number}
   * @memberof MetricsOptions
   */
  exportTimeoutMillis?: number;
  /**
   * Headers: Optional headers for OTLP exporter (e.g., authorization).
   *
   * @type {Record<string, string>}
   * @memberof MetricsOptions
   */
  headers?: Record<string, string>;
}

export type MetricsConfiguration = MetricsOptions | string;

export interface PlatformOptions extends ServiceRegistration {
  /**
   * Realm: Tenant realm of the service.
   *
   * The realm determines OIDC provider the service will use to verify and request access tokens.
   *
   * @type {string}
   * @memberof PlatformOptions
   */
  realm: string;
  /**
   * Client secret: Client secret of the service.
   *
   * This credential is used to retrieve access tokens for the service account of this service.
   *
   * @type {string}
   * @memberof PlatformOptions
   */
  clientSecret: string;
  /**
   * Directory URL: URL to the Directory of Services.
   *
   * The directory is used to look up other service and API URLs.
   *
   * @type {URL}
   * @memberof PlatformOptions
   */
  directoryUrl: URL;
  /**
   * Access service URL: URL to the Access Service.
   *
   * @type {URL}
   * @memberof PlatformOptions
   */
  accessServiceUrl: URL;
  /**
   * Ignore service audience: Skip verification of Service ID in token audience.
   *
   * This is generally not necessary. In most cases, use an audience mapper to include the required
   * audience in the access token.
   *
   * @type {boolean}
   * @memberof PlatformOptions
   */
  ignoreServiceAud?: boolean;
  /**
   * Configuration converter: Converter function for configuration; converted value is cached.
   *
   * @type {ConfigurationConverter}
   * @memberof PlatformOptions
   */
  configurationConverter?: ConfigurationConverter;
  /**
   * Combine configuration: Combine function for merging tenant and core configuration.
   *
   * Configuration can be stored in both a tenant specific context and a core (cross-tenant) context.
   * Provide a function to merge configuration retrieved in the two contexts. For example, tenant
   * configuration could override parts of the core configuration for the effective configuration.
   *
   * @type {CombineConfiguration}
   * @memberof PlatformOptions
   */
  combineConfiguration?: CombineConfiguration;
  /**
   * Enable configuration invalidation: Flag indicating if websocket connection should be used to
   * invalidate configuration cache on configuration updates.
   *
   * @type {boolean}
   * @memberof PlatformOptions
   */
  enableConfigurationInvalidation?: boolean;
  /**
   * Use long configuration TTL: Flag indicating if configuration should be cached with a long
   * TTL (10 hrs instead of 15 mins). Set to true to reduce time spent retrieving configuration.
   *
   * Note that this does not default to true when 'enableConfigurationInvalidation' is true.
   * Websocket invalidation can miss updates if it is disconnected at the time of the update, so
   * services should make design decision based on severity of stale configuration in context.
   *
   * @type {boolean}
   * @memberof PlatformOptions
   */
  useLongConfigurationCacheTTL?: boolean;
  /**
   * Additional extractors: Collection of additional JWT extractors for authentication strategies.
   *
   * @type {JwtFromRequestFunction[]}
   * @memberof PlatformOptions
   */
  additionalExtractors?: JwtFromRequestFunction[];
  /**
   * Tracing options: Configuration for OpenTelemetry tracing and OTLP span export.
   *
   * Accepts either a full tracing configuration object or a raw OTLP endpoint URL.
   *
   * @type {TracingConfiguration}
   * @memberof PlatformOptions
   */
  tracing?: TracingConfiguration;
  /**
   * Metrics options: Configuration for OpenTelemetry metrics and OTLP metric export.
   *
   * Accepts either a full metrics configuration object or a raw OTLP endpoint URL.
   *
   * @type {MetricsConfiguration}
   * @memberof PlatformOptions
   */
  metrics?: MetricsConfiguration;
  /**
   * Audit client options. Defaults to immediate single-event delivery.
   * Set batchSize greater than 1 to opt into client-side batching.
   */
  audit?: AuditClientOptions;
}

export interface PlatformServices {
  /**
   * Directory: Directory of services.
   *
   * @type {ServiceDirectory}
   * @memberof PlatformServices
   */
  directory: ServiceDirectory;
  /**
   * Tenant service: Service for accessing tenant information.
   *
   * @type {TenantService}
   * @memberof PlatformServices
   */
  tenantService: TenantService;
  /**
   * Configuration service: Service for accessing configuration.
   *
   * @type {ConfigurationService}
   * @memberof PlatformServices
   */
  configurationService: ConfigurationService;
  /**
   * Event service: Service for emitting domain events.
   *
   * `send` logs a send failure; `sendOrThrow` raises it to the caller.
   *
   * @type {ConfirmedEventService}
   * @memberof PlatformServices
   */
  eventService: ConfirmedEventService;
  /**
   * Audit service: Service for recording and querying audit events.
   *
   * @type {AuditService}
   * @memberof PlatformServices
   */
  auditService: AuditService;
}

export interface PlatformCapabilities extends PlatformServices {
  /**
   * Token provider: Provides service account access token.
   *
   * @type {TokenProvider}
   * @memberof PlatformCapabilities
   */
  tokenProvider: TokenProvider;
  /**
   * Core strategy: PassportJS strategy for core access tokens.
   *
   * Use this strategy to validate access tokens issued by the core realm (cross tenant).
   *
   * @type {Strategy}
   * @memberof PlatformCapabilities
   */
  coreStrategy: Strategy;
  /**
   * Tenant strategy: PassportJS strategy for tenant access tokens.
   *
   * Use this strategy to validate access tokens issued by tenant realms.
   *
   * @type {Strategy}
   * @memberof PlatformCapabilities
   */
  tenantStrategy: Strategy;
  /**
   * Tenant handler: Express middleware that sets req.tenant.
   *
   * @type {RequestHandler}
   * @memberof PlatformCapabilities
   */
  tenantHandler: RequestHandler;
  /**
   * Configuration handler: Express middleware that sets req.configuration.
   *
   * @type {RequestHandler}
   * @memberof PlatformCapabilities
   */
  configurationHandler: RequestHandler;
  /**
   * Health check: Function to retrieve platform health.
   *
   * @type {PlatformHealthCheck}
   * @memberof PlatformCapabilities
   */
  healthCheck: PlatformHealthCheck;
  /**
   * Clear cached: Function to clear the cached configuration.
   *
   * Configuration is cached with a TTL to mitigate stale cache issues. If the service
   * has a mechanism to detect configuration updates, such as a websocket connection,
   * use this function to invalidate the cache.
   *
   * @memberof PlatformCapabilities
   */
  clearCached: (tenantId: AdspId, serviceId: AdspId) => void;
  /**
   * Metrics handler: Request handler that write micro-benches of request times to
   * value service.
   *
   * Note that for platform services metrics are written to tenant contexts. Values are
   * only written if req.tenant is set by the tenantHandler before the response.
   *
   * @type {RequestHandler}
   * @memberof PlatformCapabilities
   */
  metricsHandler: RequestHandler;
  /**
   * Trace handler: Request handler that puts trace context into request context for
   * subsequent requests. See https://www.w3.org/TR/trace-context/
   * @type {RequestHandler}
   * @memberof PlatformCapabilities
   */
  traceHandler: RequestHandler;
  /**
   * Tracer provider: OpenTelemetry tracer provider for creating spans.
   *
   * Only available if tracing is enabled in platform options.
   *
   * @type {NodeTracerProvider}
   * @memberof PlatformCapabilities
   */
  tracerProvider?: NodeTracerProvider;
  /**
   * Meter provider: OpenTelemetry meter provider for creating metric instruments.
   *
   * Only available if metrics is enabled in platform options.
   *
   * @type {MeterProvider}
   * @memberof PlatformCapabilities
   */
  meterProvider?: MeterProvider;

  /**
   * Flush and shut down the telemetry providers.
   *
   * Registered on SIGTERM and SIGINT by the SDK, so most services need not call it. Await it from
   * your own signal handler if you call process.exit there: Node does not wait for async listeners,
   * so an immediate exit truncates the flush and discards buffered spans and metrics.
   */
  shutdownTelemetry: () => Promise<void>;
  /**
   * Logger used by SDK components.
   *
   * @type {Logger}
   * @memberof PlatformCapabilities
   */
  logger: Logger;
}
