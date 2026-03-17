const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const { Device } = require('../models');
const { getRedisClient } = require('../utils/redis');
const { generateToken, hashToken } = require('../utils/helpers');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

class DeviceService {
  /**
   * Register a new device for a user
   * Returns a device token that the client application uses to authenticate
   */
  async registerDevice(userId, { name, type }) {
    // Check device limit per user
    const deviceCount = await Device.countDocuments({ userId });
    if (deviceCount >= 10) {
      throw new AppError('Maximum 10 devices per account', 400, 'MAX_DEVICES');
    }

    const deviceId = uuidv4();
    const rawToken = `dt_${generateToken(32)}`;
    const tokenHash = hashToken(rawToken);

    const device = await Device.create({
      deviceId,
      userId,
      name: name || `Device ${deviceCount + 1}`,
      type: type || 'desktop',
      tokenHash,
    });

    logger.info(`Device registered: ${deviceId} for user ${userId}`);

    return {
      device: device.toJSON(),
      deviceToken: rawToken, // only returned once
    };
  }

  /**
   * Get all devices for a user
   */
  async getUserDevices(userId) {
    const devices = await Device.find({ userId }).sort({ createdAt: -1 });
    return devices;
  }

  /**
   * Get a single device by ID
   */
  async getDevice(deviceId, userId) {
    const device = await Device.findOne({ deviceId, userId });
    if (!device) {
      throw new AppError('Device not found', 404, 'DEVICE_NOT_FOUND');
    }
    return device;
  }

  /**
   * Update device properties
   */
  async updateDevice(deviceId, userId, updates) {
    const allowedUpdates = ['name', 'type'];
    const filteredUpdates = {};
    for (const key of allowedUpdates) {
      if (updates[key] !== undefined) {
        filteredUpdates[key] = updates[key];
      }
    }

    const device = await Device.findOneAndUpdate(
      { deviceId, userId },
      { $set: filteredUpdates },
      { new: true, runValidators: true }
    );

    if (!device) {
      throw new AppError('Device not found', 404, 'DEVICE_NOT_FOUND');
    }

    return device;
  }

  /**
   * Remove a device
   */
  async removeDevice(deviceId, userId) {
    const device = await Device.findOneAndDelete({ deviceId, userId });
    if (!device) {
      throw new AppError('Device not found', 404, 'DEVICE_NOT_FOUND');
    }

    // Remove from Redis device registry
    const redis = getRedisClient();
    await redis.del(`device:${deviceId}`);
    if (device.country) {
      await redis.zrem(`devices:country:${device.country}`, deviceId);
    }

    logger.info(`Device removed: ${deviceId} for user ${userId}`);
    return device;
  }

  /**
   * Authenticate device by token (used by Device Manager during WebSocket handshake)
   */
  async authenticateDevice(rawToken) {
    const tokenHash = hashToken(rawToken);
    const device = await Device.findOne({ tokenHash }).select('+tokenHash');

    if (!device) {
      throw new AppError('Invalid device token', 401, 'INVALID_DEVICE_TOKEN');
    }

    if (device.status === 'banned') {
      throw new AppError('Device has been banned', 403, 'DEVICE_BANNED');
    }

    return device;
  }

