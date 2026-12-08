const LOCAL_DEVELOPMENT_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function corsOrigin(origin, callback) {
  const configuredOrigin = process.env.CLIENT_URL || 'http://localhost:5173';
  const isAllowed =
    !origin ||
    origin === configuredOrigin ||
    (process.env.NODE_ENV !== 'production' && LOCAL_DEVELOPMENT_ORIGIN.test(origin));

  callback(null, isAllowed);
}

module.exports = corsOrigin;