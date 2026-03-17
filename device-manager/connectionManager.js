const { v4: uuidv4 } = require('uuid');
const { deviceService } = require('../src/services');
const { getRedisClient } = require('../src/utils/redis');
const logger = require('../src/utils/logger').child('connection-manager');

const HEARTBEAT_INTERVAL = 30000;   // 30 seconds
const HEARTBEAT_TIMEOUT = 90000;    // 90 seconds - mark offline if no heartbeat
const INSTANCE_ID = `dm-${uuidv4().slice(0, 8)}`;

class ConnectionManager {
  constructor() {
    // In-memory map of deviceId -> { ws, deviceDoc, connectedAt, lastHeartbeat }
    this.connections = new Map();

    // Start heartbeat checker
    this.heartbeatChecker = setInterval(() => this.checkHeartbeats(), HEARTBEAT_INTERVAL);

    logger.info(`ConnectionManager initialized (instance: ${INSTANCE_ID})`);
  }

  /**
   * Handle a new WebSocket connection from a device
   */
  async handleConnection(ws, deviceToken, req) {
    // Authenticate device
    const device = await deviceService.authenticateDevice(deviceToken);
    const deviceId = device.deviceId;

    // If device is already connected, close old connection
    if (this.connections.has(deviceId)) {
      const oldConn = this.connections.get(deviceId);
      logger.warn(`Device ${deviceId} reconnecting. Closing old connection.`);
      oldConn.ws.close(4003, 'Replaced by new connection');
    }

    // Extract IP info from request
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress || '0.0.0.0';

    // Store connection
    const connectionInfo = {
      ws,
      deviceDoc: device,
      deviceId,
      userId: device.userId.toString(),
      connectedAt: new Date(),
      lastHeartbeat: Date.now(),
      ip: clientIp,
      tunnels: new Map(), // tunnelId -> tunnel handler
    };

    this.connections.set(deviceId, connectionInfo);

    // Update device status to online
    await deviceService.updateDeviceStatus(deviceId, 'online', {
      ip: clientIp,
      instanceId: INSTANCE_ID,
      latencyMs: 0,
    });

    logger.info(`Device connected: ${deviceId} (IP: ${clientIp})`);

    // ── WebSocket Event Handlers ────────────────────────────────

    // Handle incoming messages from device
    ws.on('message', (data) => {
      this.handleMessage(deviceId, data);
    });

    // Handle device disconnect
    ws.on('close', async (code, reason) => {
      logger.info(`Device disconnected: ${deviceId} (code: ${code})`);
      this.connections.delete(deviceId);
      await deviceService.updateDeviceStatus(deviceId, 'offline');
    });

    // Handle errors
    ws.on('error', (error) => {
      logger.error(`WebSocket error for device ${deviceId}:`, error.message);
    });

    // Handle pong (heartbeat response)
    ws.on('pong', () => {
      if (this.connections.has(deviceId)) {
        this.connections.get(deviceId).lastHeartbeat = Date.now();
      }
    });

    // Send welcome message
    this.sendToDeviceWs(ws, {
      type: 'welcome',
      deviceId,
      instanceId: INSTANCE_ID,
      heartbeatInterval: HEARTBEAT_INTERVAL,
    });
  }

  /**
   * Handle incoming message from a device
   */
  handleMessage(deviceId, rawData) {
    try {
      const data = JSON.parse(rawData.toString());

      switch (data.type) {
        case 'heartbeat':
          this.handleHeartbeat(deviceId, data);
          break;

        case 'tunnel_ready':
          this.handleTunnelReady(deviceId, data);
          break;

        case 'tunnel_data':
          this.handleTunnelData(deviceId, data);
          break;

        case 'tunnel_close':
          this.handleTunnelClose(deviceId, data);
          break;

        case 'tunnel_error':
          this.handleTunnelError(deviceId, data);
          break;

        case 'device_info':
          this.handleDeviceInfo(deviceId, data);
          break;

        default:
          logger.debug(`Unknown message type from ${deviceId}: ${data.type}`);
      }
    } catch (error) {
      logger.error(`Invalid message from device ${deviceId}:`, error.message);
    }
  }

  /**
   * Handle heartbeat from device
   */
  handleHeartbeat(deviceId, data) {
    const conn = this.connections.get(deviceId);
    if (conn) {
      conn.lastHeartbeat = Date.now();

      // Send pong back
      this.sendToDeviceWs(conn.ws, {
        type: 'heartbeat_ack',
        timestamp: Date.now(),
      });
    }
  }

  /**
   * Handle tunnel ready message (device has connected to target)
   */
  handleTunnelReady(deviceId, data) {
    const conn = this.connections.get(deviceId);
    if (!conn) return;

    const { tunnelId } = data;
    const tunnel = conn.tunnels.get(tunnelId);
    if (tunnel && tunnel.resolve) {
      tunnel.resolve({ tunnelId, deviceId, status: 'ready' });
    }
  }

