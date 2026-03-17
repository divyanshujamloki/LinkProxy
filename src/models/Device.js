const mongoose = require('mongoose');

const deviceSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      default: 'My Device',
      trim: true,
      maxlength: 100,
    },
    type: {
      type: String,
      enum: ['mobile', 'desktop', 'router', 'server', 'unknown'],
      default: 'desktop',
    },
    tokenHash: {
      type: String,
      required: true,
      select: false, // don't return in queries by default
    },
    ip: String,
    country: { type: String, index: true },
    city: String,
    region: String,
    lat: Number,
    lon: Number,
    isp: String,
    status: {
      type: String,
      enum: ['online', 'offline', 'banned', 'suspended'],
      default: 'offline',
      index: true,
    },
    lastSeen: { type: Date, default: Date.now },
    version: String,
    capabilities: {
      maxBandwidthKbps: { type: Number, default: 10000 },
      supportsHttp: { type: Boolean, default: true },
      supportsHttps: { type: Boolean, default: true },
      supportsSocks5: { type: Boolean, default: false },
    },
    stats: {
      totalBytesSent: { type: Number, default: 0 },
      totalBytesReceived: { type: Number, default: 0 },
      totalSessions: { type: Number, default: 0 },
      activeSessions: { type: Number, default: 0 },
      uptimeMinutes: { type: Number, default: 0 },
    },
    trustScore: {
      type: Number,
      default: 100, // 0-100 scale
      min: 0,
      max: 100,
    },
    // connection metadata (set by Device Manager)
    connectionMeta: {
      instanceId: String,       // which Device Manager instance holds this connection
      connectedAt: Date,
      latencyMs: Number,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        delete ret.tokenHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Compound indexes for efficient queries
deviceSchema.index({ country: 1, status: 1 });
deviceSchema.index({ userId: 1, status: 1 });
deviceSchema.index({ status: 1, trustScore: -1 });

const Device = mongoose.model('Device', deviceSchema);

module.exports = Device;
