const { deviceService } = require('../services');

/**
 * POST /api/v1/devices/register
 */
const registerDevice = async (req, res, next) => {
  try {
    const { name, type } = req.body;
    const result = await deviceService.registerDevice(req.user._id, { name, type });

    res.status(201).json({
      success: true,
      message: 'Device registered. Save the device token — it will not be shown again.',
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/devices
 */
const listDevices = async (req, res, next) => {
  try {
    const devices = await deviceService.getUserDevices(req.user._id);

    res.status(200).json({
      success: true,
      data: { devices, count: devices.length },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/devices/:deviceId
 */
const getDevice = async (req, res, next) => {
  try {
    const device = await deviceService.getDevice(req.params.deviceId, req.user._id);

    res.status(200).json({
      success: true,
      data: { device },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/v1/devices/:deviceId
 */
const updateDevice = async (req, res, next) => {
  try {
    const device = await deviceService.updateDevice(
      req.params.deviceId,
      req.user._id,
      req.body
    );

    res.status(200).json({
      success: true,
      data: { device },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/v1/devices/:deviceId
 */
const deleteDevice = async (req, res, next) => {
  try {
    await deviceService.removeDevice(req.params.deviceId, req.user._id);

    res.status(200).json({
      success: true,
      message: 'Device removed successfully.',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  registerDevice,
  listDevices,
  getDevice,
  updateDevice,
  deleteDevice,
};
