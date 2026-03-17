const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'],
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 6,
      select: false, // never return by default
    },
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      maxlength: 100,
    },
    role: {
      type: String,
      enum: ['user', 'admin', 'business'],
      default: 'user',
      index: true,
    },
    wallet: {
      balance: { type: Number, default: 0 },       // current earnings in cents
      pending: { type: Number, default: 0 },        // earnings not yet finalized
      totalEarned: { type: Number, default: 0 },    // lifetime earnings
      updatedAt: { type: Date, default: Date.now },
    },
    apiKeys: [
      {
        key: { type: String, required: true },
        keyHash: { type: String, required: true, index: true },
        name: { type: String, required: true },
        lastUsed: Date,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    ipWhitelist: [String], // for business clients
    isActive: { type: Boolean, default: true },
    isBanned: { type: Boolean, default: false },
    banReason: String,
    lastLogin: Date,
    refreshTokens: [
      {
        tokenHash: { type: String, required: true },
        expiresAt: { type: Date, required: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        delete ret.passwordHash;
        delete ret.refreshTokens;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Hash password before save
userSchema.pre('save', async function (next) {
  if (!this.isModified('passwordHash')) return next();
  this.passwordHash = await bcrypt.hash(this.passwordHash, 12);
  next();
});

// Compare password
userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

// Clean up expired refresh tokens
userSchema.methods.cleanExpiredTokens = function () {
  this.refreshTokens = this.refreshTokens.filter(
    (t) => t.expiresAt > new Date()
  );
};

const User = mongoose.model('User', userSchema);

module.exports = User;
