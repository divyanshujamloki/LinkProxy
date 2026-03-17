const express = require('express');
const router = express.Router();
const metricsController = require('../controllers/metricsController');
const { authenticate, authenticateInternal } = require('../middleware/auth');

// Internal endpoint (from Proxy Gateway)
router.post('/traffic', authenticateInternal, metricsController.recordTraffic);

// Internal endpoint (device metrics)
router.get('/device/:deviceId', authenticateInternal, metricsController.getDeviceMetrics);

// User-facing endpoints (JWT auth)
router.get('/wallet', authenticate, metricsController.getWallet);
router.get('/transactions', authenticate, metricsController.getTransactions);
router.post('/withdraw', authenticate, metricsController.requestWithdrawal);
router.get('/bandwidth', authenticate, metricsController.getBandwidth);

module.exports = router;
