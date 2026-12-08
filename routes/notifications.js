const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Notification = require('../models/Notification');
const authMiddleware = require('../middleware/authMiddleware');
const { findActiveRoomForUser } = require('../utils/tenantRoom');
const { toNotificationDto } = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

// GET /api/notifications
router.get('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const { houseId, type } = req.query;
    const filter = {};

    if (user.role === 'admin') {
      const adminHouses = await House.find({ ownerId: user._id }).lean();
      const adminHouseIds = adminHouses.map((h) => h._id);
      if (adminHouseIds.length === 0) {
        return res.json({ success: true, message: 'OK', notifications: [] });
      }

      if (houseId && String(houseId).trim()) {
        if (
          !mongoose.isObjectIdOrHexString(houseId) ||
          !adminHouseIds.some((id) => id.toString() === String(houseId).trim())
        ) {
          return res.json({ success: true, message: 'OK', notifications: [] });
        }
        filter.houseId = String(houseId).trim();
      } else {
        filter.houseId = { $in: adminHouseIds };
      }
    } else {
      const activeRoom = await findActiveRoomForUser(user);
      if (!activeRoom) {
        return res.json({ success: true, message: 'OK', notifications: [] });
      }
      filter.houseId = activeRoom.houseId;
      filter.$or = [{ roomId: null }, { roomId: activeRoom._id }];
    }

    if (type === 'general' || type === 'invoice') {
      filter.type = type;
    }

    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    if (notifications.length === 0) {
      return res.json({ success: true, message: 'OK', notifications: [] });
    }

    const houseIds = [...new Set(notifications.map((n) => n.houseId.toString()))];
    const roomIds = [
      ...new Set(
        notifications
          .filter((n) => n.roomId)
          .map((n) => n.roomId.toString())
      )
    ];

    const [houses, rooms] = await Promise.all([
      House.find({ _id: { $in: houseIds } }).lean(),
      roomIds.length > 0
        ? Room.find({ _id: { $in: roomIds } }).lean()
        : Promise.resolve([])
    ]);

    const houseMap = new Map(houses.map((h) => [h._id.toString(), h]));
    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));

    const dtos = notifications.map((n) =>
      toNotificationDto(n, req.userId, houseMap, roomMap)
    );

    return res.json({
      success: true,
      message: 'OK',
      notifications: dtos
    });
  } catch (error) {
    console.error('get-notifications:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được danh sách thông báo!'
    });
  }
});

// POST /api/notifications/mark-read
router.post('/mark-read', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const { houseId } = req.query;

    if (user.role === 'admin') {
      const adminHouses = await House.find({ ownerId: user._id }).lean();
      const adminHouseIds = adminHouses.map((h) => h._id);

      if (adminHouseIds.length > 0) {
        const filter = {};
        if (
          houseId &&
          mongoose.isObjectIdOrHexString(houseId) &&
          adminHouseIds.some((id) => id.toString() === String(houseId).trim())
        ) {
          filter.houseId = String(houseId).trim();
        } else {
          filter.houseId = { $in: adminHouseIds };
        }
        await Notification.updateMany(filter, { $addToSet: { readBy: user._id } });
      }
    } else {
      const activeRoom = await findActiveRoomForUser(user);
      if (activeRoom) {
        await Notification.updateMany(
          {
            houseId: activeRoom.houseId,
            $or: [{ roomId: null }, { roomId: activeRoom._id }]
          },
          { $addToSet: { readBy: user._id } }
        );
      }
    }

    return res.json({
      success: true,
      message: 'Đã đánh dấu tất cả thông báo là đã đọc!'
    });
  } catch (error) {
    console.error('mark-notifications-read:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được trạng thái thông báo!'
    });
  }
});

// POST /api/notifications
router.post('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được tạo thông báo!'
      });
    }

    const { houseId, title, message, type } = req.body || {};
    if (!title || !String(title).trim() || !message || !String(message).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Tiêu đề và nội dung thông báo không được để trống!'
      });
    }

    let house = null;
    if (houseId && mongoose.isObjectIdOrHexString(houseId)) {
      house = await House.findOne({ _id: houseId, ownerId: user._id });
    } else {
      house = await House.findOne({ ownerId: user._id }).sort({ createdAt: 1 });
    }

    if (!house) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy nhà trọ hợp lệ để gửi thông báo!'
      });
    }

    const notif = await Notification.create({
      houseId: house._id,
      roomId: null,
      type: type === 'invoice' ? 'invoice' : 'general',
      title: String(title).trim(),
      message: String(message).trim(),
      createdBy: user._id,
      isCreatedByAdmin: true,
      readBy: [user._id]
    });

    const houseMap = new Map([[house._id.toString(), house]]);

    return res.status(201).json({
      success: true,
      message: 'Đã tạo thông báo mới!',
      notification: toNotificationDto(notif, req.userId, houseMap, new Map())
    });
  } catch (error) {
    console.error('create-notification:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tạo được thông báo!'
    });
  }
});

// PATCH /api/notifications/:notificationId
router.patch('/:notificationId', async (req, res) => {
  try {
    const { notificationId } = req.params;
    if (!mongoose.isObjectIdOrHexString(notificationId)) {
      return res.status(400).json({ success: false, message: 'Mã thông báo không hợp lệ!' });
    }

    const [user, notif] = await Promise.all([
      User.findById(req.userId),
      Notification.findById(notificationId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được chỉnh sửa thông báo!'
      });
    }
    if (!notif) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo!' });
    }

    const house = await House.findOne({ _id: notif.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền chỉnh sửa thông báo này!'
      });
    }

    const { title, message, type } = req.body || {};
    if (title !== undefined) {
      if (!String(title).trim()) {
        return res.status(400).json({
          success: false,
          message: 'Tiêu đề thông báo không được để trống!'
        });
      }
      notif.title = String(title).trim();
    }
    if (message !== undefined) {
      if (!String(message).trim()) {
        return res.status(400).json({
          success: false,
          message: 'Nội dung thông báo không được để trống!'
        });
      }
      notif.message = String(message).trim();
    }
    if (type === 'general' || type === 'invoice') {
      notif.type = type;
    }

    await notif.save();

    const room = notif.roomId ? await Room.findById(notif.roomId) : null;
    const houseMap = new Map([[house._id.toString(), house]]);
    const roomMap = room ? new Map([[room._id.toString(), room]]) : new Map();

    return res.json({
      success: true,
      message: 'Cập nhật thông báo thành công!',
      notification: toNotificationDto(notif, req.userId, houseMap, roomMap)
    });
  } catch (error) {
    console.error('update-notification:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được thông báo!'
    });
  }
});

// DELETE /api/notifications/:notificationId
router.delete('/:notificationId', async (req, res) => {
  try {
    const { notificationId } = req.params;
    if (!mongoose.isObjectIdOrHexString(notificationId)) {
      return res.status(400).json({ success: false, message: 'Mã thông báo không hợp lệ!' });
    }

    const [user, notif] = await Promise.all([
      User.findById(req.userId),
      Notification.findById(notificationId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được xóa thông báo!'
      });
    }
    if (!notif) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông báo!' });
    }

    const house = await House.findOne({ _id: notif.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xóa thông báo này!'
      });
    }

    await Notification.deleteOne({ _id: notif._id });

    return res.json({
      success: true,
      message: 'Đã xóa thông báo!'
    });
  } catch (error) {
    console.error('delete-notification:', error);
    return res.status(500).json({
      success: false,
      message: 'Không xóa được thông báo!'
    });
  }
});

module.exports = router;
