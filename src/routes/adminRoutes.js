const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { authenticate, authorize } = require('../middleware/auth');

// All admin routes require authentication + admin role
router.use(authenticate);
router.use(authorize('admin'));

// User management
router.get('/users', adminController.listUsers);
router.put('/users/:userId/ban', adminController.banUser);
router.put('/users/:userId/unban', adminController.unbanUser);

// Device management
router.get('/devices', adminController.listAllDevices);

// Blacklist management
router.get('/blacklist', adminController.listBlacklist);
router.post('/blacklist', adminController.addBlacklistEntry);
router.delete('/blacklist/:id', adminController.removeBlacklistEntry);

// System stats
router.get('/stats', adminController.getSystemStats);

module.exports = router;
