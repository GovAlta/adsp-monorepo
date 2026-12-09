// Stands in for push-service in compose.local.yml: a socket.io server that reports what it received through the proxy.
const http = require('http');
const { Server } = require('socket.io');

const server = http.createServer((_req, res) => res.end('socket.io test server'));
const io = new Server(server);
io.on('connection', (socket) => {
  const { headers } = socket.handshake;
  console.log(`connected ${socket.id} transport=${socket.conn.transport.name} host=${headers.host}`);
  socket.conn.on('upgrade', (transport) => console.log(`upgraded ${socket.id} to ${transport.name}`));
  socket.on('ping-test', (callback) =>
    callback({
      transport: socket.conn.transport.name,
      host: headers.host,
      forwardedFor: headers['x-forwarded-for'],
      token: socket.handshake.auth && socket.handshake.auth.token,
    }),
  );
});
server.listen(3333, () => console.log('socket.io test server on 3333'));
