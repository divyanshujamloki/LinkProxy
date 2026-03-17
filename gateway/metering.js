const { v4: uuidv4 } = require('uuid');
const config = require('../src/config');
const { Session, TrafficLog } = require('../src/models');
const { trafficQueue } = require('../src/utils/queue');
const { deviceService } = require('../src/services');
const logger = require('../src/utils/logger').child('metering');

class Metering {
  constructor() {
    this.activeSessions = new Map(); // sessionId -> session data
  }

  /**
   * Start a new proxy session
   */
  async startSession({ deviceId, userId, clientIp, targetHost, targetPort, protocol }) {
    const sessionId = uuidv4();

    const session = await Session.create({
      sessionId,
      deviceId,
      userId,
      clientIp,
      targetHost,
      targetPort,
      protocol,
      status: 'active',
    });

    // Track in memory for fast byte counting
    this.activeSessions.set(sessionId, {
      mongoId: session._id,
      deviceId,
      userId,
      bytesSent: 0,
      bytesReceived: 0,
      startTime: Date.now(),
      lastLogTime: Date.now(),
    });

    // Increment active sessions on device
    await deviceService.incrementSessions(deviceId);

    logger.debug(`Session started: ${sessionId} -> ${targetHost}:${targetPort}`);
    return sessionId;
  }

  /**
   * Record bytes transferred in a session
   */
  recordBytes(sessionId, direction, byteCount) {
    const session = this.activeSessions.get(sessionId);
    if (!session) return;

    if (direction === 'sent') {
      session.bytesSent += byteCount;
    } else {
      session.bytesReceived += byteCount;
    }

    // Periodically flush traffic logs (every 60 seconds for long sessions)
    if (Date.now() - session.lastLogTime > 60000) {
      this.flushTrafficLog(sessionId);
    }
  }

  /**
   * Flush intermediate traffic log
   */
  async flushTrafficLog(sessionId) {
    const session = this.activeSessions.get(sessionId);
    if (!session) return;

    const bytesSent = session.bytesSent;
    const bytesReceived = session.bytesReceived;

    if (bytesSent === 0 && bytesReceived === 0) return;

    try {
      // Queue the traffic log for async processing
      await trafficQueue.add('log-traffic', {
        deviceId: session.deviceId,
        userId: session.userId,
        sessionId: session.mongoId,
        bytesSent,
        bytesReceived,
        timestamp: new Date().toISOString(),
      });

      // Reset counters after flush
      session.bytesSent = 0;
      session.bytesReceived = 0;
      session.lastLogTime = Date.now();
    } catch (error) {
      logger.error(`Failed to flush traffic log for session ${sessionId}:`, error.message);
      // Fall back to direct write
      try {
        await TrafficLog.create({
          deviceId: session.deviceId,
          userId: session.userId,
          sessionId: session.mongoId,
          bytesSent,
          bytesReceived,
        });
      } catch (e) {
        logger.error('Direct traffic log write also failed:', e.message);
      }
    }
  }

  /**
   * End a proxy session
   */
  async endSession(sessionId, status = 'completed', errorMessage = null) {
    const session = this.activeSessions.get(sessionId);
    if (!session) return;

    // Flush remaining bytes
    await this.flushTrafficLog(sessionId);

    const duration = Math.floor((Date.now() - session.startTime) / 1000);

    // Update MongoDB session record
    try {
      await Session.findByIdAndUpdate(session.mongoId, {
        $set: {
          status,
          endTime: new Date(),
          duration,
          bytesSent: session.bytesSent,
          bytesReceived: session.bytesReceived,
          errorMessage,
        },
      });
    } catch (error) {
      logger.error(`Failed to update session ${sessionId}:`, error.message);
    }

    // Decrement active sessions on device
    try {
      await deviceService.decrementSessions(session.deviceId);
    } catch (error) {
      logger.error(`Failed to decrement sessions for device:`, error.message);
    }

    this.activeSessions.delete(sessionId);
    logger.debug(`Session ended: ${sessionId} (${status}, ${duration}s)`);
  }

  /**
   * Get active session count
   */
  getActiveSessionCount() {
    return this.activeSessions.size;
  }
}

module.exports = Metering;
