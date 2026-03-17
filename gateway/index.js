require('dotenv').config();
const http = require('http');
const net = require('net');
const { v4: uuidv4 } = require('uuid');
const config = require('../src/config');
const connectDB = require('../src/config/database');
const { connectRedis } = require('../src/utils/redis');
const logger = require('../src/utils/logger').child('proxy-gateway');
const DeviceSelector = require('./deviceSelector');
const Metering = require('./metering');
const { httpHandler } = require('./protocols/http');
const { socks5Handler } = require('./protocols/socks5');

let deviceSelector;
let metering;

// ── HTTP/HTTPS Proxy Server ──────────────────────────────────
const httpProxy = http.createServer();

// Handle regular HTTP requests (forward proxy)
httpProxy.on('request', (req, res) => {
  httpHandler.handleRequest(req, res, deviceSelector, metering);
});

// Handle HTTPS CONNECT method (tunnel)
httpProxy.on('connect', (req, clientSocket, head) => {
  httpHandler.handleConnect(req, clientSocket, head, deviceSelector, metering);
});

// ── SOCKS5 Proxy Server ──────────────────────────────────────
const socks5Server = net.createServer((socket) => {
  socks5Handler(socket, deviceSelector, metering);
});

// ── Start Servers ────────────────────────────────────────────
const start = async () => {
  try {
    await connectDB();
    await connectRedis();

    deviceSelector = new DeviceSelector();
    metering = new Metering();

    httpProxy.listen(config.httpProxyPort, () => {
      logger.info(`HTTP/HTTPS Proxy listening on port ${config.httpProxyPort}`);
    });

    socks5Server.listen(config.socks5Port, () => {
      logger.info(`SOCKS5 Proxy listening on port ${config.socks5Port}`);
    });

    logger.info(`
╔══════════════════════════════════════════════════════════════╗
║              Proxy Gateway Service                           ║
║──────────────────────────────────────────────────────────────║
║  HTTP Proxy  : port ${String(config.httpProxyPort).padEnd(39)}║
║  SOCKS5      : port ${String(config.socks5Port).padEnd(39)}║
╚══════════════════════════════════════════════════════════════╝
    `);

    // Graceful shutdown
    const shutdown = (signal) => {
      logger.info(`${signal} received. Shutting down Gateway...`);
      httpProxy.close();
      socks5Server.close();
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error('Failed to start Proxy Gateway:', error);
    process.exit(1);
  }
};

start();
