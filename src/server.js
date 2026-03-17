const app = require('./app');
const config = require('./config');
const connectDB = require('./config/database');
const { connectRedis, closeRedis } = require('./utils/redis');
const logger = require('./utils/logger');

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDB();

    // Connect to Redis
    await connectRedis();

    // Start Express server
    const server = app.listen(config.apiPort, () => {
      logger.info(`
╔══════════════════════════════════════════════════════════════╗
║              ProxyPrototype API Server                       ║
║──────────────────────────────────────────────────────────────║
║  Environment : ${config.nodeEnv.padEnd(44)}║
║  Port        : ${String(config.apiPort).padEnd(44)}║
║  API Base    : http://localhost:${config.apiPort}/api/v1${' '.repeat(22)}║
║  Health      : http://localhost:${config.apiPort}/health${' '.repeat(25)}║
╚══════════════════════════════════════════════════════════════╝
      `);
    });

    // ── Graceful Shutdown ──────────────────────────────────────
    const gracefulShutdown = async (signal) => {
      logger.info(`${signal} received. Starting graceful shutdown...`);

      server.close(async () => {
        logger.info('HTTP server closed.');

        try {
          await closeRedis();
          const mongoose = require('mongoose');
          await mongoose.connection.close();
          logger.info('All connections closed. Exiting.');
          process.exit(0);
        } catch (err) {
          logger.error('Error during shutdown:', err);
          process.exit(1);
        }
      });

      // Force shutdown after 30 seconds
      setTimeout(() => {
        logger.error('Forced shutdown after 30s timeout.');
        process.exit(1);
      }, 30000);
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    // Handle uncaught exceptions and rejections
    process.on('uncaughtException', (err) => {
      logger.error('Uncaught Exception:', err);
      gracefulShutdown('UNCAUGHT_EXCEPTION');
    });

    process.on('unhandledRejection', (reason) => {
      logger.error('Unhandled Rejection:', reason);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
