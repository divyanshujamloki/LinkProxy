const { billingService } = require('../services');
const { Device, TrafficLog } = require('../models');
const { AppError } = require('../middleware/errorHandler');

/**
 * POST /api/v1/metrics/traffic
 * Receive bandwidth log from Proxy Gateway (internal endpoint)
 */
const recordTraffic = async (req, res, next) => {
  try {
    const { deviceId, userId, sessionId, bytesSent, bytesReceived, timestamp } = req.body;

    if (!deviceId || !userId) {
      return res.status(400).json({
        success: false,
        error: 'deviceId and userId are required.',
      });
    }

    const log = await billingService.recordTraffic({
      deviceId,
      userId,
      sessionId,
      bytesSent: bytesSent || 0,
      bytesReceived: bytesReceived || 0,
      timestamp,
    });

    res.status(201).json({
      success: true,
      data: { logId: log._id },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/metrics/device/:deviceId
 * Get device usage metrics
 */
const getDeviceMetrics = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { days = 7 } = req.query;

    const device = await Device.findOne({ deviceId });
    if (!device) {
      throw new AppError('Device not found', 404, 'DEVICE_NOT_FOUND');
    }

    const startDate = new Date();
    startDate.setDate(startDate.getDate() - parseInt(days));

    const dailyStats = await TrafficLog.aggregate([
      {
        $match: {
          deviceId: device._id,
          timestamp: { $gte: startDate },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: '%Y-%m-%d', date: '$timestamp' },
          },
          totalSent: { $sum: '$bytesSent' },
          totalReceived: { $sum: '$bytesReceived' },
          logCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    res.status(200).json({
      success: true,
      data: {
        device: {
          deviceId: device.deviceId,
          name: device.name,
          status: device.status,
          stats: device.stats,
        },
        dailyStats,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/metrics/wallet
 * Get current user's wallet info
 */
const getWallet = async (req, res, next) => {
  try {
    const wallet = await billingService.getWallet(req.user._id);

    res.status(200).json({
      success: true,
      data: { wallet },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/metrics/transactions
 * Get current user's transaction history
 */
const getTransactions = async (req, res, next) => {
  try {
    const { page, limit, type, status } = req.query;
    const result = await billingService.getTransactions(req.user._id, {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 20,
      type,
      status,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/metrics/withdraw
 * Request a withdrawal
 */
const requestWithdrawal = async (req, res, next) => {
  try {
    const { amount, method, details } = req.body;

    if (!amount || !method) {
      return res.status(400).json({
        success: false,
        error: 'Amount and withdrawal method are required.',
      });
    }

    const transaction = await billingService.requestWithdrawal(
      req.user._id,
      parseInt(amount),
      { method, details }
    );

    res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted.',
      data: { transaction },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/metrics/bandwidth
 * Get daily bandwidth stats for current user
 */
const getBandwidth = async (req, res, next) => {
  try {
    const { days = 7 } = req.query;
    const stats = await billingService.getDailyBandwidth(req.user._id, parseInt(days));

    res.status(200).json({
      success: true,
      data: { stats },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  recordTraffic,
  getDeviceMetrics,
  getWallet,
  getTransactions,
  requestWithdrawal,
  getBandwidth,
};
