const mongoose = require('mongoose');

const houseSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    address: {
      type: String,
      default: '',
      trim: true
    },
    roomCount: {
      type: Number,
      default: 0
    },
    electricPrice: {
      type: Number,
      default: 3500
    },
    waterPrice: {
      type: Number,
      default: 17000
    },
    govElectricPrice: {
      type: Number,
      default: 2649
    },
    govWaterPrice: {
      type: Number,
      default: 15929
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('House', houseSchema);
