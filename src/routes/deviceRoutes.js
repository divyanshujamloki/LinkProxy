const express = require('express');
const router = express.Router();
const deviceController = require('../controllers/deviceController');
const { authenticate } = require('../middleware/auth');

// All device routes require authentication
router.use(authenticate);

router.post('/register', deviceController.registerDevice);
router.get('/', deviceController.listDevices);
router.get('/:deviceId', deviceController.getDevice);
router.put('/:deviceId', deviceController.updateDevice);
router.delete('/:deviceId', deviceController.deleteDevice);

module.exports = router;
