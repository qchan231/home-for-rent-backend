const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Notification = require('../models/Notification');
const Feedback = require('../models/Feedback');
const authMiddleware = require('../middleware/authMiddleware');
const { todayIsoStr } = require('../utils/invoiceCalc');
const { enrichHousesToDtos, toRoomDto } = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

async function requireAdmin(req, res) {
  const user = await User.findById(req.userId);
  if (!user) {
    res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    return null;
  }
  if (user.role !== 'admin') {
    res.status(403).json({ success: false, message: 'Chỉ chủ trọ mới có quyền thực hiện!' });
    return null;
  }
  return user;
}

// GET /api/houses
router.get('/', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const houses = await House.find({ ownerId: admin._id }).sort({ createdAt: 1 });
    const houseDtos = await enrichHousesToDtos(houses);

    return res.json({
      success: true,
      message: 'OK',
      houses: houseDtos
    });
  } catch (error) {
    console.error('get-houses:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được danh sách nhà trọ!'
    });
  }
});

// POST /api/houses
router.post('/', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const {
      name,
      address,
      roomCount,
      electricPrice,
      waterPrice,
      govElectricPrice,
      govWaterPrice
    } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Tên nhà trọ không được để trống!'
      });
    }

    const initialRooms = Math.max(0, Math.min(200, Math.floor(Number(roomCount) || 0)));

    const house = await House.create({
      ownerId: admin._id,
      name: String(name).trim(),
      address: address ? String(address).trim() : '',
      roomCount: initialRooms,
      electricPrice: Number(electricPrice) > 0 ? Math.round(Number(electricPrice)) : 3500,
      waterPrice: Number(waterPrice) > 0 ? Math.round(Number(waterPrice)) : 17000,
      govElectricPrice:
        Number(govElectricPrice) > 0 ? Math.round(Number(govElectricPrice)) : 2649,
      govWaterPrice: Number(govWaterPrice) > 0 ? Math.round(Number(govWaterPrice)) : 15929
    });

    if (initialRooms > 0) {
      const roomDocs = [];
      for (let i = 1; i <= initialRooms; i += 1) {
        roomDocs.push({
          houseId: house._id,
          name: `Phòng ${i}`,
          rentPrice: 0
        });
      }
      await Room.insertMany(roomDocs);
    }

    const [houseDto] = await enrichHousesToDtos([house]);

    return res.status(201).json({
      success: true,
      message: 'Tạo nhà trọ thành công!',
      house: houseDto
    });
  } catch (error) {
    console.error('create-house:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tạo được nhà trọ!'
    });
  }
});

// PATCH /api/houses/:houseId
router.patch('/:houseId', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const { houseId } = req.params;
    if (!mongoose.isObjectIdOrHexString(houseId)) {
      return res.status(400).json({ success: false, message: 'Mã nhà trọ không hợp lệ!' });
    }

    const house = await House.findOne({ _id: houseId, ownerId: admin._id });
    if (!house) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà trọ!' });
    }

    const {
      name,
      address,
      roomCount,
      electricPrice,
      waterPrice,
      govElectricPrice,
      govWaterPrice
    } = req.body || {};

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({
          success: false,
          message: 'Tên nhà trọ không được để trống!'
        });
      }
      house.name = String(name).trim();
    }

    if (address !== undefined) {
      house.address = String(address || '').trim();
    }
    if (electricPrice !== undefined && Number(electricPrice) > 0) {
      house.electricPrice = Math.round(Number(electricPrice));
    }
    if (waterPrice !== undefined && Number(waterPrice) > 0) {
      house.waterPrice = Math.round(Number(waterPrice));
    }
    if (govElectricPrice !== undefined && Number(govElectricPrice) > 0) {
      house.govElectricPrice = Math.round(Number(govElectricPrice));
    }
    if (govWaterPrice !== undefined && Number(govWaterPrice) > 0) {
      house.govWaterPrice = Math.round(Number(govWaterPrice));
    }

    const currentRoomsCount = await Room.countDocuments({ houseId: house._id });
    if (roomCount !== undefined) {
      const requested = Math.min(200, Math.floor(Number(roomCount) || 0));
      if (requested > currentRoomsCount) {
        const additionalRooms = [];
        for (let i = currentRoomsCount + 1; i <= requested; i += 1) {
          additionalRooms.push({
            houseId: house._id,
            name: `Phòng ${i}`,
            rentPrice: 0
          });
        }
        await Room.insertMany(additionalRooms);
        house.roomCount = requested;
      } else {
        house.roomCount = currentRoomsCount;
      }
    } else {
      house.roomCount = currentRoomsCount;
    }

    await house.save();
    const [houseDto] = await enrichHousesToDtos([house]);

    return res.json({
      success: true,
      message: 'Cập nhật nhà trọ thành công!',
      house: houseDto
    });
  } catch (error) {
    console.error('update-house:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được nhà trọ!'
    });
  }
});

