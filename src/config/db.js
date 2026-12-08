const mongoose = require('mongoose');

let connectionPromise;

async function connectDB(uri) {
  const mongoUri =
    uri ||
    process.env.MONGODB_URI ||
    (process.env.NODE_ENV === 'production'
      ? null
      : 'mongodb://127.0.0.1:27017/sahulat_femhack_2026');

  if (!mongoUri) {
    throw new Error('MONGODB_URI must be configured in production.');
  }

  mongoose.set('strictQuery', true);

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(mongoUri);
  }

  try {
    await connectionPromise;
  } catch (err) {
    connectionPromise = null;
    throw err;
  }

  connectionPromise = null;
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
  return mongoose.connection;
}

module.exports = connectDB;
