require('dotenv').config();
const server = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 5000;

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
