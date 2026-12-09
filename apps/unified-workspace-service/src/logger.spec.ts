import { Writable } from 'stream';
import * as winston from 'winston';
import { logger, redactTokens } from './logger';

const MESSAGE = Symbol.for('message');

describe('redactTokens', () => {
  const token = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJl';

  it('masks tokens anywhere in the written line', () => {
    const format = winston.format.combine(winston.format.simple(), redactTokens());

    const info = format.transform({
      level: 'error',
      message: `Upstream failed: Authorization: Bearer ${token}`,
      detail: token,
      error: { name: 'Error', message: `HTTP 401 for ${token}` },
    }) as winston.Logform.TransformableInfo;

    expect(info[MESSAGE]).not.toContain(token);
    expect(info[MESSAGE]).toContain('Upstream failed: Authorization: Bearer [redacted token]');
  });

  it("is applied by the service's logger", () => {
    let written = '';
    const stream = new Writable({
      write(chunk, _encoding, done) {
        written += chunk.toString();
        done();
      },
    });
    logger.add(new winston.transports.Stream({ stream }));

    logger.error(`Upstream failed: Bearer ${token}`);

    expect(written).toContain('Upstream failed: Bearer [redacted token]');
  });
});