  /**
   * Handle tunnel data (binary data from device's connection to target)
   */
  handleTunnelData(deviceId, data) {
    const conn = this.connections.get(deviceId);
    if (!conn) return;

    const { tunnelId, payload } = data;
    const tunnel = conn.tunnels.get(tunnelId);
    if (tunnel && tunnel.onData) {
      tunnel.onData(Buffer.from(payload, 'base64'));
    }
  }

  /**
   * Handle tunnel close
   */
  handleTunnelClose(deviceId, data) {
    const conn = this.connections.get(deviceId);
    if (!conn) return;

    const { tunnelId } = data;
    const tunnel = conn.tunnels.get(tunnelId);
    if (tunnel && tunnel.onClose) {
      tunnel.onClose();
    }
    conn.tunnels.delete(tunnelId);
  }

  /**
   * Handle tunnel error
   */
  handleTunnelError(deviceId, data) {
    const conn = this.connections.get(deviceId);
    if (!conn) return;

    const { tunnelId, error } = data;
    const tunnel = conn.tunnels.get(tunnelId);
    if (tunnel) {
      if (tunnel.reject) {
        tunnel.reject(new Error(error || 'Tunnel error'));
      }
      if (tunnel.onError) {
        tunnel.onError(error);
      }
    }
    conn.tunnels.delete(tunnelId);
  }

  /**
   * Handle device info update
   */
  async handleDeviceInfo(deviceId, data) {
    const { capabilities, version, type } = data;
    const updates = {};
    if (capabilities) updates.capabilities = capabilities;
    if (version) updates.version = version;
    if (type) updates.type = type;

    if (Object.keys(updates).length > 0) {
      const { Device } = require('../src/models');
      await Device.findOneAndUpdate({ deviceId }, { $set: updates });
    }
  }

  /**
   * Check heartbeats and disconnect stale devices
   */
  async checkHeartbeats() {
    const now = Date.now();

    for (const [deviceId, conn] of this.connections) {
      // Send ping
      if (conn.ws.readyState === 1) { // OPEN
        conn.ws.ping();
      }

      // Check if heartbeat timeout exceeded
      if (now - conn.lastHeartbeat > HEARTBEAT_TIMEOUT) {
        logger.warn(`Device ${deviceId} heartbeat timeout. Disconnecting.`);
        conn.ws.close(4004, 'Heartbeat timeout');
        this.connections.delete(deviceId);
        await deviceService.updateDeviceStatus(deviceId, 'offline');
      }
    }
  }

  /**
   * Send a JSON message to a device
   */
  sendToDevice(deviceId, message) {
    const conn = this.connections.get(deviceId);
    if (!conn) {
      throw new Error(`Device ${deviceId} is not connected`);
    }
    this.sendToDeviceWs(conn.ws, message);
  }

  /**
   * Send message via WebSocket
   */
  sendToDeviceWs(ws, message) {
    if (ws.readyState === 1) { // OPEN
      ws.send(JSON.stringify(message));
    }
  }

  /**
   * Check if a device is connected
   */
  isDeviceConnected(deviceId) {
    const conn = this.connections.get(deviceId);
    return conn && conn.ws.readyState === 1;
  }

  /**
   * Get device connection info
   */
  getDeviceInfo(deviceId) {
    const conn = this.connections.get(deviceId);
    if (!conn) return null;

    return {
      deviceId,
      userId: conn.userId,
      ip: conn.ip,
      connectedAt: conn.connectedAt,
      lastHeartbeat: new Date(conn.lastHeartbeat),
      activeTunnels: conn.tunnels.size,
    };
  }

  /**
   * Get all connection summaries
   */
  getAllConnections() {
    const result = [];
    for (const [deviceId, conn] of this.connections) {
      result.push({
        deviceId,
        userId: conn.userId,
        ip: conn.ip,
        connectedAt: conn.connectedAt,
        activeTunnels: conn.tunnels.size,
      });
    }
    return result;
  }

  /**
   * Get total connection count
   */
  getConnectionCount() {
    return this.connections.size;
  }

  /**
   * Register a tunnel handler for a device
   */
  registerTunnel(deviceId, tunnelId, handlers) {
    const conn = this.connections.get(deviceId);
    if (!conn) {
      throw new Error(`Device ${deviceId} is not connected`);
    }
    conn.tunnels.set(tunnelId, handlers);
  }

  /**
   * Disconnect all devices (for shutdown)
   */
  disconnectAll() {
    clearInterval(this.heartbeatChecker);
    for (const [deviceId, conn] of this.connections) {
      conn.ws.close(1001, 'Server shutting down');
    }
    this.connections.clear();
    logger.info('All device connections closed');
  }
}

module.exports = ConnectionManager;
