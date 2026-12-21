import { trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import { AxiosError } from 'axios';
import type { Logger } from 'winston';
import * as winston from 'winston';
import TransportStream = require('winston-transport');
import { createLogger } from './logging';

const SERVICE = 'characterization-service';
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const ANSI_PATTERN = `${String.fromCharCode(27)}\\[[0-9;]*m`;
const ANSI = new RegExp(ANSI_PATTERN, 'g');
const LOKI_ERROR_PREFIX = new RegExp(`^(${ANSI_PATTERN})?error(${ANSI_PATTERN})?:\\s`);
const LOKI_CRITICAL_PREFIX = new RegExp(`^(${ANSI_PATTERN})?(critical|alert)(${ANSI_PATTERN})?:\\s`);
const SYNTHETIC_SECRET = 'synthetic-secret-sentinel-5808';
const IDENTIFIABLE_SECRET_FRAGMENT = 'secret-sentinel-5808';
const MESSAGE = Symbol.for('message');
const LEVEL = Symbol.for('level');
const SPLAT = Symbol.for('splat');

interface CapturedLogger {
  logger: Logger;
  info: Array<Record<PropertyKey, unknown>>;
  output: string[];
}

const activeLoggers: Logger[] = [];

class CaptureTransport extends TransportStream {
  constructor(
    private readonly info: Array<Record<PropertyKey, unknown>>,
    private readonly output: string[],
  ) {
    super();
  }

  log(info: Record<PropertyKey, unknown>, callback: () => void): void {
    this.info.push(info);
    this.output.push(info[MESSAGE] as string);
    callback();
  }
}

function createCapturedLogger(level = 'verbose'): CapturedLogger {
  const info: Array<Record<PropertyKey, unknown>> = [];
  const output: string[] = [];
  const logger = createLogger(SERVICE, level);

  logger.clear();
  logger.add(new CaptureTransport(info, output));
  activeLoggers.push(logger);

  return { logger, info, output };
}

function stripAnsi(value: string): string {
  return value.replace(ANSI, '');
}

function readMetadata(line: string, message: string): Record<string, unknown> {
  const plain = stripAnsi(line);
  const marker = `: ${message} `;
  const start = plain.indexOf(marker);

  expect(start).toBeGreaterThanOrEqual(0);
  return JSON.parse(plain.slice(start + marker.length));
}

function expectNoSecret(output: string): void {
  expect(output).not.toContain(SYNTHETIC_SECRET);
  expect(output).not.toContain(IDENTIFIABLE_SECRET_FRAGMENT);
}

async function flushLogs(): Promise<void> {
  await Promise.resolve();
}

afterEach(() => {
  jest.restoreAllMocks();
  activeLoggers.splice(0).forEach((logger) => logger.close());
});

describe('core-common deployed logging', () => {
  it('emits JSON with the application severity, safe errors and bare tenant id', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
    const { logger, output } = createCapturedLogger('info');
    const child = logger.child({ tenant: 'urn:ads:platform:tenant-service:v2:/tenants/example' });

    for (const level of ['critical', 'alert', 'error', 'warn', 'info', 'debug']) {
      child.log(level, 'Job failed', { error: new Error(`password=${SYNTHETIC_SECRET}`) });
    }
    await flushLogs();

    const entries = output.map((line) => JSON.parse(line));
    expect(entries.map((entry) => entry.level)).toEqual(['critical', 'alert', 'error', 'warn', 'info']);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        service: SERVICE,
        message: 'Job failed',
        adsp_tenant_id: 'example',
        error: { name: 'Error', message: 'password=[REDACTED]' },
      });
    }
    expectNoSecret(output.join(''));
  });
});

