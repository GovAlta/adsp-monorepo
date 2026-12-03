import { EventEmitter } from 'events';
import type * as express from 'express';
import { createSignInCompletions } from './completions';

const KEEP_ALIVE_MS = 1000;

interface FakeResponse {
  res: express.Response;
  writeHead: jest.Mock;
  write: jest.Mock;
  end: jest.Mock;
  close(): void;
}

function fakeResponse(): FakeResponse {
  const emitter = new EventEmitter();
  const writeHead = jest.fn();
  const write = jest.fn();
  const end = jest.fn();
  const res = Object.assign(emitter, { writeHead, write, end, flushHeaders: jest.fn() });
  return { res: res as unknown as express.Response, writeHead, write, end, close: () => emitter.emit('close') };
}

const completionFrame = (elicitationId: string) =>
  `event: message\ndata: ${JSON.stringify({
    jsonrpc: '2.0',
    method: 'notifications/elicitation/complete',
    params: { elicitationId },
  })}\n\n`;

describe('createSignInCompletions', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('opens the response as an event stream', () => {
    const stream = fakeResponse();

    createSignInCompletions().subscribe('user-1', stream.res);

    expect(stream.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'Content-Type': 'text/event-stream' }),
    );
  });

  it("notifies every open stream of the caller, and no one else's", () => {
    const completions = createSignInCompletions();
    const [first, second, other] = [fakeResponse(), fakeResponse(), fakeResponse()];
    completions.subscribe('user-1', first.res);
    completions.subscribe('user-1', second.res);
    completions.subscribe('user-2', other.res);

    completions.notify('user-1', 'elicitation-1');

    expect([first.write.mock.calls, second.write.mock.calls, other.write.mock.calls]).toEqual([
      [[completionFrame('elicitation-1')]],
      [[completionFrame('elicitation-1')]],
      [],
    ]);
  });

  it('stops writing to a stream once it closes', () => {
    const completions = createSignInCompletions({ keepAliveMs: KEEP_ALIVE_MS });
    const stream = fakeResponse();
    completions.subscribe('user-1', stream.res);

    stream.close();
    completions.notify('user-1', 'elicitation-1');
    jest.advanceTimersByTime(KEEP_ALIVE_MS * 3);

    expect(stream.write).not.toHaveBeenCalled();
  });

  it('sends a keep-alive comment on an idle stream', () => {
    const stream = fakeResponse();
    createSignInCompletions({ keepAliveMs: KEEP_ALIVE_MS }).subscribe('user-1', stream.res);

    jest.advanceTimersByTime(KEEP_ALIVE_MS);

    expect(stream.write).toHaveBeenCalledWith(': keep-alive\n\n');
  });

  it('ends its streams while the server drains', () => {
    let draining = false;
    const stream = fakeResponse();
    createSignInCompletions({ keepAliveMs: KEEP_ALIVE_MS, isDraining: () => draining }).subscribe('user-1', stream.res);

    draining = true;
    jest.advanceTimersByTime(KEEP_ALIVE_MS);

    expect(stream.end).toHaveBeenCalled();
  });

  it("ends the caller's oldest stream past the per-caller limit", () => {
    const completions = createSignInCompletions({ maxStreamsPerCaller: 2 });
    const [oldest, middle, newest] = [fakeResponse(), fakeResponse(), fakeResponse()];

    [oldest, middle, newest].forEach((stream) => completions.subscribe('user-1', stream.res));
    completions.notify('user-1', 'elicitation-1');

    expect([oldest.end, middle.end, newest.end].map((end) => end.mock.calls.length)).toEqual([1, 0, 0]);
    expect(oldest.write).not.toHaveBeenCalled();
  });
});
