const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['earning', 'withdrawal', 'bonus', 'referral', 'adjustment'],
      required: true,
    },
    amount: {
      type: Number,
      required: true, // in cents (positive = credit, negative = debit)
    },
    description: {
      type: String,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'failed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    reference: {
      type: String, // external payment reference (PayPal, crypto tx hash)
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed, // flexible metadata
    },
    completedAt: Date,
  },
  {
    timestamps: true,
  }
);

// Compound indexes
transactionSchema.index({ userId: 1, createdAt: -1 });
transactionSchema.index({ userId: 1, type: 1, status: 1 });
transactionSchema.index({ status: 1, createdAt: -1 });

const Transaction = mongoose.model('Transaction', transactionSchema);

module.exports = Transaction;
