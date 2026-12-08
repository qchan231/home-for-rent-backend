const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Feedback = require('../models/Feedback');
const Notification = require('../models/Notification');
const authMiddleware = require('../middleware/authMiddleware');
const { findActiveRoomForUser } = require('../utils/tenantRoom');
const { toFeedbackDto } = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

// GET /api/feedbacks
router.get('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const { houseId } = req.query;
    let feedbacks = [];

    if (user.role === 'admin') {
      const adminHouses = await House.find({ ownerId: user._id }).lean();
      const adminHouseIds = adminHouses.map((h) => h._id);
      if (adminHouseIds.length === 0) {
        return res.json({ success: true, message: 'OK', feedbacks: [] });
      }

      const filter = {};
      if (houseId && String(houseId).trim()) {
        if (
          !mongoose.isObjectIdOrHexString(houseId) ||
          !adminHouseIds.some((id) => id.toString() === String(houseId).trim())
        ) {
          return res.json({ success: true, message: 'OK', feedbacks: [] });
        }
        filter.houseId = String(houseId).trim();
      } else {
        filter.houseId = { $in: adminHouseIds };
      }

      feedbacks = await Feedback.find(filter).sort({ createdAt: -1 }).lean();
      // Pending first, then newest createdAt
      feedbacks.sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'pending' ? -1 : 1;
        }
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
    } else {
      feedbacks = await Feedback.find({ tenantId: user._id })
        .sort({ createdAt: -1 })
        .lean();
    }

    if (feedbacks.length === 0) {
      return res.json({ success: true, message: 'OK', feedbacks: [] });
    }

    const houseIds = [...new Set(feedbacks.map((f) => f.houseId.toString()))];
    const roomIds = [...new Set(feedbacks.map((f) => f.roomId.toString()))];
    const tenantIds = [...new Set(feedbacks.map((f) => f.tenantId.toString()))];

    const [houses, rooms, tenants] = await Promise.all([
      House.find({ _id: { $in: houseIds } }).lean(),
      Room.find({ _id: { $in: roomIds } }).lean(),
      User.find({ _id: { $in: tenantIds } }).lean()
    ]);

    const houseMap = new Map(houses.map((h) => [h._id.toString(), h]));
    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));
    const userMap = new Map(tenants.map((t) => [t._id.toString(), t]));

    const dtos = feedbacks.map((fb) =>
      toFeedbackDto(fb, houseMap, roomMap, userMap)
    );

    return res.json({
      success: true,
      message: 'OK',
      feedbacks: dtos
    });
  } catch (error) {
    console.error('get-feedbacks:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được danh sách phản ánh!'
    });
  }
});

// POST /api/feedbacks
router.post('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const activeRoom = await findActiveRoomForUser(user);
    if (!activeRoom) {
      return res.status(400).json({
        success: false,
        message: 'Bạn chưa được xếp vào phòng trọ nào!'
      });
    }

    const { title, category, description } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Tiêu đề phản ánh không được để trống!'
      });
    }

    const house = await House.findById(activeRoom.houseId);

    const feedback = await Feedback.create({
      houseId: activeRoom.houseId,
      roomId: activeRoom._id,
      tenantId: user._id,
      title: String(title).trim(),
      category: category && String(category).trim() ? String(category).trim() : 'Khác',
      description: description ? String(description).trim() : '',
      status: 'pending'
    });

    const houseMap = house ? new Map([[house._id.toString(), house]]) : new Map();
    const roomMap = new Map([[activeRoom._id.toString(), activeRoom]]);
    const userMap = new Map([[user._id.toString(), user]]);

    return res.status(201).json({
      success: true,
      message: 'Đã gửi phản ánh thành công!',
      feedback: toFeedbackDto(feedback, houseMap, roomMap, userMap)
    });
  } catch (error) {
    console.error('create-feedback:', error);
    return res.status(500).json({
      success: false,
      message: 'Không gửi được phản ánh!'
    });
  }
});

// PATCH /api/feedbacks/:feedbackId/resolve
router.patch('/:feedbackId/resolve', async (req, res) => {
  try {
    const { feedbackId } = req.params;
    if (!mongoose.isObjectIdOrHexString(feedbackId)) {
      return res.status(400).json({ success: false, message: 'Mã phản ánh không hợp lệ!' });
    }

    const [user, feedback] = await Promise.all([
      User.findById(req.userId),
      Feedback.findById(feedbackId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được đánh dấu xử lý phản ánh!'
      });
    }
    if (!feedback) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phản ánh!' });
    }

    const house = await House.findOne({ _id: feedback.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xử lý phản ánh này!'
      });
    }

    feedback.status = 'resolved';
    feedback.resolvedAt = new Date();
    await feedback.save();

    const [room, tenant] = await Promise.all([
      Room.findById(feedback.roomId),
      User.findById(feedback.tenantId)
    ]);

    await Notification.create({
      houseId: feedback.houseId,
      roomId: feedback.roomId,
      type: 'general',
      title: `Phản ánh '${feedback.title}' đã được chủ trọ xử lý`,
      message: `Phản ánh "${feedback.title}" của ${room ? room.name : 'phòng bạn'} đã được chủ trọ kiểm tra và khắc phục xong.`,
      createdBy: user._id,
      isCreatedByAdmin: true,
      readBy: [user._id]
    });

    const houseMap = new Map([[house._id.toString(), house]]);
    const roomMap = room ? new Map([[room._id.toString(), room]]) : new Map();
    const userMap = tenant ? new Map([[tenant._id.toString(), tenant]]) : new Map();

    return res.json({
      success: true,
      message: 'Đã đánh dấu xử lý xong!',
      feedback: toFeedbackDto(feedback, houseMap, roomMap, userMap)
    });
  } catch (error) {
    console.error('resolve-feedback:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được trạng thái phản ánh!'
    });
  }
});

module.exports = router;
