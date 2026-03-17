const config = require('../config');
const { User, TrafficLog, Transaction } = require('../models');
const { getRedisClient } = require('../utils/redis');
const { calculateEarnings, formatBytes } = require('../utils/helpers');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

class BillingService {
  /**
   * Record a traffic log entry from the gateway
   */
  async recordTraffic({ deviceId, userId, sessionId, bytesSent, bytesReceived, timestamp }) {
    const log = await TrafficLog.create({
      deviceId,
      userId,
      sessionId,
      bytesSent,
      bytesReceived,
      timestamp: timestamp || new Date(),
    });

    // Update real-time counters in Redis
    const redis = getRedisClient();
    const today = new Date().toISOString().split('T')[0];
    const totalBytes = bytesSent + bytesReceived;

    await Promise.all([
      redis.incrby(`bandwidth:user:${userId}:${today}`, totalBytes),
      redis.incrby(`bandwidth:device:${deviceId}:${today}`, totalBytes),
      redis.incrby(`bandwidth:total:${today}`, totalBytes),
    ]);

    // Set TTL on daily counters (48 hours)
    await Promise.all([
      redis.expire(`bandwidth:user:${userId}:${today}`, 172800),
      redis.expire(`bandwidth:device:${deviceId}:${today}`, 172800),
      redis.expire(`bandwidth:total:${today}`, 172800),
    ]);

    return log;
  }

  /**
   * Aggregate unprocessed traffic logs and update user wallets
   */
  async aggregateTrafficLogs() {
    logger.info('Starting traffic log aggregation...');

    // Find unprocessed logs
    const aggregation = await TrafficLog.aggregate([
      { $match: { processed: false } },
      {
        $group: {
          _id: '$userId',
          totalBytesSent: { $sum: '$bytesSent' },
          totalBytesReceived: { $sum: '$bytesReceived' },
          logIds: { $push: '$_id' },
          count: { $sum: 1 },
        },
      },
    ]);

    let totalUsersUpdated = 0;
    let totalEarningsDistributed = 0;

    for (const entry of aggregation) {
      const totalBytes = entry.totalBytesSent + entry.totalBytesReceived;
      const earnings = calculateEarnings(totalBytes, config.ratePerGbCents);

      if (earnings > 0) {
        // Atomically update user wallet
        await User.findByIdAndUpdate(entry._id, {
          $inc: {
            'wallet.balance': earnings,
            'wallet.totalEarned': earnings,
          },
          $set: { 'wallet.updatedAt': new Date() },
        });

        // Record earning transaction
        await Transaction.create({
          userId: entry._id,
          type: 'earning',
          amount: earnings,
          description: `Bandwidth sharing: ${formatBytes(totalBytes)} (${entry.count} log entries)`,
          status: 'completed',
          completedAt: new Date(),
          metadata: {
            totalBytesSent: entry.totalBytesSent,
            totalBytesReceived: entry.totalBytesReceived,
            logCount: entry.count,
          },
        });

        totalUsersUpdated++;
        totalEarningsDistributed += earnings;
      }

      // Mark logs as processed
      await TrafficLog.updateMany(
        { _id: { $in: entry.logIds } },
        { $set: { processed: true } }
      );
    }

    logger.info(
      `Aggregation complete: ${totalUsersUpdated} users updated, ` +
      `${totalEarningsDistributed} cents distributed`
    );

    return { totalUsersUpdated, totalEarningsDistributed };
  }

  /**
   * Get user wallet information
   */
  async getWallet(userId) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }
    return user.wallet;
  }

  /**
   * Get transaction history for a user
   */
  async getTransactions(userId, { page = 1, limit = 20, type, status } = {}) {
    const query = { userId };
    if (type) query.type = type;
    if (status) query.status = status;

    const [transactions, total] = await Promise.all([
      Transaction.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Transaction.countDocuments(query),
    ]);

    return {
      transactions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Request a withdrawal
   */
  async requestWithdrawal(userId, amount, { method, details }) {
    if (amount < 500) { // minimum $5.00 (500 cents)
      throw new AppError('Minimum withdrawal is $5.00', 400, 'MIN_WITHDRAWAL');
    }

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    if (user.wallet.balance < amount) {
      throw new AppError('Insufficient balance', 400, 'INSUFFICIENT_BALANCE');
    }

    // Deduct from balance atomically
    const result = await User.findOneAndUpdate(
      { _id: userId, 'wallet.balance': { $gte: amount } },
      {
        $inc: { 'wallet.balance': -amount },
        $set: { 'wallet.updatedAt': new Date() },
      },
      { new: true }
    );

    if (!result) {
      throw new AppError('Insufficient balance (concurrent modification)', 400, 'INSUFFICIENT_BALANCE');
    }

    const transaction = await Transaction.create({
      userId,
      type: 'withdrawal',
      amount: -amount,
      description: `Withdrawal via ${method}`,
      status: 'pending',
      metadata: { method, details },
    });

    logger.info(`Withdrawal requested: ${userId} - $${(amount / 100).toFixed(2)} via ${method}`);

    return transaction;
  }

  /**
   * Get daily bandwidth stats for a user
   */
  async getDailyBandwidth(userId, days = 7) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const stats = await TrafficLog.aggregate([
      {
        $match: {
          userId: userId,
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
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    return stats;
  }

  /**
   * Get system-wide billing stats
   */
  async getSystemStats() {
    const redis = getRedisClient();
    const today = new Date().toISOString().split('T')[0];

    const [
      todayBandwidth,
      totalUsers,
      totalPending,
      totalCompleted,
    ] = await Promise.all([
      redis.get(`bandwidth:total:${today}`),
      User.countDocuments(),
      Transaction.countDocuments({ status: 'pending', type: 'withdrawal' }),
      Transaction.aggregate([
        { $match: { type: 'earning', status: 'completed' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    return {
      todayBandwidth: parseInt(todayBandwidth) || 0,
      todayBandwidthFormatted: formatBytes(parseInt(todayBandwidth) || 0),
      totalUsers,
      pendingWithdrawals: totalPending,
      totalEarningsDistributed: totalCompleted[0]?.total || 0,
    };
  }
}

module.exports = new BillingService();
