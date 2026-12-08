const Notification = require('../models/Notification');
const { getIO } = require('../sockets');

/**
 * Persists a notification in MongoDB and emits it in real time over Socket.IO
 * along with the updated unread count for the target user.
 */
async function createAndEmitNotification({
  userId,
  title,
  message,
  type = 'system',
  relatedBooking = null,
  trackingNumber = ''
}) {
  const notification = await Notification.create({
    user: userId,
    title,
    message,
    type,
    relatedBooking,
    trackingNumber
  });

  const unreadCount = await Notification.countDocuments({ user: userId, isRead: false });

  const io = getIO();
  if (io) {
    io.to(`user:${String(userId)}`).emit('notification:new', {
      notification,
      unreadCount
    });
  }

  return { notification, unreadCount };
}

module.exports = {
  createAndEmitNotification
};
