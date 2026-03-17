const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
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
    businessClientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    clientIp: String,
    targetHost: String,
    targetPort: Number,
    protocol: {
      type: String,
      enum: ['http', 'https', 'socks5'],
      required: true,
    },
    bytesSent: { type: Number, default: 0 },
    bytesReceived: { type: Number, default: 0 },
    startTime: { type: Date, default: Date.now },
    endTime: Date,
    duration: Number, // in seconds
    status: {
      type: String,
      enum: ['active', 'completed', 'failed', 'timeout'],
      default: 'active',
      index: true,
    },
    errorMessage: String,
    tunnelId: String, // reference to the tunnel used
  },
  {
    timestamps: true,
  }
);

// TTL index: auto-delete completed sessions after 30 days
sessionSchema.index(
  { endTime: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60, partialFilterExpression: { status: 'completed' } }
);

// Compound indexes for queries
sessionSchema.index({ deviceId: 1, startTime: -1 });
sessionSchema.index({ userId: 1, startTime: -1 });
sessionSchema.index({ status: 1, startTime: -1 });

const Session = mongoose.model('Session', sessionSchema);

module.exports = Session;
