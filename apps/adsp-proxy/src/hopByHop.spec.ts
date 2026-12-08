import type { IncomingHttpHeaders } from 'http';
import { removeHopByHopHeaders } from './hopByHop';

describe('removeHopByHopHeaders', () => {
  function removed(headers: IncomingHttpHeaders): IncomingHttpHeaders {
    const copy = { ...headers };
    removeHopByHopHeaders(copy);
    return copy;
  }

  it('removes the connection-only headers', () => {
    expect(
      removed({
        connection: 'keep-alive',
        'keep-alive': 'timeout=5',
        'proxy-connection': 'keep-alive',
        te: 'trailers',
        trailer: 'x-checksum',
        upgrade: 'h2c',
      }),
    ).toEqual({});
  });

  it('removes the headers that Connection names, in any case', () => {
    expect(removed({ connection: 'close, X-Hop , x-other', 'x-hop': 'a', 'x-other': 'b', 'x-kept': 'c' })).toEqual({
      'x-kept': 'c',
    });
  });

  it('removes Proxy-Authorization, because the proxy does no proxy authentication', () => {
    expect(removed({ 'proxy-authorization': 'Basic dXNlcjpzZWNyZXQ=', authorization: 'Bearer t' })).toEqual({
      authorization: 'Bearer t',
    });
  });

  it('keeps Transfer-Encoding and Content-Length, so Node frames the forwarded body', () => {
    expect(removed({ 'transfer-encoding': 'chunked', 'content-length': '3' })).toEqual({
      'transfer-encoding': 'chunked',
      'content-length': '3',
    });
  });
});
