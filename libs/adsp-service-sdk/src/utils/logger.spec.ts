import { context, INVALID_SPAN_CONTEXT, propagation, trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import * as express from 'express';
import * as request from 'supertest';
import type { Logger } from 'winston';
import * as winston from 'winston';
import TransportStream = require('winston-transport');
import { createTraceHandler } from '../trace/handler';
import { adspId } from './adspId';
import { createLogger } from './logger';

jest.mock('axios');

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

function createCapturedLogger(level = 'silly', service = SERVICE): CapturedLogger {
  const info: Array<Record<PropertyKey, unknown>> = [];
  const output: string[] = [];
  const logger = createLogger(service, level);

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

describe('ADSP SDK structured logging', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
  });

  it('writes one JSON line with safe error metadata and no invented correlation fields', async () => {
    const { logger, output } = createCapturedLogger('info');
    logger.error('Operation\nfailed', { error: new Error(`password=${SYNTHETIC_SECRET}`), attempt: 2 });
    logger.error(new Error('Primary failure'));
    logger.debug('Filtered');
    await flushLogs();

    expect(output).toHaveLength(2);
    expect(output[0]).not.toContain('\n');
    expect(output[0]).not.toContain(SYNTHETIC_SECRET);
    expect(JSON.parse(output[0])).toEqual({
      timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      level: 'error',
      message: 'Operation\nfailed',
      service: SERVICE,
      attempt: 2,
      error: { name: 'Error', message: 'password=[REDACTED]' },
    });
    expect(JSON.parse(output[1])).toMatchObject({ level: 'error', message: 'Primary failure', service: SERVICE });
  });

  it('splits a supplied traceparent and normalizes tenant metadata outside HTTP requests', () => {
    const { logger, output } = createCapturedLogger();
    logger.child({ tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/example` }).info('Job', {
      trace: TRACEPARENT,
    });
    expect(JSON.parse(output[0])).toMatchObject({
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: '00f067aa0ba902b7',
      adsp_tenant_id: 'example',
    });
    expect(output[0]).not.toContain(TRACEPARENT);
  });

  it.each([
    '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01',
  ])('does not correlate requests or explicit log metadata using %s', async (traceparent) => {
    const { logger, output } = createCapturedLogger('debug');
    const app = express();
    app.use(createTraceHandler({ logger }));
    app.get('/items', (_req, res) => res.sendStatus(204));

    await request(app).get('/items').set('traceparent', traceparent).expect(204);
    logger.info('Job', { trace: traceparent });

    expect(output).toHaveLength(2);
    for (const line of output) {
      const entry = JSON.parse(line);
      expect(entry).not.toHaveProperty('trace_id');
      expect(entry).not.toHaveProperty('span_id');
    }
  });

  it.each([
    ['/health', 200, 'debug'],
    ['/health/live', 204, 'debug'],
    ['/health/ready', 200, 'debug'],
    ['/health', 503, 'info'],
    ['/health/history', 200, 'info'],
  ] as const)('logs a traced GET %s returning %i at %s', async (path, status, level) => {
    const { logger, output } = createCapturedLogger('debug');
    const app = express();
    app.use(createTraceHandler({ logger }));
    app.get(path, (_req, res) => res.sendStatus(status));

    await request(app).get(path).set('traceparent', TRACEPARENT).expect(status);

    expect(output).toHaveLength(1);
    expect(JSON.parse(output[0])).toMatchObject({
      level,
      statusCode: status,
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
    });
  });

  it('uses valid active IDs even for unsampled spans and omits invalid IDs', () => {
    const { logger, output } = createCapturedLogger('info');
    const span = otelTrace.wrapSpanContext({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: TraceFlags.NONE,
    });
    jest
      .spyOn(otelTrace, 'getSpan')
      .mockReturnValueOnce(span)
      .mockReturnValueOnce(otelTrace.wrapSpanContext(INVALID_SPAN_CONTEXT));
    logger.info('Processing');
    logger.info('No trace');

    expect(JSON.parse(output[0])).toMatchObject({
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: '00f067aa0ba902b7',
    });
    expect(JSON.parse(output[0])).not.toHaveProperty('trace');
    expect(JSON.parse(output[1])).not.toHaveProperty('trace_id');
    expect(JSON.parse(output[1])).not.toHaveProperty('span_id');
  });

  it('logs a shared trace and distinct server spans at info even for otherwise silent services', async () => {
    const provider = new NodeTracerProvider();
    provider.register();
    try {
      const upstream = createCapturedLogger('info', 'upstream');
      const downstream = createCapturedLogger('info', 'downstream');
      const first = express();
      const second = express();
      first.use(createTraceHandler({ logger: upstream.logger, tracerProvider: provider }));
      second.use(createTraceHandler({ logger: downstream.logger, tracerProvider: provider }));
      second.get('/items/:id', (_req, res) => res.sendStatus(204));
      first.get('/items/:id', async (req, res) => {
        req.tenant = { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/example`, name: 'Test', realm: 'test' };
        const headers = {};
        propagation.inject(context.active(), headers);
        await request(second).get('/items/123').set(headers).expect(204);
        res.sendStatus(204);
      });

      await request(first).get('/items/123?private=value').set('traceparent', TRACEPARENT).expect(204);
      const entries = [upstream, downstream].map(({ output }) => {
        expect(output).toHaveLength(1);
        expect(output[0]).not.toContain('private');
        return JSON.parse(output[0]);
      });
      for (const entry of entries) {
        expect(entry).toMatchObject({
          level: 'info',
          trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
          span_id: expect.stringMatching(/^[a-f0-9]{16}$/),
          route: '/items/:id',
          statusCode: 204,
        });
      }
      expect(entries[0]).toMatchObject({ service: 'upstream', adsp_tenant_id: 'example' });
      expect(entries[1].service).toBe('downstream');
      expect(entries[1]).not.toHaveProperty('adsp_tenant_id');
      expect(entries[0].span_id).not.toBe(entries[1].span_id);
    } finally {
      otelTrace.disable();
      context.disable();
      propagation.disable();
      await provider.shutdown();
    }
  });

  it('isolates concurrent requests and never reports the incoming parent as a local span', async () => {
    const { logger, output } = createCapturedLogger('info');
    const app = express();
    app.use(createTraceHandler({ logger }));
    app.get('/:id', async (req, res) => {
      const id = req.params.id;
      req.tenant = { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/${id}`, name: id, realm: id };
      await new Promise<void>((resolve) => setImmediate(resolve));
      logger.info(id);
      res.sendStatus(204);
    });
    await Promise.all([
      request(app).get('/one').set('traceparent', TRACEPARENT).expect(204),
      request(app).get('/two').set('traceparent', 'invalid').expect(204),
    ]);
    logger.info('outside');
    const entries = output.map((line) => JSON.parse(line));
    expect(entries.find((entry) => entry.message === 'one')).toMatchObject({
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      adsp_tenant_id: 'one',
    });
    const other = entries.find((entry) => entry.message === 'two');
    expect(other.adsp_tenant_id).toBe('two');
    expect(other).not.toHaveProperty('trace_id');
    expect(entries.find((entry) => entry.message === 'outside')).not.toHaveProperty('adsp_tenant_id');
    expect(entries.every((entry) => !entry.span_id)).toBe(true);
  });
});

describe('ADSP SDK local createLogger', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'development' });
  });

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
