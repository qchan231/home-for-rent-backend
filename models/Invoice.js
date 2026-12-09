const mongoose = require('mongoose');

const invoiceSchema = new mongoose.Schema(
  {
    houseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'House',
      required: true,
      index: true
    },
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true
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
      trim: true,
      index: true
    },
    month: {
      type: Number,
      required: true,
      min: 1,
      max: 12
    },
    year: {
      type: Number,
      required: true
    },
    originalDueDate: {
      type: String,
      required: true,
      trim: true
    },
    dueDate: {
      type: String,
      required: true,
      trim: true
    },
    useElectric: {
      type: Boolean,
      default: true
    },
    electricPrice: {
      type: Number,
      default: 3500
    },
    electricOld: {
      type: Number,
      default: 0
    },
    electricNew: {
      type: Number,
      default: 0
    },
    useWater: {
      type: Boolean,
      default: true
    },
    waterPrice: {
      type: Number,
      default: 17000
    },
    waterOld: {
      type: Number,
      default: 0
    },
    waterNew: {
      type: Number,
      default: 0
    },
    useRent: {
      type: Boolean,
      default: true
    },
    rentAmount: {
      type: Number,
      default: 0
    },
    interestRatePerDay: {
      type: Number,
      default: 0.5
    },
    paid: {
      type: Boolean,
      default: false
    },
    paidAt: {
      type: Date,
      default: null
    },
    note: {
      type: String,
      default: '',
      trim: true
    },
    extensionStatus: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none'
    },
    requestedDueDate: {
      type: String,
      default: '',
      trim: true
    },
    extensionReason: {
      type: String,
      default: '',
      trim: true
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Invoice', invoiceSchema);
