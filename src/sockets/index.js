const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const connectDB = require('../config/db');
const corsOrigin = require('../config/corsOrigin');

let ioInstance = null;

function initSocket(httpServer, { path = '/socket.io' } = {}) {
  const io = new Server(httpServer, {
    path,
    cors: {
      origin: corsOrigin,
      credentials: true
    }
  });

  // Authenticate every socket connection via JWT before allowing room joins
  io.use(async (socket, next) => {
    try {
      const rawToken =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');

      if (!rawToken) {
        return next(new Error('Authentication error: JWT token missing'));
      }

      const payload = jwt.verify(rawToken, process.env.JWT_SECRET);
      await connectDB();
      const user = await User.findById(payload.sub).select('name email role providerProfile.isVerified');
      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.user = {
        id: String(user._id),
        name: user.name,
        role: user.role,
        isVerifiedProvider: Boolean(user.providerProfile?.isVerified)
      };
      next();
    } catch (err) {
      next(new Error('Authentication error: Invalid or expired JWT'));
    }
  });

  io.on('connection', (socket) => {
    const { id, role, isVerifiedProvider } = socket.user;
    socket.join(`user:${id}`);
    socket.join(`role:${role}`);
    if (role === 'provider' && isVerifiedProvider) {
      socket.join('providers:verified');
    }

    socket.emit('socket:ready', {
      userId: id,
      role,
      connectedAt: new Date().toISOString()
    });
  });

  ioInstance = io;
  return io;
}

function getIO() {
  return ioInstance;
}

module.exports = {
  initSocket,
  getIO
};
