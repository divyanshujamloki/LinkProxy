const Redis = require('ioredis');
const config = require('../config');
const logger = require('./logger');

let redisClient = null;

const getRedisClient = () => {
  if (redisClient) return redisClient;

  redisClient = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
      const delay = Math.min(times * 200, 5000);
      logger.warn(`Redis retry attempt ${times}, reconnecting in ${delay}ms`);
      return delay;
    },
    lazyConnect: true,
  });

  redisClient.on('connect', () => {
    logger.info('Redis connected');
  });

  redisClient.on('error', (err) => {
    logger.error('Redis error:', err.message);
  });

  redisClient.on('close', () => {
    logger.warn('Redis connection closed');
  });

  return redisClient;
};

/**
 * Connect Redis (call once at startup)
 */
const connectRedis = async () => {
  const client = getRedisClient();
  try {
    await client.connect();
    return client;
  } catch (err) {
    logger.error('Redis connection failed:', err.message);
    // Non-fatal: services can still operate with degraded functionality
    return client;
  }
};

/**
 * Gracefully close Redis connection
 */
const closeRedis = async () => {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    logger.info('Redis disconnected gracefully');
  }
};

module.exports = {
  getRedisClient,
  connectRedis,
  closeRedis,
};
