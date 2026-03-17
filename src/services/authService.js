const jwt = require('jsonwebtoken');
const config = require('../config');
const { User } = require('../models');
const { getRedisClient } = require('../utils/redis');
const { generateToken, hashToken } = require('../utils/helpers');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

class AuthService {
  /**
   * Register a new user
   */
  async register({ email, password, fullName, role = 'user' }) {
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      throw new AppError('Email already registered', 409, 'EMAIL_EXISTS');
    }

    const user = await User.create({
      email: email.toLowerCase(),
      passwordHash: password, // will be hashed by pre-save hook
      fullName,
      role,
    });

    const tokens = await this.generateTokenPair(user);

    logger.info(`User registered: ${user.email} (${user.role})`);

    return {
      user: user.toJSON(),
      ...tokens,
    };
  }

  /**
   * Login user with email and password
   */
  async login({ email, password }) {
    const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
    if (!user) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    if (user.isBanned) {
      throw new AppError('Account has been suspended', 403, 'ACCOUNT_BANNED');
    }

    if (!user.isActive) {
      throw new AppError('Account is deactivated', 403, 'ACCOUNT_INACTIVE');
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    // Update last login
    user.lastLogin = new Date();
    user.cleanExpiredTokens();

    const tokens = await this.generateTokenPair(user);
    await user.save();

    logger.info(`User logged in: ${user.email}`);

    return {
      user: user.toJSON(),
      ...tokens,
    };
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshToken(refreshToken) {
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, config.jwt.refreshSecret);
    } catch (err) {
      throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // Verify refresh token exists in user's stored tokens
    const tokenHash = hashToken(refreshToken);
    const storedToken = user.refreshTokens.find(
      (t) => t.tokenHash === tokenHash && t.expiresAt > new Date()
    );

    if (!storedToken) {
      throw new AppError('Refresh token not found or expired', 401, 'REFRESH_TOKEN_INVALID');
    }

    // Remove old refresh token
    user.refreshTokens = user.refreshTokens.filter(
      (t) => t.tokenHash !== tokenHash
    );

    // Generate new token pair
    const tokens = await this.generateTokenPair(user);
    await user.save();

    return tokens;
  }

  /**
   * Logout - blacklist current access token
   */
  async logout(token, userId) {
    const redis = getRedisClient();

    // Blacklist the access token until it expires
    try {
      const decoded = jwt.decode(token);
      const ttl = decoded.exp - Math.floor(Date.now() / 1000);
      if (ttl > 0) {
        await redis.setex(`blacklist:${token}`, ttl, '1');
      }
    } catch (err) {
      // Token might be malformed but that's fine for logout
    }

    // Remove all refresh tokens for this user (full logout)
    await User.findByIdAndUpdate(userId, { $set: { refreshTokens: [] } });

    logger.info(`User logged out: ${userId}`);
  }

  /**
   * Generate API key for business client
   */
  async generateApiKey(userId, name) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    if (user.role !== 'business' && user.role !== 'admin') {
      throw new AppError('Only business accounts can generate API keys', 403, 'FORBIDDEN');
    }

    if (user.apiKeys.length >= 5) {
      throw new AppError('Maximum 5 API keys allowed', 400, 'MAX_API_KEYS');
    }

    const rawKey = `pk_${generateToken(32)}`;
    const keyHash = hashToken(rawKey);

    user.apiKeys.push({
      key: rawKey.slice(0, 8) + '...' + rawKey.slice(-4), // masked
      keyHash,
      name,
    });

    await user.save();

    logger.info(`API key generated for user: ${userId}, name: ${name}`);

    // Return raw key only once
    return { apiKey: rawKey, name };
  }

  /**
   * Generate JWT access + refresh token pair
   */
  async generateTokenPair(user) {
    const accessToken = jwt.sign(
      { userId: user._id, role: user.role },
      config.jwt.secret,
      { expiresIn: config.jwt.expiresIn }
    );

    const refreshToken = jwt.sign(
      { userId: user._id },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiresIn }
    );

    // Store refresh token hash in user document
    const tokenHash = hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    user.refreshTokens.push({ tokenHash, expiresAt });

    // Keep only last 5 refresh tokens
    if (user.refreshTokens.length > 5) {
      user.refreshTokens = user.refreshTokens.slice(-5);
    }

    return { accessToken, refreshToken, expiresIn: config.jwt.expiresIn };
  }
}

module.exports = new AuthService();
