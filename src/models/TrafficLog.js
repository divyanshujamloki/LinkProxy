const mongoose = require('mongoose');

const trafficLogSchema = new mongoose.Schema(
  {
    deviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Device',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Session',
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    bytesSent: { type: Number, default: 0 },
    bytesReceived: { type: Number, default: 0 },
    interval: { type: Number, default: 60 }, // seconds
    processed: { type: Boolean, default: false, index: true },
  },
  {
    timestamps: false, // we use our own timestamp field
  }
);

// Compound index for aggregation queries
trafficLogSchema.index({ userId: 1, timestamp: -1 });
trafficLogSchema.index({ deviceId: 1, timestamp: -1 });
trafficLogSchema.index({ processed: 1, timestamp: 1 });

// TTL index: auto-delete processed logs after 7 days
trafficLogSchema.index(
  { timestamp: 1 },
  { expireAfterSeconds: 7 * 24 * 60 * 60, partialFilterExpression: { processed: true } }
);

const TrafficLog = mongoose.model('TrafficLog', trafficLogSchema);

module.exports = TrafficLog;
