require('dotenv').config();
const http = require('http');
const app = require('./app');
const connectDB = require('./config/db');
const { initSocket } = require('./sockets');

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);

initSocket(server);

async function start() {
  try {
    await connectDB();
    server.listen(PORT, () => {
      console.log(`Sahulat API + Socket.IO server running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start Sahulat server:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  start();
}

module.exports = server;
