const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const authMiddleware = require('../middleware/authMiddleware');
const { todayIsoStr } = require('../utils/invoiceCalc');
const { escapeRegex, tenantInvoiceFilter } = require('../utils/tenantRoom');
const { validateRoomDates } = require('../utils/roomDates');
const { toRoomDto } = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

// GET /api/rooms/:roomId
router.get('/:roomId', async (req, res) => {
  try {
    const { roomId } = req.params;
    if (!mongoose.isObjectIdOrHexString(roomId)) {
      return res.status(400).json({ success: false, message: 'Mã phòng không hợp lệ!' });
    }

    const [user, room] = await Promise.all([
      User.findById(req.userId),
      Room.findById(roomId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng!' });
    }

    const house = await House.findById(room.houseId);
    if (!house) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà trọ!' });
    }

    const isOwner = user.role === 'admin' && house.ownerId.toString() === user._id.toString();
    const isTenant =
      (room.tenantId && room.tenantId.toString() === user._id.toString()) ||
      (room.tenantEmail &&
        user.email &&
        room.tenantEmail.toLowerCase() === user.email.toLowerCase());

    if (!isOwner && !isTenant) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xem phòng này!'
      });
    }

    const invoiceFilter = { roomId: room._id };
    if (!isOwner) Object.assign(invoiceFilter, tenantInvoiceFilter(user));
    const invoices = await Invoice.find(invoiceFilter).lean();

    return res.json({
      success: true,
      message: 'OK',
      room: toRoomDto(room, house, invoices, todayIsoStr())
    });
  } catch (error) {
    console.error('get-room:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được thông tin phòng!'
    });
  }
});

// PUT /api/rooms/:roomId/tenant
router.put('/:roomId/tenant', async (req, res) => {
  try {
    const { roomId } = req.params;
    if (!mongoose.isObjectIdOrHexString(roomId)) {
      return res.status(400).json({ success: false, message: 'Mã phòng không hợp lệ!' });
    }

    const [user, room] = await Promise.all([
      User.findById(req.userId),
      Room.findById(roomId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được cập nhật thông tin phòng!'
      });
    }
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng!' });
    }

    const house = await House.findOne({ _id: room.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền chỉnh sửa phòng này!'
      });
    }

    const {
      name,
      rentPrice,
      leaseStart,
      leaseEnd,
      tenantEmail,
      tenantName,
      tenantBirthday,
      tenantHometown,
      tenantAddress,
      tenantPhone,
      tenantCitizenId
    } = req.body || {};

    const dates = {
      leaseStart: leaseStart === undefined ? room.leaseStart : leaseStart,
      leaseEnd: leaseEnd === undefined ? room.leaseEnd : leaseEnd,
      tenantBirthday: tenantBirthday === undefined ? room.tenantBirthday : tenantBirthday
    };
    const dateError = validateRoomDates(dates);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    if (name !== undefined && String(name).trim()) {
      room.name = String(name).trim();
    }
    if (rentPrice !== undefined) {
      room.rentPrice = Math.max(0, Math.round(Number(rentPrice) || 0));
    }
    if (leaseStart !== undefined) {
      room.leaseStart = String(leaseStart || '').trim();
    }
    if (leaseEnd !== undefined) {
      room.leaseEnd = String(leaseEnd || '').trim();
    }

    const cleanEmail =
      tenantEmail !== undefined ? String(tenantEmail || '').trim().toLowerCase() : room.tenantEmail;
    room.tenantEmail = cleanEmail;

    if (tenantName !== undefined) room.tenantName = String(tenantName || '').trim();
    if (tenantBirthday !== undefined) room.tenantBirthday = String(tenantBirthday || '').trim();
    if (tenantHometown !== undefined) room.tenantHometown = String(tenantHometown || '').trim();
    if (tenantAddress !== undefined) room.tenantAddress = String(tenantAddress || '').trim();
    if (tenantPhone !== undefined) room.tenantPhone = String(tenantPhone || '').trim();
    if (tenantCitizenId !== undefined) room.tenantCitizenId = String(tenantCitizenId || '').trim();

    if (cleanEmail) {
      const matchedUser = await User.findOne({
        email: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i')
      });
      if (matchedUser) {
        room.tenantId = matchedUser._id;
        // Backfill blank tenant fields from matched user profile if not explicitly provided
        if (!room.tenantName && matchedUser.fullName) {
          room.tenantName = matchedUser.fullName;
        }
        if (!room.tenantPhone && matchedUser.phone) {
          room.tenantPhone = matchedUser.phone;
        }
        if (!room.tenantBirthday && matchedUser.dateOfBirth) {
          room.tenantBirthday = new Date(matchedUser.dateOfBirth).toISOString().slice(0, 10);
        }
        if (!room.tenantHometown && matchedUser.hometown) {
          room.tenantHometown = matchedUser.hometown;
        }
        if (!room.tenantAddress && matchedUser.currentAddress) {
          room.tenantAddress = matchedUser.currentAddress;
        }
        if (!room.tenantCitizenId && matchedUser.citizenId) {
          room.tenantCitizenId = matchedUser.citizenId;
        }
      } else {
        room.tenantId = null;
      }
    } else {
      room.tenantId = null;
    }

    const mergedDateError = validateRoomDates(room);
    if (mergedDateError) {
      return res.status(400).json({ success: false, message: mergedDateError });
    }

    await room.save();

    if (room.tenantId) {
      await Invoice.updateMany(
        {
          roomId: room._id,
          paid: false,
          tenantId: null,
          tenantEmail: new RegExp(`^${escapeRegex(cleanEmail)}$`, 'i')
        },
        { $set: { tenantId: room.tenantId } }
      );
    }

    const invoices = await Invoice.find({ roomId: room._id }).lean();

    return res.json({
      success: true,
      message: 'Cập nhật thông tin phòng thành công!',
      room: toRoomDto(room, house, invoices, todayIsoStr())
    });
  } catch (error) {
    console.error('update-room-tenant:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được thông tin người thuê!'
    });
  }
});

// DELETE /api/rooms/:roomId/tenant
router.delete('/:roomId/tenant', async (req, res) => {
  try {
    const { roomId } = req.params;
    if (!mongoose.isObjectIdOrHexString(roomId)) {
      return res.status(400).json({ success: false, message: 'Mã phòng không hợp lệ!' });
    }

    const [user, room] = await Promise.all([
      User.findById(req.userId),
      Room.findById(roomId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được xóa người thuê!'
      });
    }
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng!' });
    }

    const house = await House.findOne({ _id: room.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền chỉnh sửa phòng này!'
      });
    }

    room.tenantId = null;
    room.tenantEmail = '';
    room.tenantName = '';
    room.tenantPhone = '';
    room.tenantBirthday = '';
    room.tenantHometown = '';
    room.tenantAddress = '';
    room.tenantCitizenId = '';
    room.leaseStart = '';
    room.leaseEnd = '';

    await room.save();

    const invoices = await Invoice.find({ roomId: room._id }).lean();

    return res.json({
      success: true,
      message: 'Đã xóa thông tin người thuê khỏi phòng!',
      room: toRoomDto(room, house, invoices, todayIsoStr())
    });
  } catch (error) {
    console.error('remove-room-tenant:', error);
    return res.status(500).json({
      success: false,
      message: 'Không xóa được người thuê!'
    });
  }
});

module.exports = router;