describe('core-common local createLogger', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'development' });
  });

  it('preserves the custom severity mappings, default level, and Console transport', () => {
    // Arrange and Act
    const logger = createLogger(SERVICE, '');
    activeLoggers.push(logger);

    // Assert
    expect(logger.level).toBe('info');
    expect(logger.levels).toEqual({
      critical: 0,
      alert: 1,
      error: 2,
      warn: 3,
      info: 4,
      debug: 5,
      verbose: 6,
    });
    expect(logger.transports).toHaveLength(1);
    expect(logger.transports[0]).toBeInstanceOf(winston.transports.Console);
  });

  it('uses the existing ADSP severity profile and filters at info', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger('info');
    const levels = ['critical', 'alert', 'error', 'warn', 'info', 'debug', 'verbose'];

    // Act
    logger.log('critical', 'message-critical');
    logger.log('alert', 'message-alert');
    logger.log('error', 'message-error');
    logger.log('warn', 'message-warn');
    logger.log('info', 'message-info');
    logger.log('debug', 'message-debug');
    logger.log('verbose', 'message-verbose');
    await flushLogs();

    // Assert
    expect(Object.keys(logger.levels)).toEqual(levels);
    expect(output.map(stripAnsi).map((line) => line.match(/^(\w+):/)?.[1])).toEqual([
      'critical',
      'alert',
      'error',
      'warn',
      'info',
    ]);
  });

  it('includes debug but continues to filter verbose at the debug minimum', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger('debug');

    // Act
    logger.log('critical', 'message-critical');
    logger.log('alert', 'message-alert');
    logger.log('error', 'message-error');
    logger.log('warn', 'message-warn');
    logger.log('info', 'message-info');
    logger.log('debug', 'message-debug');
    logger.log('verbose', 'message-verbose');
    await flushLogs();

    // Assert
    expect(output.map(stripAnsi).map((line) => line.match(/^(\w+):/)?.[1])).toEqual([
      'critical',
      'alert',
      'error',
      'warn',
      'info',
      'debug',
    ]);
  });

  it('retains ANSI Winston prefixes, the plain-text envelope, and Loki-compatible anchors', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error('storage failed', { context: 'StorageJob' });
    logger.log('critical', 'service unavailable');
    logger.log('alert', 'operator action required');
    await flushLogs();

    // Assert
    expect(output[0]).toMatch(new RegExp(`^${ANSI_PATTERN}error${ANSI_PATTERN}: storage failed `));
    expect(stripAnsi(output[0])).toMatch(/^error: storage failed \{/);
    expect(output[0]).toMatch(LOKI_ERROR_PREFIX);
    expect(output[1]).toMatch(LOKI_CRITICAL_PREFIX);
    expect(output[2]).toMatch(LOKI_CRITICAL_PREFIX);
  });

  it('appends existing service, timestamp, context, tenant, tenantId, and caller metadata', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.info('metadata example', {
      context: 'MetadataJob',
      tenant: 'legacy-tenant',
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/example',
      attempt: 2,
      detail: { result: 'ok' },
    });
    await flushLogs();

    // Assert
    const metadata = readMetadata(output[0], 'metadata example');
    expect(metadata).toMatchObject({
      service: SERVICE,
      context: 'MetadataJob',
      tenant: 'legacy-tenant',
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/example',
      attempt: 2,
      detail: { result: 'ok' },
    });
    expect(new Date(metadata.timestamp as string).toISOString()).toBe(metadata.timestamp);
  });

  it('adds the active W3C traceparent', async () => {
    // Arrange
    const getSpan = jest.spyOn(otelTrace, 'getSpan');
    getSpan.mockReturnValue({
      spanContext: () => ({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        traceFlags: TraceFlags.SAMPLED,
      }),
    } as never);
    const { logger, output } = createCapturedLogger();

    // Act
    logger.info('traced');
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'traced')).toMatchObject({ trace: TRACEPARENT });
  });

  it('omits trace when no span is active', async () => {
    // Arrange
    jest.spyOn(otelTrace, 'getSpan').mockReturnValue(undefined);
    const { logger, output } = createCapturedLogger();

    // Act
    logger.info('untraced');
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'untraced')).not.toHaveProperty('trace');
  });

  it('preserves an explicit caller-provided trace', async () => {
    // Arrange
    jest.spyOn(otelTrace, 'getSpan').mockReturnValue({
      spanContext: () => ({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        traceFlags: TraceFlags.SAMPLED,
      }),
    } as never);
    const { logger, output } = createCapturedLogger();

    // Act
    logger.info('explicit trace', { trace: 'caller-trace' });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'explicit trace')).toMatchObject({ trace: 'caller-trace' });
  });

  it('accepts an Error as the primary message', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error(new Error('primary failure'));
    await flushLogs();

    // Assert
    expect(stripAnsi(output[0])).toMatch(/^error: primary failure /);
  });

  it('accepts an Error as the second argument', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error('secondary failure', new Error('secondary detail'));
    await flushLogs();

    // Assert
    expect(stripAnsi(output[0])).toMatch(/^error: secondary failure secondary detail /);
  });

  it('renders an Error nested in supported structured metadata', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    const nested = new Error('nested failure');
    logger.error('nested error', { error: nested });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'nested error').error).toEqual({
      name: 'Error',
      message: 'nested failure',
    });
  });

  it('preserves Critical, Alert, Error, and Warn rendering and Loki matching with structured Errors', async () => {
    // Arrange
    const { logger, info, output } = createCapturedLogger();
    const cases = [
      ['critical', '\u001b[31mcritical\u001b[39m:', LOKI_CRITICAL_PREFIX],
      ['alert', '\u001b[31malert\u001b[39m:', LOKI_CRITICAL_PREFIX],
      ['error', '\u001b[31merror\u001b[39m:', LOKI_ERROR_PREFIX],
      ['warn', '\u001b[33mwarn\u001b[39m:', null],
    ] as const;

    // Act
    cases.forEach(([level]) =>
      logger.log(level, `${level} structured`, { error: new Error(`password=${SYNTHETIC_SECRET}`) }),
    );
    await flushLogs();

    // Assert
    cases.forEach(([level, ansiPrefix, lokiPattern], index) => {
      const rendered = output[index];
      const collectorEnvelope = JSON.stringify({ message: rendered });
      const extracted = (JSON.parse(collectorEnvelope) as { message: string }).message;

      expect(rendered.startsWith(ansiPrefix)).toBe(true);
      expect(stripAnsi(rendered)).toMatch(new RegExp(`^${level}: ${level} structured `));
      expect(readMetadata(rendered, `${level} structured`).error).toEqual({
        name: 'Error',
        message: 'password=[REDACTED]',
      });
      expect(extracted).toBe(rendered);
      expect(info[index][LEVEL]).toBe(level);
      expectNoSecret(rendered);
      if (lokiPattern) {
        expect(extracted).toMatch(lokiPattern);
        expect(stripAnsi(extracted)).toMatch(lokiPattern);
      } else {
        expect(extracted).not.toMatch(LOKI_ERROR_PREFIX);
        expect(extracted).not.toMatch(LOKI_CRITICAL_PREFIX);
        expect(stripAnsi(extracted)).not.toMatch(LOKI_ERROR_PREFIX);
        expect(stripAnsi(extracted)).not.toMatch(LOKI_CRITICAL_PREFIX);
      }
    });
  });

  it('renders bounded AxiosError metadata without request credentials', async () => {
    // Arrange
    const error = new AxiosError(
      `Request failed with bearer ${SYNTHETIC_SECRET}`,
      'ERR_BAD_RESPONSE',
      {
        method: 'post',
        url: `https://user:${SYNTHETIC_SECRET}@api.example.test/private`,
        headers: { Authorization: `Bearer ${SYNTHETIC_SECRET}` },
        data: { password: SYNTHETIC_SECRET },
      } as never,
      { socketSecret: SYNTHETIC_SECRET },
      {
        status: 503,
        statusText: 'Unavailable',
        headers: { 'set-cookie': [`session=${SYNTHETIC_SECRET}`] },
        config: {} as never,
        data: { access_token: SYNTHETIC_SECRET },
      },
    );
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error('HTTP request failed', { error });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'HTTP request failed').error).toEqual({
      code: 'ERR_BAD_RESPONSE',
      message: 'Request failed with [REDACTED]',
      method: 'POST',
      name: 'AxiosError',
      status: 503,
    });
    expectNoSecret(output[0]);
  });

  it('renders Error cause and AggregateError members without credential copies', async () => {
    // Arrange
    const aggregate = new AggregateError(
      [new Error(`Bearer ${SYNTHETIC_SECRET}`), new TypeError(`password=${SYNTHETIC_SECRET}`)],
      'aggregate failure',
      { cause: new Error(`client_secret=${SYNTHETIC_SECRET}`) },
    );
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error('Aggregate operation failed', { error: aggregate });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'Aggregate operation failed').error).toMatchObject({
      name: 'AggregateError',
      message: 'aggregate failure',
      cause: { name: 'Error', message: 'client_secret=[REDACTED]' },
      errors: [
        { name: 'Error', message: '[REDACTED]' },
        { name: 'TypeError', message: 'password=[REDACTED]' },
      ],
    });
    expectNoSecret(output[0]);
  });

  it('preserves child metadata while normalizing a supported structured Error', async () => {
    // Arrange
    const { logger, info, output } = createCapturedLogger();
    const child = logger.child({ context: 'Worker', tenantId: 'tenant-id' });
    const error = new Error(`api_key=${SYNTHETIC_SECRET}`);

    // Act
    child.error('child failure', { error, operation: 'retry', tenant: 'test-tenant' });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'child failure')).toMatchObject({
      service: SERVICE,
      context: 'Worker',
      tenant: 'test-tenant',
      tenantId: 'tenant-id',
      operation: 'retry',
      error: { name: 'Error', message: 'api_key=[REDACTED]' },
    });
    expect(info[0].error).not.toBe(error);
    expectNoSecret(output[0]);
  });

  it('preserves non-Error metadata named error', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();
    const businessError = { code: 'BUSINESS_RULE', retryable: false };

    // Act
    logger.warn('business warning', { error: businessError, attempt: 2 });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'business warning')).toMatchObject({
      error: businessError,
      attempt: 2,
      service: SERVICE,
    });
  });

  it('does not mutate inputs or emit raw Error, stack, origin, or stale MESSAGE through supported paths', async () => {
    // Arrange
    const { logger, info, output } = createCapturedLogger();
    const error = new Error(`password=${SYNTHETIC_SECRET}`) as Error & { origin: string };
    error.stack = `Error: password=${SYNTHETIC_SECRET}\n at synthetic-origin.ts:1:1`;
    error.origin = `https://user:${SYNTHETIC_SECRET}@api.example.test`;
    const metadata = {
      error,
      context: 'Immutable',
      [MESSAGE]: `stale ${SYNTHETIC_SECRET}`,
    };
    const errorDescriptors = Object.getOwnPropertyDescriptors(error);
    const metadataDescriptors = Object.getOwnPropertyDescriptors(metadata);

    // Act
    logger.error('immutability failure', metadata, 'unrelated argument');
    await flushLogs();

    // Assert
    const renderedError = readMetadata(output[0], 'immutability failure').error;
    expect(renderedError).toEqual({ name: 'Error', message: 'password=[REDACTED]' });
    expect(renderedError).not.toHaveProperty('stack');
    expect(renderedError).not.toHaveProperty('origin');
    expect(info[0].error).not.toBe(error);
    expect((info[0][SPLAT] as unknown[] | undefined) ?? []).not.toContain(error);
    expect(info[0][SPLAT]).toEqual(['unrelated argument']);
    expect(info[0][MESSAGE]).toBe(output[0]);
    expect(output[0]).not.toContain('stale');
    expect(Object.getOwnPropertyDescriptors(error)).toEqual(errorDescriptors);
    expect(Object.getOwnPropertyDescriptors(metadata)).toEqual(metadataDescriptors);
    expect(metadata.error).toBe(error);
    expectNoSecret(output[0]);
  });

  it('preserves the 8,192-byte per-Error serialization limit', async () => {
    // Arrange
    const errors = Array.from({ length: 5 }, () => new Error(`password=${SYNTHETIC_SECRET} ${'m'.repeat(2_000)}`));
    const { logger, info, output } = createCapturedLogger();

    // Act
    logger.error('large aggregate', { error: new AggregateError(errors, 'a'.repeat(2_000)) });
    await flushLogs();

    // Assert
    expect(Buffer.byteLength(JSON.stringify(info[0].error), 'utf8')).toBeLessThanOrEqual(8_192);
    expect(info[0].error).toMatchObject({ truncated: true });
    expectNoSecret(output[0]);
  });

  it('accepts an Error with a cause without defining lost cause detail as a contract', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();
    const caused = new Error('outer failure', { cause: new Error('inner failure') });

    // Act
    logger.error(caused);
    await flushLogs();

    // Assert
    expect(stripAnsi(output[0])).toMatch(/^error: outer failure /);
  });

  it('safely marks circular metadata', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();
    const circular: Record<string, unknown> = { context: 'CircularContext' };
    circular.self = circular;

    // Act
    logger.error('circular metadata', circular);
    await flushLogs();

    // Assert
    expect(stripAnsi(output[0])).toMatch(/^error: circular metadata /);
    expect(output[0]).toContain('[Circular]');
  });
});
