import { trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import type { Logger } from 'winston';
import * as winston from 'winston';
import TransportStream = require('winston-transport');
import { createLogger } from './logger';

const SERVICE = 'urn:ads:platform:characterization-service';
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const ANSI_PATTERN = `${String.fromCharCode(27)}\\[[0-9;]*m`;
const ANSI = new RegExp(ANSI_PATTERN, 'g');
const LOKI_ERROR_PREFIX = new RegExp(`^(${ANSI_PATTERN})?error(${ANSI_PATTERN})?:\\s`);
const SYNTHETIC_SECRET = 'synthetic-secret-sentinel-5808';
const MESSAGE = Symbol.for('message');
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

function createCapturedLogger(level = 'silly'): CapturedLogger {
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

async function flushLogs(): Promise<void> {
  await Promise.resolve();
}

afterEach(() => {
  jest.restoreAllMocks();
  activeLoggers.splice(0).forEach((logger) => logger.close());
});

describe('ADSP SDK createLogger', () => {
  it('creates the existing Console transport', () => {
    // Arrange and Act
    const logger = createLogger(SERVICE);
    activeLoggers.push(logger);

    // Assert
    expect(logger.transports).toHaveLength(1);
    expect(logger.transports[0]).toBeInstanceOf(winston.transports.Console);
  });

  it('uses the existing Winston severity profile and filters at info', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger('info');
    const levels = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'];

    // Act
    logger.log('error', 'message-error');
    logger.log('warn', 'message-warn');
    logger.log('info', 'message-info');
    logger.log('http', 'message-http');
    logger.log('verbose', 'message-verbose');
    logger.log('debug', 'message-debug');
    logger.log('silly', 'message-silly');
    await flushLogs();

    // Assert
    expect(Object.keys(logger.levels)).toEqual(levels);
    expect(output.map(stripAnsi).map((line) => line.match(/^(\w+):/)?.[1])).toEqual(['error', 'warn', 'info']);
  });

  it('includes the existing intermediate levels at the debug minimum', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger('debug');

    // Act
    logger.log('error', 'message-error');
    logger.log('warn', 'message-warn');
    logger.log('info', 'message-info');
    logger.log('http', 'message-http');
    logger.log('verbose', 'message-verbose');
    logger.log('debug', 'message-debug');
    logger.log('silly', 'message-silly');
    await flushLogs();

    // Assert
    expect(output.map(stripAnsi).map((line) => line.match(/^(\w+):/)?.[1])).toEqual([
      'error',
      'warn',
      'info',
      'http',
      'verbose',
      'debug',
    ]);
  });

  it('emits all existing Winston levels at the silly minimum', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger('silly');

    // Act
    logger.log('error', 'message-error');
    logger.log('warn', 'message-warn');
    logger.log('info', 'message-info');
    logger.log('http', 'message-http');
    logger.log('verbose', 'message-verbose');
    logger.log('debug', 'message-debug');
    logger.log('silly', 'message-silly');
    await flushLogs();

    // Assert
    expect(output.map(stripAnsi).map((line) => line.match(/^(\w+):/)?.[1])).toEqual(Object.keys(logger.levels));
  });

  it('characterizes the SDK fallback limitation for critical and alert', () => {
    // Arrange
    const { logger } = createCapturedLogger();

    // Act
    const levels = logger.levels;

    // Assert
    expect(levels).not.toHaveProperty('critical');
    expect(levels).not.toHaveProperty('alert');
    expect((logger as Logger & { critical?: unknown }).critical).toBeUndefined();
    expect((logger as Logger & { alert?: unknown }).alert).toBeUndefined();
  });

  it('retains the ANSI Winston prefix, plain-text envelope, and Loki-compatible error anchor', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.error('SDK request failed', { context: 'SdkClient' });
    await flushLogs();

    // Assert
    expect(output[0]).toMatch(new RegExp(`^${ANSI_PATTERN}error${ANSI_PATTERN}: SDK request failed `));
    expect(stripAnsi(output[0])).toMatch(/^error: SDK request failed \{/);
    expect(output[0]).toMatch(LOKI_ERROR_PREFIX);
  });

  it('appends existing service, timestamp, context, tenant, tenantId, and caller metadata', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    logger.info('metadata example', {
      context: 'SdkClient',
      tenant: 'legacy-tenant',
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/example',
      attempt: 3,
      detail: { result: 'ok' },
    });
    await flushLogs();

    // Assert
    const metadata = readMetadata(output[0], 'metadata example');
    expect(metadata).toMatchObject({
      service: SERVICE,
      context: 'SdkClient',
      tenant: 'legacy-tenant',
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/example',
      attempt: 3,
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

  it('renders supported structured Error metadata without raw Error or credential copies', async () => {
    // Arrange
    const { logger, info, output } = createCapturedLogger();
    const error = new Error(`password=${SYNTHETIC_SECRET}`);
    error.stack = `Error: password=${SYNTHETIC_SECRET}\n at synthetic-origin.ts:1:1`;
    const metadata = { error, context: 'SdkClient', tenant: 'test-tenant' };
    const errorDescriptors = Object.getOwnPropertyDescriptors(error);
    const metadataDescriptors = Object.getOwnPropertyDescriptors(metadata);

    // Act
    logger.error('structured failure', metadata);
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'structured failure')).toMatchObject({
      service: SERVICE,
      context: 'SdkClient',
      tenant: 'test-tenant',
      error: { name: 'Error', message: 'password=[REDACTED]' },
    });
    expect(readMetadata(output[0], 'structured failure').error).not.toHaveProperty('stack');
    expect(readMetadata(output[0], 'structured failure').error).not.toHaveProperty('origin');
    expect(output[0]).not.toContain(SYNTHETIC_SECRET);
    expect(info[0].error).not.toBe(error);
    expect((info[0][SPLAT] as unknown[] | undefined) ?? []).not.toContain(error);
    expect(info[0][MESSAGE]).toBe(output[0]);
    expect(Object.getOwnPropertyDescriptors(error)).toEqual(errorDescriptors);
    expect(Object.getOwnPropertyDescriptors(metadata)).toEqual(metadataDescriptors);
    expect(metadata.error).toBe(error);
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

  it('normalizes supported structured Errors from child loggers and preserves child metadata', async () => {
    // Arrange
    const { logger, info, output } = createCapturedLogger();
    const child = logger.child({ context: 'Worker', tenantId: 'tenant-id' });
    const error = new Error(`api_key=${SYNTHETIC_SECRET}`);

    // Act
    child.error('child failure', { error, operation: 'retry' });
    await flushLogs();

    // Assert
    expect(readMetadata(output[0], 'child failure')).toMatchObject({
      service: SERVICE,
      context: 'Worker',
      tenantId: 'tenant-id',
      operation: 'retry',
      error: { name: 'Error', message: 'api_key=[REDACTED]' },
    });
    expect(output[0]).not.toContain(SYNTHETIC_SECRET);
    expect(info[0].error).not.toBe(error);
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
