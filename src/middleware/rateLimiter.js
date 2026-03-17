const rateLimit = require('express-rate-limit');
const config = require('../config');
const { getRedisClient } = require('../utils/redis');
const logger = require('../utils/logger');

/**
 * General API rate limiter
 */
const apiLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many requests, please try again later.',
    retryAfter: Math.ceil(config.rateLimit.windowMs / 1000),
  },
  keyGenerator: (req) => {
    return req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.connection?.remoteAddress || 'unknown';
  },
});

/**
 * Strict rate limiter for auth endpoints (prevent brute force)
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many authentication attempts. Please try again in 15 minutes.',
  },
  skipSuccessfulRequests: true,
});

/**
 * Per-device rate limiter using Redis
 * Limits concurrent sessions and bandwidth per hour
 */
const deviceRateLimiter = async (deviceId, maxSessionsPerDevice = 5) => {
  const redis = getRedisClient();
  const key = `device:sessions:${deviceId}`;

  try {
    const currentSessions = await redis.get(key);
    if (currentSessions && parseInt(currentSessions) >= maxSessionsPerDevice) {
      return { allowed: false, reason: 'Device has too many active sessions' };
    }
    return { allowed: true };
  } catch (err) {
    logger.error('Device rate limit check failed:', err.message);
    return { allowed: true }; // fail open
  }
};

/**
 * Business client bandwidth limiter
 * Tracks daily bandwidth usage per API key
 */
const bandwidthLimiter = async (userId, maxBytesPerDay = 10 * 1024 * 1024 * 1024) => {
  const redis = getRedisClient();
  const today = new Date().toISOString().split('T')[0];
  const key = `bandwidth:${userId}:${today}`;

  try {
    const used = await redis.get(key);
    if (used && parseInt(used) >= maxBytesPerDay) {
      return { allowed: false, reason: 'Daily bandwidth limit exceeded' };
    }
    return { allowed: true, used: parseInt(used) || 0 };
  } catch (err) {
    logger.error('Bandwidth limit check failed:', err.message);
    return { allowed: true, used: 0 };
  }
};

module.exports = {
  apiLimiter,
  authLimiter,
  deviceRateLimiter,
  bandwidthLimiter,
};
