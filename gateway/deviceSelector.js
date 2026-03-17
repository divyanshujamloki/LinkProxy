const { deviceService } = require('../src/services');
const { getRedisClient } = require('../src/utils/redis');
const logger = require('../src/utils/logger').child('device-selector');

class DeviceSelector {
  constructor() {
    this.redis = getRedisClient();
  }

  /**
   * Select the best device for a proxy request
   * @param {Object} options
   * @param {string} options.country - required country code (optional)
   * @param {string} options.protocol - http, https, or socks5
   * @param {string} options.excludeDeviceId - device to exclude (for retry)
   * @returns {Object|null} selected device info
   */
  async selectDevice({ country, protocol = 'http', excludeDeviceId } = {}) {
    try {
      const devices = await deviceService.getAvailableDevices(country, protocol, 20);

      if (!devices || devices.length === 0) {
        logger.warn(`No available devices for country=${country}, protocol=${protocol}`);
        return null;
      }

      // Filter out excluded device
      const eligible = excludeDeviceId
        ? devices.filter((d) => d.deviceId !== excludeDeviceId)
        : devices;

      if (eligible.length === 0) return null;

      // Weighted random selection:
      // Higher trust score and lower latency = more likely to be selected
      const totalWeight = eligible.reduce((sum, d) => {
        const weight = d.trustScore * (1 / Math.max(d.latency, 1));
        return sum + weight;
      }, 0);

      let random = Math.random() * totalWeight;
      for (const device of eligible) {
        const weight = device.trustScore * (1 / Math.max(device.latency, 1));
        random -= weight;
        if (random <= 0) {
          logger.debug(`Selected device: ${device.deviceId} (country=${device.country}, latency=${device.latency}ms)`);
          return device;
        }
      }

      // Fallback to first device
      return eligible[0];
    } catch (error) {
      logger.error('Device selection error:', error.message);
      return null;
    }
  }

  /**
   * Validate authentication for a business client
   */
  async authenticateClient(apiKey) {
    if (!apiKey) return null;

    const { User } = require('../src/models');
    const { hashToken } = require('../src/utils/helpers');

    const keyHash = hashToken(apiKey);
    const user = await User.findOne({
      'apiKeys.keyHash': keyHash,
      role: 'business',
      isActive: true,
      isBanned: false,
    });

    return user;
  }
}

module.exports = DeviceSelector;
