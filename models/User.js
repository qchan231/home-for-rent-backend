const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    password: {
      type: String,
      required: true
    },
    fullName: {
      type: String,
      required: true,
      trim: true
    },
    phone: {
      type: String,
      trim: true
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user'
    },
    avatarUrl: {
      type: String,
      default: '',
      trim: true
    },
    dateOfBirth: {
      type: Date,
      default: null
    },
    hometown: {
      type: String,
      default: '',
      trim: true
    },
    currentAddress: {
      type: String,
      default: '',
      trim: true
    },
    citizenId: {
      type: String,
      default: '',
      trim: true
    },
    resetOtp: {
      type: String
    },
    resetOtpExpires: {
      type: Date
    },
    resetOtpSentAt: {
      type: Date
    },
    resetOtpAttempts: {
      type: Number,
      default: 0
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);