  /**
   * Update device status and metadata in Redis + MongoDB
   */
  async updateDeviceStatus(deviceId, status, metadata = {}) {
    const redis = getRedisClient();
    const updateData = {
      status,
      lastSeen: new Date(),
      ...metadata,
    };

    // Update MongoDB
    const device = await Device.findOneAndUpdate(
      { deviceId },
      { $set: updateData },
      { new: true }
    );

    if (!device) return null;

    // Update Redis device registry
    const redisData = {
      deviceId,
      userId: device.userId.toString(),
      status,
      ip: device.ip || '',
      country: device.country || '',
      city: device.city || '',
      latency: metadata.latencyMs || 0,
      activeSessions: device.stats.activeSessions || 0,
      lastSeen: Date.now(),
      instanceId: metadata.instanceId || '',
      trustScore: device.trustScore || 100,
      supportsHttp: device.capabilities.supportsHttp ? '1' : '0',
      supportsHttps: device.capabilities.supportsHttps ? '1' : '0',
      supportsSocks5: device.capabilities.supportsSocks5 ? '1' : '0',
    };

    await redis.hmset(`device:${deviceId}`, redisData);

    if (status === 'online') {
      // Set TTL of 120 seconds (heartbeat should refresh this)
      await redis.expire(`device:${deviceId}`, 120);

      // Add to country-based sorted set (score = latency for selection)
      if (device.country) {
        await redis.zadd(
          `devices:country:${device.country}`,
          metadata.latencyMs || 9999,
          deviceId
        );
      }
    } else if (status === 'offline') {
      // Remove from country sorted sets
      if (device.country) {
        await redis.zrem(`devices:country:${device.country}`, deviceId);
      }
    }

    return device;
  }

  /**
   * Get available devices by country for proxy routing
   */
  async getAvailableDevices(country, protocol = 'http', limit = 10) {
    const redis = getRedisClient();

    let deviceIds;
    if (country) {
      // Get top N devices by lowest latency in the requested country
      deviceIds = await redis.zrange(`devices:country:${country.toUpperCase()}`, 0, limit - 1);
    } else {
      // Scan for any online devices
      const keys = await redis.keys('device:*');
      deviceIds = [];
      for (const key of keys.slice(0, limit * 2)) {
        const status = await redis.hget(key, 'status');
        if (status === 'online') {
          deviceIds.push(key.replace('device:', ''));
        }
      }
    }

    if (!deviceIds || deviceIds.length === 0) {
      return [];
    }

    // Filter by protocol support and active sessions
    const eligibleDevices = [];
    for (const did of deviceIds) {
      const deviceData = await redis.hgetall(`device:${did}`);
      if (!deviceData || deviceData.status !== 'online') continue;

      // Check protocol support
      const protocolKey = `supports${protocol.charAt(0).toUpperCase() + protocol.slice(1)}`;
      if (deviceData[protocolKey] !== '1') continue;

      // Check session limit
      if (parseInt(deviceData.activeSessions || '0') >= 5) continue;

      eligibleDevices.push({
        deviceId: did,
        ...deviceData,
        latency: parseInt(deviceData.latency || '9999'),
        activeSessions: parseInt(deviceData.activeSessions || '0'),
        trustScore: parseInt(deviceData.trustScore || '100'),
      });
    }

    // Sort by trust score (desc) then latency (asc)
    eligibleDevices.sort((a, b) => {
      if (b.trustScore !== a.trustScore) return b.trustScore - a.trustScore;
      return a.latency - b.latency;
    });

    return eligibleDevices.slice(0, limit);
  }

  /**
   * Increment active session count for a device
   */
  async incrementSessions(deviceId) {
    const redis = getRedisClient();
    await redis.hincrby(`device:${deviceId}`, 'activeSessions', 1);
    await Device.findOneAndUpdate(
      { deviceId },
      { $inc: { 'stats.activeSessions': 1, 'stats.totalSessions': 1 } }
    );
  }

  /**
   * Decrement active session count for a device
   */
  async decrementSessions(deviceId) {
    const redis = getRedisClient();
    await redis.hincrby(`device:${deviceId}`, 'activeSessions', -1);
    await Device.findOneAndUpdate(
      { deviceId },
      { $inc: { 'stats.activeSessions': -1 } }
    );
  }

  /**
   * Get system-wide device stats
   */
  async getDeviceStats() {
    const [total, online, offline, banned] = await Promise.all([
      Device.countDocuments(),
      Device.countDocuments({ status: 'online' }),
      Device.countDocuments({ status: 'offline' }),
      Device.countDocuments({ status: 'banned' }),
    ]);

    const countryBreakdown = await Device.aggregate([
      { $match: { status: 'online' } },
      { $group: { _id: '$country', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 20 },
    ]);

    return { total, online, offline, banned, countryBreakdown };
  }
}

module.exports = new DeviceService();
