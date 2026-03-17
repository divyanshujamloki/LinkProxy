require('dotenv').config();
const config = require('../src/config');
const connectDB = require('../src/config/database');
const { connectRedis } = require('../src/utils/redis');
const { trafficQueue, billingQueue } = require('../src/utils/queue');
const { billingService } = require('../src/services');
const { TrafficLog, Device } = require('../src/models');
const logger = require('../src/utils/logger').child('billing-worker');

/**
 * Billing Worker Service
 * 
 * Consumes traffic logs from the Bull queue and processes them:
 * 1. Stores raw traffic logs in MongoDB
 * 2. Periodically aggregates logs and updates user wallets
 * 3. Updates device bandwidth statistics
 */

const start = async () => {
  try {
    await connectDB();
    await connectRedis();

    logger.info(`
╔══════════════════════════════════════════════════════════════╗
║              Billing Worker Service                          ║
║──────────────────────────────────────────────────────────────║
║  Queues      : traffic-logs, billing-aggregation             ║
║  Aggregation : every ${String(config.aggregationIntervalMs / 60000).padEnd(38)}min ║
╚══════════════════════════════════════════════════════════════╝
    `);

    // ── Traffic Log Consumer ─────────────────────────────────
    trafficQueue.process('log-traffic', async (job) => {
      const { deviceId, userId, sessionId, bytesSent, bytesReceived, timestamp } = job.data;

      try {
        // Store raw traffic log
        await TrafficLog.create({
          deviceId,
          userId,
          sessionId,
          bytesSent,
          bytesReceived,
          timestamp: new Date(timestamp),
        });

        // Update device bandwidth stats
        await Device.findByIdAndUpdate(deviceId, {
          $inc: {
            'stats.totalBytesSent': bytesSent,
            'stats.totalBytesReceived': bytesReceived,
          },
        });

        logger.debug(
          `Traffic logged: device=${deviceId}, sent=${bytesSent}, recv=${bytesReceived}`
        );

        return { processed: true };
      } catch (error) {
        logger.error('Traffic log processing error:', error.message);
        throw error; // Bull will retry
      }
    });

    // ── Billing Aggregation Consumer ─────────────────────────
    billingQueue.process('aggregate', async (job) => {
      try {
        const result = await billingService.aggregateTrafficLogs();
        logger.info(`Aggregation job completed:`, result);
        return result;
      } catch (error) {
        logger.error('Aggregation error:', error.message);
        throw error;
      }
    });

    // ── Periodic Aggregation Scheduler ───────────────────────
    // Schedule aggregation at the configured interval
    const scheduleAggregation = () => {
      setInterval(async () => {
        try {
          await billingQueue.add('aggregate', {
            triggeredAt: new Date().toISOString(),
            type: 'scheduled',
          });
          logger.info('Scheduled aggregation job added to queue');
        } catch (error) {
          logger.error('Failed to schedule aggregation:', error.message);
          // Fallback: run aggregation directly
          try {
            await billingService.aggregateTrafficLogs();
          } catch (e) {
            logger.error('Direct aggregation also failed:', e.message);
          }
        }
      }, config.aggregationIntervalMs);
    };

    scheduleAggregation();

    // Run initial aggregation on startup (catch up on unprocessed logs)
    setTimeout(async () => {
      try {
        logger.info('Running startup aggregation for unprocessed logs...');
        const result = await billingService.aggregateTrafficLogs();
        logger.info('Startup aggregation complete:', result);
      } catch (error) {
        logger.error('Startup aggregation error:', error.message);
      }
    }, 5000);

    // ── Queue Event Handlers ─────────────────────────────────
    trafficQueue.on('completed', (job, result) => {
      logger.debug(`Traffic job ${job.id} completed`);
    });

    trafficQueue.on('failed', (job, err) => {
      logger.error(`Traffic job ${job.id} failed: ${err.message}`);
    });

    trafficQueue.on('stalled', (job) => {
      logger.warn(`Traffic job ${job.id} stalled`);
    });

    billingQueue.on('completed', (job, result) => {
      logger.info(`Billing job ${job.id} completed`);
    });

    billingQueue.on('failed', (job, err) => {
      logger.error(`Billing job ${job.id} failed: ${err.message}`);
    });

    // ── Graceful Shutdown ────────────────────────────────────
    const shutdown = async (signal) => {
      logger.info(`${signal} received. Shutting down Billing Worker...`);
      await trafficQueue.close();
      await billingQueue.close();
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (error) {
    logger.error('Failed to start Billing Worker:', error);
    process.exit(1);
  }
};

start();
