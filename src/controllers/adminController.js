const { User, Device, Session, Blacklist, Transaction } = require('../models');
const { deviceService, billingService } = require('../services');
const { AppError } = require('../middleware/errorHandler');

/**
 * GET /api/v1/admin/users
 */
const listUsers = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, role, search } = req.query;
    const query = {};

    if (role) query.role = role;
    if (search) {
      query.$or = [
        { email: { $regex: search, $options: 'i' } },
        { fullName: { $regex: search, $options: 'i' } },
      ];
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .sort({ createdAt: -1 })
        .skip((parseInt(page) - 1) * parseInt(limit))
        .limit(parseInt(limit)),
      User.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: {
        users,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/admin/users/:userId/ban
 */
const banUser = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;

    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          isBanned: true,
          banReason: reason || 'Violation of terms of service',
        },
      },
      { new: true }
    );

    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // Also ban all their devices
    await Device.updateMany(
      { userId: user._id },
      { $set: { status: 'banned' } }
    );

    res.status(200).json({
      success: true,
      message: `User ${user.email} has been banned.`,
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/admin/users/:userId/unban
 */
const unbanUser = async (req, res, next) => {
  try {
    const { userId } = req.params;

    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: { isBanned: false, banReason: null },
      },
      { new: true }
    );

    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // Restore devices to offline
    await Device.updateMany(
      { userId: user._id, status: 'banned' },
      { $set: { status: 'offline' } }
    );

    res.status(200).json({
      success: true,
      message: `User ${user.email} has been unbanned.`,
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/admin/devices
 */
const listAllDevices = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status, country, userId } = req.query;
    const query = {};

    if (status) query.status = status;
    if (country) query.country = country.toUpperCase();
    if (userId) query.userId = userId;

    const [devices, total] = await Promise.all([
      Device.find(query)
        .populate('userId', 'email fullName')
        .sort({ lastSeen: -1 })
        .skip((parseInt(page) - 1) * parseInt(limit))
        .limit(parseInt(limit)),
      Device.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: {
        devices,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/admin/blacklist/domain
 */
const addBlacklistEntry = async (req, res, next) => {
  try {
    const { type, value, reason, category } = req.body;

    if (!type || !value) {
      return res.status(400).json({
        success: false,
        error: 'Type and value are required.',
      });
    }

    const entry = await Blacklist.create({
      type,
      value: value.toLowerCase(),
      reason,
      category: category || 'other',
      addedBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: 'Blacklist entry added.',
      data: { entry },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/admin/blacklist
 */
const listBlacklist = async (req, res, next) => {
  try {
    const { page = 1, limit = 50, type, category } = req.query;
    const query = { isActive: true };

    if (type) query.type = type;
    if (category) query.category = category;

    const [entries, total] = await Promise.all([
      Blacklist.find(query)
        .sort({ createdAt: -1 })
        .skip((parseInt(page) - 1) * parseInt(limit))
        .limit(parseInt(limit)),
      Blacklist.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: {
        entries,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/v1/admin/blacklist/:id
 */
const removeBlacklistEntry = async (req, res, next) => {
  try {
    const entry = await Blacklist.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive: false } },
      { new: true }
    );

    if (!entry) {
      throw new AppError('Blacklist entry not found', 404, 'NOT_FOUND');
    }

    res.status(200).json({
      success: true,
      message: 'Blacklist entry removed.',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/admin/stats
 */
const getSystemStats = async (req, res, next) => {
  try {
    const [deviceStats, billingStats, activeSessions, recentTransactions] = await Promise.all([
      deviceService.getDeviceStats(),
      billingService.getSystemStats(),
      Session.countDocuments({ status: 'active' }),
      Transaction.find({ status: 'pending', type: 'withdrawal' })
        .populate('userId', 'email fullName')
        .sort({ createdAt: -1 })
        .limit(10),
    ]);

    res.status(200).json({
      success: true,
      data: {
        devices: deviceStats,
        billing: billingStats,
        activeSessions,
        recentPendingWithdrawals: recentTransactions,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  listUsers,
  banUser,
  unbanUser,
  listAllDevices,
  addBlacklistEntry,
  listBlacklist,
  removeBlacklistEntry,
  getSystemStats,
};
