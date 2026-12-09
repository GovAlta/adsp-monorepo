import * as http from 'http';
import { createShutdown } from './shutdown';
import { listen, send } from './testing/helpers';

describe('createShutdown', () => {
  const logger = { info: jest.fn(), warn: jest.fn() };

  it('marks not ready first, keeps serving during the delay, then exits 0 once in-flight requests finish', async () => {
    const events: string[] = [];
    const server = http.createServer((_req, res) => setTimeout(() => res.end('done'), 200));
    const port = await listen(server);
    const originalClose = server.close.bind(server);
    jest.spyOn(server, 'close').mockImplementation((callback) => {
      events.push('close');
      return originalClose(callback);
    });
    const exit = jest.fn();
    const shutdown = createShutdown({
      server,
      setReady: (ready) => events.push(`ready:${ready}`),
      delayMs: 50,
      drainMs: 2000,
      exit,
      logger,
    });

    const inFlight = send(port, { path: '/' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const stopping = shutdown();
    const duringDelay = await send(port, { path: '/', agent: false });
    await stopping;

    expect(events).toEqual(['ready:false', 'close']);
    expect(duringDelay.body).toBe('done');
    expect((await inFlight).body).toBe('done');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits 1 and drops connections when requests are still in flight after drainMs', async () => {
    const server = http.createServer(() => undefined);
    const port = await listen(server);
    const exit = jest.fn();
    const shutdown = createShutdown({ server, setReady: jest.fn(), delayMs: 0, drainMs: 100, exit, logger });

    const hung = send(port, { path: '/' }).catch((err: Error) => err);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await shutdown();

    expect(exit).toHaveBeenCalledWith(1);
    expect(await hung).toMatchObject({ code: 'ECONNRESET' });
  });

  it('runs only once when signalled twice', async () => {
    const server = http.createServer();
    await listen(server);
    const exit = jest.fn();
    const setReady = jest.fn();
    const shutdown = createShutdown({ server, setReady, delayMs: 0, drainMs: 100, exit, logger });

    await Promise.all([shutdown(), shutdown()]);

    expect(setReady).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
