// Connects through the proxy in compose.local.yml (localhost:3333) and checks long-polling, the upgrade to
// WebSocket, WebSocket-only connections and the handshake auth payload.
const { io } = require('socket.io-client');

function check(name, options) {
  return new Promise((resolve) => {
    const client = io('http://localhost:3333', {
      reconnection: false,
      timeout: 3000,
      auth: { token: 'test-token' },
      ...options,
    });
    let first;
    const done = (result) => {
      client.close();
      resolve({ name, first, ...result });
    };
    const ask = () =>
      client.timeout(3000).emit('ping-test', (err, reply) => done(err ? { error: err.message } : reply));

    client.io.on('open', () => (first = client.io.engine.transport.name));
    client.on('connect', () => {
      const transports = options.transports || ['polling', 'websocket'];
      if (client.io.engine.transport.name === 'polling' && transports.includes('websocket')) {
        client.io.engine.once('upgrade', ask);
      } else {
        ask();
      }
    });
    client.on('connect_error', (err) => done({ error: err.message }));
  });
}

(async () => {
  for (const [name, options] of [
    ['default transports (polling, then upgrade)', {}],
    ['polling only', { transports: ['polling'] }],
    ['websocket only (as the SDK connects)', { transports: ['websocket'] }],
  ]) {
    console.log(JSON.stringify(await check(name, options)));
  }
})();
