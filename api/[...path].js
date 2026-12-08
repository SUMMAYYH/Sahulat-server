const http = require('http');
const app = require('../src/app');
const { initSocket } = require('../src/sockets');

const server = http.createServer(app);

initSocket(server, {
  path: '/api/socket-io/socket.io'
});

module.exports = server;
