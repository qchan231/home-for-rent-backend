const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const authMiddleware = require('../middleware/authMiddleware');
const { todayIsoStr, toInvoiceDto } = require('../utils/invoiceCalc');
const { findActiveRoomForUser, tenantInvoiceFilter } = require('../utils/tenantRoom');
const { isRoomOccupied, computeRoomBilling } = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

// GET /api/statistics/tenant
router.get('/tenant', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const activeRoom = await findActiveRoomForUser(user);
    if (!activeRoom) {
      return res.json({
        success: true,
        message: 'Bạn chưa được xếp vào phòng trọ nào.',
        roomName: '',
        houseName: '',
        months: []
      });
    }

    const [house, invoices] = await Promise.all([
      House.findById(activeRoom.houseId).lean(),
      Invoice.find({ roomId: activeRoom._id, ...tenantInvoiceFilter(user) }).lean()
    ]);

    const todayStr = todayIsoStr();
    const monthMap = new Map();

    for (const inv of invoices) {
      const dto = toInvoiceDto(inv, {
        house,
        room: activeRoom,
        tenant: user,
        refDate: todayStr
      });
      const key = `${dto.year}-${String(dto.month).padStart(2, '0')}`;
      if (!monthMap.has(key)) {
        monthMap.set(key, {
          year: dto.year,
          month: dto.month,
          kwh: 0,
          water: 0,
          electricCost: 0,
          waterCost: 0,
          totalAmount: 0
        });
      }
      const entry = monthMap.get(key);
      entry.kwh = Math.round((entry.kwh + (dto.useElectric ? dto.electricUsage : 0)) * 100) / 100;
      entry.water = Math.round((entry.water + (dto.useWater ? dto.waterUsage : 0)) * 100) / 100;
      entry.electricCost += dto.electricCost;
      entry.waterCost += dto.waterCost;
      entry.totalAmount += dto.totalAmount;
    }

    const months = [...monthMap.values()].sort(
      (a, b) => a.year * 12 + a.month - (b.year * 12 + b.month)
    );

    return res.json({
      success: true,
      message: 'OK',
      roomName: activeRoom.name || '',
      houseName: house ? house.name || '' : '',
      months
    });
  } catch (error) {
    console.error('tenant-statistics:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được dữ liệu thống kê!'
    });
  }
});

// GET /api/statistics/admin
router.get('/admin', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới xem được thống kê nhà trọ!'
      });
    }

    const { houseId } = req.query;
    let house = null;
    if (houseId && mongoose.isObjectIdOrHexString(houseId)) {
      house = await House.findOne({ _id: houseId, ownerId: user._id }).lean();
    } else {
      house = await House.findOne({ ownerId: user._id }).sort({ createdAt: 1 }).lean();
    }

    if (!house) {
      return res.json({
        success: true,
        message: 'Chưa có dữ liệu nhà trọ.',
        houseName: '',
        paidAmount: 0,
        debtAmount: 0,
        paidRooms: 0,
        lateRooms: 0,
        unpaidRooms: 0,
        vacantRooms: 0,
        govElectricPrice: 2649,
        houseElectricPrice: 3500,
        govWaterPrice: 15929,
        houseWaterPrice: 17000,
        months: []
      });
    }

    const [rooms, invoices] = await Promise.all([
      Room.find({ houseId: house._id }).lean(),
      Invoice.find({ houseId: house._id }).lean()
    ]);

    const todayStr = todayIsoStr();
    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));
    const invoicesByRoom = new Map();

    for (const inv of invoices) {
      const rKey = inv.roomId.toString();
      if (!invoicesByRoom.has(rKey)) {
        invoicesByRoom.set(rKey, []);
      }
      invoicesByRoom.get(rKey).push(inv);
    }

    let paidRooms = 0;
    let lateRooms = 0;
    let unpaidRooms = 0;
    let vacantRooms = 0;

    for (const r of rooms) {
      if (!isRoomOccupied(r)) {
        vacantRooms += 1;
      } else {
        const roomInvs = invoicesByRoom.get(r._id.toString()) || [];
        const { billingStatus } = computeRoomBilling(roomInvs, todayStr);
        if (billingStatus === 'LATE') {
          lateRooms += 1;
        } else if (billingStatus === 'UNPAID' || billingStatus === 'EXTENSION') {
          unpaidRooms += 1;
        } else if (billingStatus === 'PAID') {
          paidRooms += 1;
        }
      }
    }

    const houseElectricPrice = Math.round(Number(house.electricPrice ?? 3500));
    const govElectricPrice = Math.round(Number(house.govElectricPrice ?? 2649));
    const houseWaterPrice = Math.round(Number(house.waterPrice ?? 17000));
    const govWaterPrice = Math.round(Number(house.govWaterPrice ?? 15929));

    let paidAmount = 0;
    let debtAmount = 0;
    const monthMap = new Map();

    for (const inv of invoices) {
      const room = roomMap.get(inv.roomId.toString());
      const dto = toInvoiceDto(inv, { house, room, refDate: todayStr });

      if (dto.paid) {
        paidAmount += dto.totalAmount;
      } else {
        debtAmount += dto.totalAmount;
      }

      const key = `${dto.year}-${String(dto.month).padStart(2, '0')}`;
      if (!monthMap.has(key)) {
        monthMap.set(key, {
          year: dto.year,
          month: dto.month,
          totalKwh: 0,
          totalWater: 0,
          electricProfit: 0,
          waterProfit: 0,
          rentCollected: 0,
          rentDebt: 0
        });
      }

      const m = monthMap.get(key);
      m.totalKwh = Math.round((m.totalKwh + (dto.useElectric ? dto.electricUsage : 0)) * 100) / 100;
      m.totalWater = Math.round((m.totalWater + (dto.useWater ? dto.waterUsage : 0)) * 100) / 100;
      if (dto.paid) {
        m.rentCollected += dto.totalAmount;
      } else {
        m.rentDebt += dto.totalAmount;
      }
    }

    const months = [...monthMap.values()]
      .sort((a, b) => a.year * 12 + a.month - (b.year * 12 + b.month))
      .map((m) => ({
        ...m,
        electricProfit: Math.round(m.totalKwh * (houseElectricPrice - govElectricPrice)),
        waterProfit: Math.round(m.totalWater * (houseWaterPrice - govWaterPrice))
      }));

    return res.json({
      success: true,
      message: 'OK',
      houseName: house.name || '',
      paidAmount,
      debtAmount,
      paidRooms,
      lateRooms,
      unpaidRooms,
      vacantRooms,
      govElectricPrice,
      houseElectricPrice,
      govWaterPrice,
      houseWaterPrice,
      months
    });
  } catch (error) {
    console.error('admin-statistics:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được dữ liệu thống kê nhà trọ!'
    });
  }
});

module.exports = router;
