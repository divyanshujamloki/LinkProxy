const { v4: uuidv4 } = require('uuid');
const logger = require('../src/utils/logger').child('tunnel-handler');

const TUNNEL_TIMEOUT = 15000; // 15 seconds to establish tunnel

class TunnelHandler {
  constructor(connectionManager) {
    this.connectionManager = connectionManager;
  }

  /**
   * Request a tunnel to a target through a device
   * Returns a promise that resolves when the device confirms the tunnel is ready
   */
  async requestTunnel(deviceId, targetHost, targetPort, tunnelId) {
    if (!this.connectionManager.isDeviceConnected(deviceId)) {
      const err = new Error(`Device ${deviceId} is not connected`);
      err.statusCode = 404;
      throw err;
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Tunnel establishment timed out'));
        // Clean up tunnel registration
        try {
          const conn = this.connectionManager.connections.get(deviceId);
          if (conn) conn.tunnels.delete(tunnelId);
        } catch (e) { /* ignore */ }
      }, TUNNEL_TIMEOUT);

      // Register tunnel handlers
      this.connectionManager.registerTunnel(deviceId, tunnelId, {
        resolve: (result) => {
          clearTimeout(timeout);
          resolve(result);
        },
        reject: (err) => {
          clearTimeout(timeout);
          reject(err);
        },
        onData: null,   // will be set by gateway when piping data
        onClose: null,
        onError: null,
      });

      // Send tunnel request to device
      this.connectionManager.sendToDevice(deviceId, {
        type: 'tunnel_request',
        tunnelId,
        targetHost,
        targetPort: parseInt(targetPort),
      });

      logger.info(`Tunnel requested: ${tunnelId} -> ${deviceId} -> ${targetHost}:${targetPort}`);
    });
  }

  /**
   * Send data through a tunnel
   */
  sendTunnelData(deviceId, tunnelId, data) {
    this.connectionManager.sendToDevice(deviceId, {
      type: 'tunnel_data',
      tunnelId,
      payload: data.toString('base64'),
    });
  }

  /**
   * Close a tunnel
   */
  closeTunnel(deviceId, tunnelId) {
    try {
      this.connectionManager.sendToDevice(deviceId, {
        type: 'tunnel_close',
        tunnelId,
      });
    } catch (e) {
      // Device might already be disconnected
    }

    const conn = this.connectionManager.connections.get(deviceId);
    if (conn) {
      conn.tunnels.delete(tunnelId);
    }

    logger.debug(`Tunnel closed: ${tunnelId}`);
  }
}

module.exports = TunnelHandler;
