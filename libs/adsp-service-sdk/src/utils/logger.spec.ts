import { trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import type { Logger } from 'winston';
import TransportStream = require('winston-transport');
import { createLogger } from './logger';

const SERVICE = 'urn:ads:platform:characterization-service';
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const ANSI_PATTERN = `${String.fromCharCode(27)}\\[[0-9;]*m`;
const ANSI = new RegExp(ANSI_PATTERN, 'g');
const LOKI_ERROR_PREFIX = new RegExp(`^(${ANSI_PATTERN})?error(${ANSI_PATTERN})?:\\s`);
const MESSAGE = Symbol.for('message');

interface CapturedLogger {
  logger: Logger;
  output: string[];
}

const activeLoggers: Logger[] = [];

class CaptureTransport extends TransportStream {
  constructor(private readonly output: string[]) {
    super();
  }

  log(info: unknown, callback: () => void): void {
    this.output.push((info as Record<symbol, string>)[MESSAGE]);
    callback();
  }
}

function createCapturedLogger(level = 'silly'): CapturedLogger {
  const output: string[] = [];
  const logger = createLogger(SERVICE, level);

  logger.clear();
  logger.add(new CaptureTransport(output));
  activeLoggers.push(logger);

  return { logger, output };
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

  it('accepts an Error nested in metadata without defining its empty representation as a contract', async () => {
    // Arrange
    const { logger, output } = createCapturedLogger();

    // Act
    const nested = new Error('nested failure');
    logger.error('nested error', { error: nested });
    await flushLogs();

    // Assert
    expect(stripAnsi(output[0])).toMatch(/^error: nested error /);
    expect(output[0]).toContain('"error":');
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