// DELETE /api/houses/:houseId
router.delete('/:houseId', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const { houseId } = req.params;
    if (!mongoose.isObjectIdOrHexString(houseId)) {
      return res.status(400).json({ success: false, message: 'Mã nhà trọ không hợp lệ!' });
    }

    const house = await House.findOne({ _id: houseId, ownerId: admin._id });
    if (!house) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà trọ!' });
    }

    await Promise.all([
      Room.deleteMany({ houseId: house._id }),
      Invoice.deleteMany({ houseId: house._id }),
      Notification.deleteMany({ houseId: house._id }),
      Feedback.deleteMany({ houseId: house._id }),
      House.deleteOne({ _id: house._id })
    ]);

    return res.json({
      success: true,
      message: 'Đã xóa nhà trọ!'
    });
  } catch (error) {
    console.error('delete-house:', error);
    return res.status(500).json({
      success: false,
      message: 'Không xóa được nhà trọ!'
    });
  }
});

// GET /api/houses/:houseId/rooms
router.get('/:houseId/rooms', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const { houseId } = req.params;
    if (!mongoose.isObjectIdOrHexString(houseId)) {
      return res.status(400).json({ success: false, message: 'Mã nhà trọ không hợp lệ!' });
    }

    const house = await House.findOne({ _id: houseId, ownerId: admin._id });
    if (!house) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà trọ!' });
    }

    const [rooms, invoices, [houseDto]] = await Promise.all([
      Room.find({ houseId: house._id }).sort({ createdAt: 1 }),
      Invoice.find({ houseId: house._id }).lean(),
      enrichHousesToDtos([house])
    ]);

    const invoicesByRoom = new Map();
    for (const inv of invoices) {
      const key = inv.roomId.toString();
      if (!invoicesByRoom.has(key)) {
        invoicesByRoom.set(key, []);
      }
      invoicesByRoom.get(key).push(inv);
    }

    const todayStr = todayIsoStr();
    const roomDtos = rooms.map((r) =>
      toRoomDto(r, house, invoicesByRoom.get(r._id.toString()) || [], todayStr)
    );

    return res.json({
      success: true,
      message: 'OK',
      house: houseDto,
      rooms: roomDtos
    });
  } catch (error) {
    console.error('get-house-rooms:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được danh sách phòng!'
    });
  }
});

// POST /api/houses/:houseId/rooms
router.post('/:houseId/rooms', async (req, res) => {
  try {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const { houseId } = req.params;
    if (!mongoose.isObjectIdOrHexString(houseId)) {
      return res.status(400).json({ success: false, message: 'Mã nhà trọ không hợp lệ!' });
    }

    const house = await House.findOne({ _id: houseId, ownerId: admin._id });
    if (!house) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà trọ!' });
    }

    const { name, rentPrice } = req.body || {};
    const existingCount = await Room.countDocuments({ houseId: house._id });
    const roomName =
      name && String(name).trim()
        ? String(name).trim()
        : `Phòng ${existingCount + 1}`;

    const room = await Room.create({
      houseId: house._id,
      name: roomName,
      rentPrice: Math.max(0, Math.round(Number(rentPrice) || 0))
    });

    house.roomCount = existingCount + 1;
    await house.save();

    return res.status(201).json({
      success: true,
      message: 'Thêm phòng thành công!',
      room: toRoomDto(room, house, [], todayIsoStr())
    });
  } catch (error) {
    console.error('create-room:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thêm được phòng!'
    });
  }
});

module.exports = router;
