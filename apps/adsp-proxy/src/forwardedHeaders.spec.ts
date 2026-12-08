import { forwardedHeaders } from './forwardedHeaders';

describe('forwardedHeaders', () => {
  it('appends the peer to an existing x-forwarded-for', () => {
    const headers = forwardedHeaders({ 'x-forwarded-for': '203.0.113.7' }, '10.128.0.5', 3333);

    expect(headers['x-forwarded-for']).toBe('203.0.113.7, 10.128.0.5');
  });

  it('joins a repeated x-forwarded-for before appending the peer', () => {
    const headers = forwardedHeaders({ 'x-forwarded-for': ['203.0.113.7', '198.51.100.2'] }, '10.128.0.5', 3333);

    expect(headers['x-forwarded-for']).toBe('203.0.113.7, 198.51.100.2, 10.128.0.5');
  });

  it('sets x-forwarded-for to the peer when absent', () => {
    expect(forwardedHeaders({}, '10.128.0.5', 3333)['x-forwarded-for']).toBe('10.128.0.5');
  });

  it('strips the IPv4-mapped prefix from the peer', () => {
    expect(forwardedHeaders({}, '::ffff:10.128.0.5', 3333)['x-forwarded-for']).toBe('10.128.0.5');
  });

  it('keeps x-forwarded-for unchanged when the peer is unknown', () => {
    const headers = forwardedHeaders({ 'x-forwarded-for': '203.0.113.7' }, undefined, 3333);

    expect(headers['x-forwarded-for']).toBe('203.0.113.7');
  });

  it('keeps an existing x-forwarded-proto and x-forwarded-port', () => {
    const headers = forwardedHeaders({ 'x-forwarded-proto': 'https', 'x-forwarded-port': '443' }, '10.128.0.5', 3333);

    expect(headers['x-forwarded-proto']).toBe('https');
    expect(headers['x-forwarded-port']).toBe('443');
  });

  it('sets x-forwarded-proto to http and x-forwarded-port to the local port when absent', () => {
    const headers = forwardedHeaders({}, '10.128.0.5', 3333);

    expect(headers['x-forwarded-proto']).toBe('http');
    expect(headers['x-forwarded-port']).toBe('3333');
  });

  it('never returns x-forwarded-host', () => {
    const headers = forwardedHeaders({ 'x-forwarded-host': 'evil.example' }, '10.128.0.5', 3333);

    expect(headers).not.toHaveProperty('x-forwarded-host');
  });
});
