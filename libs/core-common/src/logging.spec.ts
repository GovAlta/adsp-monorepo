import { trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import type { Logger } from 'winston';
import TransportStream = require('winston-transport');
import { createLogger } from './logging';

const SERVICE = 'characterization-service';
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const ANSI_PATTERN = `${String.fromCharCode(27)}\\[[0-9;]*m`;
const ANSI = new RegExp(ANSI_PATTERN, 'g');
const LOKI_ERROR_PREFIX = new RegExp(`^(${ANSI_PATTERN})?error(${ANSI_PATTERN})?:\\s`);
const LOKI_CRITICAL_PREFIX = new RegExp(`^(${ANSI_PATTERN})?(critical|alert)(${ANSI_PATTERN})?:\\s`);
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

function createCapturedLogger(level = 'verbose'): CapturedLogger {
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

describe('core-common createLogger', () => {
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
