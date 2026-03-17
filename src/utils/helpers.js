const crypto = require('crypto');

/**
 * Generate a cryptographically secure random token
 */
const generateToken = (length = 48) => {
  return crypto.randomBytes(length).toString('hex');
};

/**
 * Hash a token for storage (SHA-256)
 */
const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Convert bytes to human-readable format
 */
const formatBytes = (bytes) => {
  if (bytes === 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
};

/**
 * Calculate earnings from bytes (in cents)
 */
const calculateEarnings = (bytes, ratePerGbCents) => {
  const gb = bytes / (1024 * 1024 * 1024);
  return Math.floor(gb * ratePerGbCents);
};

/**
 * Extract IP from request (handles proxies)
 */
const getClientIp = (req) => {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.connection?.remoteAddress ||
    req.socket?.remoteAddress ||
    '0.0.0.0'
  );
};

/**
 * Sleep utility
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Retry a function with exponential backoff
 */
const retry = async (fn, maxRetries = 3, baseDelay = 1000) => {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === maxRetries - 1) throw err;
      await sleep(baseDelay * Math.pow(2, i));
    }
  }
};

module.exports = {
  generateToken,
  hashToken,
  formatBytes,
  calculateEarnings,
  getClientIp,
  sleep,
  retry,
};
