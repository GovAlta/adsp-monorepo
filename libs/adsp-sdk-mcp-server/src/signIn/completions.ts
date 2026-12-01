import type * as express from 'express';

export interface SignInCompletionsOptions {
  /** OpenShift routes drop a connection idle for 30 s by default. */
  keepAliveMs?: number;
  maxStreamsPerCaller?: number;
  /** Checked on each keep-alive, so open streams don't hold a draining server past its shutdown deadline. */
  isDraining?: () => boolean;
}

export interface SignInCompletions {
  /** Holds `res` open as the caller's GET /mcp event stream until either side closes it. */
  subscribe(callerSub: string, res: express.Response): void;
  /** Tells the caller's open streams that the URL elicitation `elicitationId` is done, so the client retries. */
  notify(callerSub: string, elicitationId: string): void;
}

/**
 * Written as raw SSE rather than through the SDK: a stateless server never sees the client's initialize, so the SDK
 * would refuse notifications/elicitation/complete for want of the client's elicitation capability.
 */
export function createSignInCompletions({
  keepAliveMs = 20_000,
  maxStreamsPerCaller = 4,
  isDraining = () => false,
}: SignInCompletionsOptions = {}): SignInCompletions {
  const streams = new Map<string, Set<express.Response>>();

  return {
    subscribe(callerSub, res) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();

      const callerStreams = streams.get(callerSub) ?? new Set<express.Response>();
      streams.set(callerSub, callerStreams);
      if (callerStreams.size >= maxStreamsPerCaller) {
        const [oldest] = callerStreams;
        callerStreams.delete(oldest);
        oldest.end();
      }
      callerStreams.add(res);

      const keepAlive = setInterval(() => {
        if (isDraining()) {
          res.end();
          return;
        }
        res.write(': keep-alive\n\n');
      }, keepAliveMs);
      res.on('close', () => {
        clearInterval(keepAlive);
        callerStreams.delete(res);
        if (callerStreams.size === 0 && streams.get(callerSub) === callerStreams) {
          streams.delete(callerSub);
        }
      });
    },

    notify(callerSub, elicitationId) {
      const message = { jsonrpc: '2.0', method: 'notifications/elicitation/complete', params: { elicitationId } };
      const frame = `event: message\ndata: ${JSON.stringify(message)}\n\n`;
      for (const res of streams.get(callerSub) ?? []) {
        res.write(frame);
      }
    },
  };
}
