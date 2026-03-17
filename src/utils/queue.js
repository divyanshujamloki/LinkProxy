const Bull = require('bull');
const config = require('../config');
const logger = require('./logger');

/**
 * Create a Bull queue with Redis connection
 */
const createQueue = (name) => {
  const queue = new Bull(name, {
    redis: {
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
    },
    defaultJobOptions: {
      removeOnComplete: 100,  // keep last 100 completed jobs
      removeOnFail: 500,      // keep last 500 failed jobs
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 2000,
      },
    },
  });

  queue.on('error', (err) => {
    logger.error(`Queue [${name}] error:`, err.message);
  });

  queue.on('failed', (job, err) => {
    logger.error(`Queue [${name}] job ${job.id} failed:`, err.message);
  });

  return queue;
};

// Pre-defined queues
const trafficQueue = createQueue('traffic-logs');
const billingQueue = createQueue('billing-aggregation');
const notificationQueue = createQueue('notifications');

module.exports = {
  createQueue,
  trafficQueue,
  billingQueue,
  notificationQueue,
};
