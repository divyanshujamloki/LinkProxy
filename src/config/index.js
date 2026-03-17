require('dotenv').config();

module.exports = {
  // Server
  nodeEnv: process.env.NODE_ENV || 'development',
  apiPort: parseInt(process.env.API_PORT, 10) || 3000,
  gatewayPort: parseInt(process.env.GATEWAY_PORT, 10) || 8080,
  deviceManagerPort: parseInt(process.env.DEVICE_MANAGER_PORT, 10) || 8081,

  // MongoDB
  mongodbUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/proxy_network',

  // Redis
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
  },

  // JWT
  jwt: {
    secret: process.env.JWT_SECRET || 'fallback-secret',
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'fallback-refresh-secret',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },

  // Device Auth
  deviceTokenSecret: process.env.DEVICE_TOKEN_SECRET || 'device-secret',

  // Internal Service Auth
  internalSecret: process.env.INTERNAL_SECRET || 'internal-secret',
  deviceManagerUrl: process.env.DEVICE_MANAGER_URL || 'http://localhost:8081',

  // Billing
  ratePerGbCents: parseInt(process.env.RATE_PER_GB_CENTS, 10) || 100,
  aggregationIntervalMs: parseInt(process.env.AGGREGATION_INTERVAL_MS, 10) || 3600000,

  // Rate Limiting
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 900000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 100,
  },

  // Proxy
  socks5Port: parseInt(process.env.SOCKS5_PORT, 10) || 1080,
  httpProxyPort: parseInt(process.env.HTTP_PROXY_PORT, 10) || 8080,

  // Logging
  logLevel: process.env.LOG_LEVEL || 'info',
};
