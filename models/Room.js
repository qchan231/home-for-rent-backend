const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema(
  {
    houseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'House',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    rentPrice: {
      type: Number,
      default: 0
    },
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    tenantEmail: {
      type: String,
      default: '',
      lowercase: true,
      trim: true
    },
    tenantName: {
      type: String,
      default: '',
      trim: true
    },
    tenantPhone: {
      type: String,
      default: '',
      trim: true
    },
    tenantBirthday: {
      type: String,
      default: '',
      trim: true
    },
    tenantHometown: {
      type: String,
      default: '',
      trim: true
    },
    tenantAddress: {
      type: String,
      default: '',
      trim: true
    },
    tenantCitizenId: {
      type: String,
      default: '',
      trim: true
    },
    leaseStart: {
      type: String,
      default: '',
      trim: true
    },
    leaseEnd: {
      type: String,
      default: '',
      trim: true
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Room', roomSchema);
