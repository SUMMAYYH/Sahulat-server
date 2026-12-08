const http = require('http');
const { initSocket } = require('../src/sockets');

const server = http.createServer();

initSocket(server, {
  path: '/api/socket-io/socket.io'
});

module.exports = server;
