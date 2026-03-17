require('dotenv').config();
const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const config = require('../src/config');
const connectDB = require('../src/config/database');
const { connectRedis } = require('../src/utils/redis');
const logger = require('../src/utils/logger').child('device-manager');
const ConnectionManager = require('./connectionManager');
const TunnelHandler = require('./tunnelHandler');

const app = express();
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

let connectionManager;
let tunnelHandler;

// ── WebSocket Connection Handler ──────────────────────────────
wss.on('connection', async (ws, req) => {
  const deviceToken = req.url.split('?token=')[1] || req.headers['x-device-token'];

  if (!deviceToken) {
    ws.close(4001, 'Device token required');
    logger.warn('WebSocket connection rejected: no token');
    return;
  }

  try {
    await connectionManager.handleConnection(ws, deviceToken, req);
  } catch (error) {
    logger.error('WebSocket connection error:', error.message);
    ws.close(4002, 'Authentication failed');
  }
});

// ── Internal API for Proxy Gateway ────────────────────────────

// Health check
app.get('/health', (req, res) => {
  res.json({
    success: true,
    status: 'healthy',
    service: 'device-manager',
    connections: connectionManager ? connectionManager.getConnectionCount() : 0,
    uptime: process.uptime(),
  });
});

// Middleware to authenticate internal requests
const authInternal = (req, res, next) => {
  const secret = req.headers['x-internal-secret'];
  if (secret !== config.internalSecret) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  next();
};

// Request a tunnel to a device
app.post('/tunnel/request', authInternal, async (req, res) => {
  try {
    const { deviceId, targetHost, targetPort, tunnelId } = req.body;

    if (!deviceId || !targetHost || !targetPort || !tunnelId) {
      return res.status(400).json({
        success: false,
        error: 'deviceId, targetHost, targetPort, and tunnelId are required',
      });
    }

    const result = await tunnelHandler.requestTunnel(deviceId, targetHost, targetPort, tunnelId);
    res.json({ success: true, data: result });
  } catch (error) {
    logger.error('Tunnel request error:', error.message);
    res.status(error.statusCode || 500).json({
      success: false,
      error: error.message,
    });
  }
});

// Get connection info for a device
app.get('/device/:deviceId/status', authInternal, (req, res) => {
  const { deviceId } = req.params;
  const isConnected = connectionManager.isDeviceConnected(deviceId);
  const info = connectionManager.getDeviceInfo(deviceId);

  res.json({
    success: true,
    data: { deviceId, connected: isConnected, info },
  });
});

// Send a message to a device
app.post('/device/:deviceId/message', authInternal, async (req, res) => {
  try {
    const { deviceId } = req.params;
    const { message } = req.body;

    await connectionManager.sendToDevice(deviceId, message);
    res.json({ success: true, message: 'Message sent' });
  } catch (error) {
    res.status(404).json({ success: false, error: error.message });
  }
});

// List all connected devices
app.get('/connections', authInternal, (req, res) => {
  const connections = connectionManager.getAllConnections();
  res.json({ success: true, data: { connections, count: connections.length } });
});

// ── Start Server ──────────────────────────────────────────────
const start = async () => {
  try {
    await connectDB();
    await connectRedis();

    connectionManager = new ConnectionManager();
    tunnelHandler = new TunnelHandler(connectionManager);

    server.listen(config.deviceManagerPort, () => {
      logger.info(`
╔══════════════════════════════════════════════════════════════╗
║              Device Manager Service                          ║
║──────────────────────────────────────────────────────────────║
║  WebSocket  : ws://localhost:${String(config.deviceManagerPort).padEnd(30)}║
║  Internal   : http://localhost:${String(config.deviceManagerPort).padEnd(28)}║
╚══════════════════════════════════════════════════════════════╝
      `);
    });

    // Graceful shutdown
    const shutdown = async (signal) => {
      logger.info(`${signal} received. Shutting down Device Manager...`);
      connectionManager.disconnectAll();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error('Failed to start Device Manager:', error);
    process.exit(1);
  }
};

start();
