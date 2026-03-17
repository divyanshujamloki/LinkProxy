const jwt = require('jsonwebtoken');
const config = require('../config');
const { User } = require('../models');
const { getRedisClient } = require('../utils/redis');
const { hashToken } = require('../utils/helpers');
const logger = require('../utils/logger');

/**
 * Authenticate JWT token from Authorization header
 */
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Access denied. No token provided.',
      });
    }

    const token = authHeader.split(' ')[1];

    // Check if token is blacklisted (logged out)
    const redis = getRedisClient();
    const isBlacklisted = await redis.get(`blacklist:${token}`);
    if (isBlacklisted) {
      return res.status(401).json({
        success: false,
        error: 'Token has been revoked.',
      });
    }

    const decoded = jwt.verify(token, config.jwt.secret);
    const user = await User.findById(decoded.userId);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'User not found.',
      });
    }

    if (user.isBanned) {
      return res.status(403).json({
        success: false,
        error: 'Account has been suspended.',
        reason: user.banReason,
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        error: 'Account is deactivated.',
      });
    }

    req.user = user;
    req.token = token;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Token expired.',
        code: 'TOKEN_EXPIRED',
      });
    }
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        error: 'Invalid token.',
      });
    }
    logger.error('Auth middleware error:', error);
    return res.status(500).json({
      success: false,
      error: 'Authentication error.',
    });
  }
};

/**
 * Authorize by role(s)
 */
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Insufficient permissions.',
      });
    }
    next();
  };
};

/**
 * Authenticate API key for business clients
 */
const authenticateApiKey = async (req, res, next) => {
  try {
    const apiKey = req.headers['x-api-key'];
    if (!apiKey) {
      return res.status(401).json({
        success: false,
        error: 'API key required.',
      });
    }

    const keyHash = hashToken(apiKey);
    const user = await User.findOne({
      'apiKeys.keyHash': keyHash,
      role: 'business',
      isActive: true,
      isBanned: false,
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid API key.',
      });
    }

    // Check IP whitelist if configured
    if (user.ipWhitelist && user.ipWhitelist.length > 0) {
      const clientIp =
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.connection?.remoteAddress;

      if (!user.ipWhitelist.includes(clientIp)) {
        return res.status(403).json({
          success: false,
          error: 'IP not whitelisted.',
        });
      }
    }

    // Update last used timestamp
    await User.updateOne(
      { _id: user._id, 'apiKeys.keyHash': keyHash },
      { $set: { 'apiKeys.$.lastUsed': new Date() } }
    );

    req.user = user;
    req.apiKey = apiKey;
    next();
  } catch (error) {
    logger.error('API key auth error:', error);
    return res.status(500).json({
      success: false,
      error: 'Authentication error.',
    });
  }
};

/**
 * Authenticate internal service calls
 */
const authenticateInternal = (req, res, next) => {
  const secret = req.headers['x-internal-secret'];
  if (!secret || secret !== config.internalSecret) {
    return res.status(401).json({
      success: false,
      error: 'Invalid internal secret.',
    });
  }
  next();
};

module.exports = {
  authenticate,
  authorize,
  authenticateApiKey,
  authenticateInternal,
};
