const express = require('express');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Notification = require('../models/Notification');
const authMiddleware = require('../middleware/authMiddleware');
const { todayIsoStr, toInvoiceDto } = require('../utils/invoiceCalc');
const { findActiveRoomForUser, tenantInvoiceFilter, tenantNotificationFilter } = require('../utils/tenantRoom');
const {
  toUserData,
  toRoomSummary,
  enrichHousesToDtos,
  toNotificationDto
} = require('../utils/serializers');

const router = express.Router();
router.use(authMiddleware);

// GET /api/dashboard/home
router.get('/home', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không còn tồn tại!'
      });
    }

    const todayStr = todayIsoStr();
    const userSummary = toUserData(user);

    if (user.role === 'admin') {
      const houses = await House.find({ ownerId: user._id }).sort({ createdAt: 1 });
      const houseDtos = await enrichHousesToDtos(houses);
      const houseIds = houses.map((h) => h._id);

      let roomCount = 0;
      let occupiedRoomCount = 0;
      let unpaidInvoiceCount = 0;
      let pendingExtensionCount = 0;
      let pendingFeedbackCount = 0;

      for (const hDto of houseDtos) {
        roomCount += hDto.roomCount;
        occupiedRoomCount += hDto.occupiedCount;
        unpaidInvoiceCount += hDto.unpaidInvoiceCount;
        pendingExtensionCount += hDto.pendingExtensionCount;
        pendingFeedbackCount += hDto.pendingFeedbackCount;
      }

      let monthlyCollected = 0;
      let monthlyUnpaid = 0;
      let unreadNotificationCount = 0;
      let recentNotifications = [];

      if (houseIds.length > 0) {
        const houseMap = new Map(houses.map((h) => [h._id.toString(), h]));
        const [rooms, allInvoices, topNotifs, unreadCount] = await Promise.all([
          Room.find({ houseId: { $in: houseIds } }).lean(),
          Invoice.find({ houseId: { $in: houseIds } }).lean(),
          Notification.find({ houseId: { $in: houseIds } })
            .sort({ createdAt: -1 })
            .limit(2)
            .lean(),
          Notification.countDocuments({
            houseId: { $in: houseIds },
            readBy: { $ne: user._id }
          })
        ]);

        const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));
        unreadNotificationCount = unreadCount;

        // Determine target month for monthlyCollected (current UTC month, or latest invoice month)
        const now = new Date();
        let targetYear = now.getUTCFullYear();
        let targetMonth = now.getUTCMonth() + 1;

        const hasCurrentMonth = allInvoices.some(
          (inv) => inv.year === targetYear && inv.month === targetMonth
        );
        if (!hasCurrentMonth && allInvoices.length > 0) {
          let maxYm = -1;
          for (const inv of allInvoices) {
            const ym = inv.year * 12 + inv.month;
            if (ym > maxYm) {
              maxYm = ym;
              targetYear = inv.year;
              targetMonth = inv.month;
            }
          }
        }

        for (const inv of allInvoices) {
          const house = houseMap.get(inv.houseId.toString());
          const room = roomMap.get(inv.roomId.toString());
          const dto = toInvoiceDto(inv, { house, room, refDate: todayStr });
          if (dto.paid) {
            if (dto.year === targetYear && dto.month === targetMonth) {
              monthlyCollected += dto.totalAmount;
            }
          } else {
            monthlyUnpaid += dto.totalAmount;
          }
        }

        recentNotifications = topNotifs.map((n) =>
          toNotificationDto(n, req.userId, houseMap, roomMap)
        );
      }

      return res.json({
        success: true,
        message: 'OK',
        role: 'admin',
        user: userSummary,
        hasRoom: false,
        room: null,
        unreadNotificationCount,
        unpaidInvoiceCount,
        latestInvoice: null,
        recentNotifications,
        adminSummary: {
          houseCount: houseDtos.length,
          roomCount,
          occupiedRoomCount,
          unpaidInvoiceCount,
          pendingExtensionCount,
          pendingFeedbackCount,
          monthlyCollected,
          monthlyUnpaid
        },
        firstHouse: houseDtos[0] || null
      });
    }

    // Role: user (tenant)
    const activeRoom = await findActiveRoomForUser(user);
    if (!activeRoom) {
      return res.json({
        success: true,
        message: 'Bạn chưa được xếp vào phòng trọ nào.',
        role: 'user',
        user: userSummary,
        hasRoom: false,
        room: null,
        unreadNotificationCount: 0,
        unpaidInvoiceCount: 0,
        latestInvoice: null,
        recentNotifications: [],
        adminSummary: null,
        firstHouse: null
      });
    }

    const house = await House.findById(activeRoom.houseId);
    const roomSummary = toRoomSummary(activeRoom, house, todayStr);

    const notifFilter = tenantNotificationFilter(user, activeRoom);

    const [topNotifs, unreadNotificationCount, roomInvoices] = await Promise.all([
      Notification.find(notifFilter).sort({ createdAt: -1 }).limit(2).lean(),
      Notification.countDocuments({
        ...notifFilter,
        readBy: { $ne: user._id }
      }),
      Invoice.find({ roomId: activeRoom._id, ...tenantInvoiceFilter(user) }).lean()
    ]);

    const sortedInvoices = [...roomInvoices].sort((a, b) => {
      const diff = b.year * 12 + b.month - (a.year * 12 + a.month);
      if (diff !== 0) return diff;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

    const unpaidInvoices = sortedInvoices.filter((inv) => !inv.paid);
    const unpaidInvoiceCount = unpaidInvoices.length;

    // Prefer latest unpaid/late invoice, else most recent paid invoice
    const chosenInvoice = unpaidInvoices[0] || sortedInvoices[0] || null;
    const latestInvoice = chosenInvoice
      ? toInvoiceDto(chosenInvoice, {
          house,
          room: activeRoom,
          tenant: user,
          refDate: todayStr
        })
      : null;

    const houseMap = house ? new Map([[house._id.toString(), house]]) : new Map();
    const roomMap = new Map([[activeRoom._id.toString(), activeRoom]]);
    const recentNotifications = topNotifs.map((n) =>
      toNotificationDto(n, req.userId, houseMap, roomMap)
    );

    return res.json({
      success: true,
      message: 'OK',
      role: 'user',
      user: userSummary,
      hasRoom: true,
      room: roomSummary,
      unreadNotificationCount,
      unpaidInvoiceCount,
      latestInvoice,
      recentNotifications,
      adminSummary: null,
      firstHouse: null
    });
  } catch (error) {
    console.error('dashboard-home:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được dữ liệu trang chủ!'
    });
  }
});

module.exports = router;
