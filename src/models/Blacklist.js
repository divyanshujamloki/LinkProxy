const mongoose = require('mongoose');

const blacklistSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['domain', 'ip', 'cidr'],
      required: true,
    },
    value: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    reason: String,
    category: {
      type: String,
      enum: ['malware', 'torrent', 'adult', 'gambling', 'illegal', 'spam', 'other'],
      default: 'other',
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    isActive: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  }
);

const Blacklist = mongoose.model('Blacklist', blacklistSchema);

module.exports = Blacklist;
