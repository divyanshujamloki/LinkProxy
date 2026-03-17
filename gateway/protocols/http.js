const http = require('http');
const net = require('net');
const url = require('url');
const { v4: uuidv4 } = require('uuid');
const config = require('../../src/config');
const logger = require('../../src/utils/logger').child('http-proxy');

const httpHandler = {
  /**
   * Handle regular HTTP proxy requests (forward proxy)
   */
  async handleRequest(req, res, deviceSelector, metering) {
    const startTime = Date.now();

    try {
      // Authenticate business client
      const apiKey = req.headers['x-api-key'] || req.headers['proxy-authorization'];
      const client = await deviceSelector.authenticateClient(apiKey);

      if (!client) {
        res.writeHead(407, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Proxy authentication required' }));
        return;
      }

      // Parse target URL
      const targetUrl = url.parse(req.url);
      const targetHost = targetUrl.hostname;
      const targetPort = parseInt(targetUrl.port) || 80;

      // Select device
      const country = req.headers['x-proxy-country'];
      const device = await deviceSelector.selectDevice({
        country,
        protocol: 'http',
      });

      if (!device) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'No available proxy devices' }));
        return;
      }

      // Start metering session
      const sessionId = await metering.startSession({
        deviceId: device.deviceId,
        userId: device.userId,
        clientIp: req.socket.remoteAddress,
        targetHost,
        targetPort,
        protocol: 'http',
      });

      // Request tunnel from Device Manager
      const tunnelId = uuidv4();
      try {
        const tunnelResult = await requestTunnel(device.deviceId, targetHost, targetPort, tunnelId);

        // Forward the HTTP request through the tunnel
        const proxyReq = http.request(
          {
            hostname: targetHost,
            port: targetPort,
            path: targetUrl.path,
            method: req.method,
            headers: { ...req.headers, host: targetHost },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode, proxyRes.headers);

            proxyRes.on('data', (chunk) => {
              metering.recordBytes(sessionId, 'received', chunk.length);
              res.write(chunk);
            });

            proxyRes.on('end', () => {
              res.end();
              metering.endSession(sessionId, 'completed');
            });
          }
        );

        req.on('data', (chunk) => {
          metering.recordBytes(sessionId, 'sent', chunk.length);
          proxyReq.write(chunk);
        });

        req.on('end', () => {
          proxyReq.end();
        });

        proxyReq.on('error', (err) => {
          logger.error(`HTTP proxy error: ${err.message}`);
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Bad Gateway' }));
          metering.endSession(sessionId, 'failed', err.message);
        });
      } catch (tunnelError) {
        logger.error(`Tunnel establishment failed: ${tunnelError.message}`);
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to establish tunnel' }));
        metering.endSession(sessionId, 'failed', tunnelError.message);
      }
    } catch (error) {
      logger.error('HTTP handler error:', error.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal proxy error' }));
    }
  },

  /**
   * Handle HTTPS CONNECT method (tunnel proxy)
   */
  async handleConnect(req, clientSocket, head, deviceSelector, metering) {
    try {
      // Authenticate business client
      const apiKey = req.headers['x-api-key'] || req.headers['proxy-authorization'];
      const client = await deviceSelector.authenticateClient(apiKey);

      if (!client) {
        clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
        clientSocket.end();
        return;
      }

      // Parse target from CONNECT header (host:port)
      const [targetHost, targetPortStr] = req.url.split(':');
      const targetPort = parseInt(targetPortStr) || 443;

      // Select device
      const country = req.headers['x-proxy-country'];
      const device = await deviceSelector.selectDevice({
        country,
        protocol: 'https',
      });

      if (!device) {
        clientSocket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        clientSocket.end();
        return;
      }

      // Start metering session
      const sessionId = await metering.startSession({
        deviceId: device.deviceId,
        userId: device.userId,
        clientIp: req.socket?.remoteAddress || clientSocket.remoteAddress,
        targetHost,
        targetPort,
        protocol: 'https',
      });

      // Create TCP connection to target through device
      // In MVP, we connect directly and log. In production, this goes through Device Manager.
      const targetSocket = net.connect(targetPort, targetHost, () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');

        // Pipe data with metering
        if (head && head.length) {
          targetSocket.write(head);
          metering.recordBytes(sessionId, 'sent', head.length);
        }

        targetSocket.on('data', (chunk) => {
          metering.recordBytes(sessionId, 'received', chunk.length);
          clientSocket.write(chunk);
        });

        clientSocket.on('data', (chunk) => {
          metering.recordBytes(sessionId, 'sent', chunk.length);
          targetSocket.write(chunk);
        });

        const cleanup = (status = 'completed') => {
          metering.endSession(sessionId, status);
          targetSocket.destroy();
          clientSocket.destroy();
        };

        targetSocket.on('end', () => cleanup());
        clientSocket.on('end', () => cleanup());
        targetSocket.on('error', (err) => {
          logger.error(`CONNECT target error: ${err.message}`);
          cleanup('failed');
        });
        clientSocket.on('error', (err) => {
          logger.error(`CONNECT client error: ${err.message}`);
          cleanup('failed');
        });
      });

      targetSocket.on('error', (err) => {
        logger.error(`CONNECT connection error: ${err.message}`);
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        clientSocket.end();
        metering.endSession(sessionId, 'failed', err.message);
      });
    } catch (error) {
      logger.error('CONNECT handler error:', error.message);
      clientSocket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
      clientSocket.end();
    }
  },
};

/**
 * Request a tunnel from Device Manager (internal API call)
 */
async function requestTunnel(deviceId, targetHost, targetPort, tunnelId) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ deviceId, targetHost, targetPort, tunnelId });

    const reqOptions = {
      hostname: 'localhost',
      port: config.deviceManagerPort,
      path: '/tunnel/request',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': config.internalSecret,
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const req = http.request(reqOptions, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const result = JSON.parse(body);
          if (result.success) {
            resolve(result.data);
          } else {
            reject(new Error(result.error || 'Tunnel request failed'));
          }
        } catch (e) {
          reject(new Error('Invalid response from Device Manager'));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.write(data);
    req.end();
  });
}

module.exports = { httpHandler };
