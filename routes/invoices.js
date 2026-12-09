const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const House = require('../models/House');
const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Notification = require('../models/Notification');
const authMiddleware = require('../middleware/authMiddleware');
const { formatDisplayDate, toInvoiceDto } = require('../utils/invoiceCalc');
const { findActiveRoomForUser, tenantInvoiceFilter, canTenantAccessInvoice } = require('../utils/tenantRoom');

const router = express.Router();
router.use(authMiddleware);

function defaultDueDateStr(year, month) {
  const y = Number(year) || new Date().getUTCFullYear();
  const m = String(Math.min(12, Math.max(1, Number(month) || 1))).padStart(2, '0');
  return `${y}-${m}-10`;
}

async function loadInvoiceContext(invoice) {
  const [house, room, tenant] = await Promise.all([
    House.findById(invoice.houseId),
    Room.findById(invoice.roomId),
    invoice.tenantId ? User.findById(invoice.tenantId) : Promise.resolve(null)
  ]);
  return { house, room, tenant };
}

function canUserAccessInvoice(user, invoice, house) {
  if (!user) return false;
  if (user.role === 'admin') {
    return Boolean(house && house.ownerId.toString() === user._id.toString());
  }
  return canTenantAccessInvoice(user, invoice);
}

// GET /api/invoices
router.get('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }

    const { houseId, roomId, refDate } = req.query;
    let filter = {};

    if (user.role === 'admin') {
      const adminHouses = await House.find({ ownerId: user._id }).lean();
      const adminHouseIds = adminHouses.map((h) => h._id);
      if (adminHouseIds.length === 0) {
        return res.json({ success: true, message: 'OK', invoices: [] });
      }

      if (houseId && String(houseId).trim()) {
        if (
          !mongoose.isObjectIdOrHexString(houseId) ||
          !adminHouseIds.some((id) => id.toString() === String(houseId).trim())
        ) {
          return res.json({ success: true, message: 'OK', invoices: [] });
        }
        filter.houseId = String(houseId).trim();
      } else {
        filter.houseId = { $in: adminHouseIds };
      }

      if (roomId && String(roomId).trim()) {
        if (!mongoose.isObjectIdOrHexString(roomId)) {
          return res.json({ success: true, message: 'OK', invoices: [] });
        }
        filter.roomId = String(roomId).trim();
      }
    } else {
      await findActiveRoomForUser(user);
      filter = tenantInvoiceFilter(user);
    }

    const invoices = await Invoice.find(filter).lean();
    if (invoices.length === 0) {
      return res.json({ success: true, message: 'OK', invoices: [] });
    }

    const houseIds = [...new Set(invoices.map((i) => i.houseId.toString()))];
    const roomIds = [...new Set(invoices.map((i) => i.roomId.toString()))];
    const tenantIds = [
      ...new Set(
        invoices
          .filter((i) => i.tenantId)
          .map((i) => i.tenantId.toString())
      )
    ];

    const [houses, rooms, tenants] = await Promise.all([
      House.find({ _id: { $in: houseIds } }).lean(),
      Room.find({ _id: { $in: roomIds } }).lean(),
      tenantIds.length > 0
        ? User.find({ _id: { $in: tenantIds } }).lean()
        : Promise.resolve([])
    ]);

    const houseMap = new Map(houses.map((h) => [h._id.toString(), h]));
    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));
    const tenantMap = new Map(tenants.map((t) => [t._id.toString(), t]));

    invoices.sort((a, b) => {
      const diff = b.year * 12 + b.month - (a.year * 12 + a.month);
      if (diff !== 0) return diff;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

    const dtos = invoices.map((inv) =>
      toInvoiceDto(inv, {
        house: houseMap.get(inv.houseId.toString()),
        room: roomMap.get(inv.roomId.toString()),
        tenant: inv.tenantId ? tenantMap.get(inv.tenantId.toString()) : null,
        refDate
      })
    );

    return res.json({
      success: true,
      message: 'OK',
      invoices: dtos
    });
  } catch (error) {
    console.error('get-invoices:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được danh sách hóa đơn!'
    });
  }
});

// GET /api/invoices/:invoiceId
router.get('/:invoiceId', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room, tenant } = await loadInvoiceContext(invoice);
    if (!canUserAccessInvoice(user, invoice, house, room)) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xem hóa đơn này!'
      });
    }

    return res.json({
      success: true,
      message: 'OK',
      invoice: toInvoiceDto(invoice, {
        house,
        room,
        tenant,
        refDate: req.query.refDate
      })
    });
  } catch (error) {
    console.error('get-invoice-detail:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tải được chi tiết hóa đơn!'
    });
  }
});

// POST /api/invoices
router.post('/', async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được tạo hóa đơn!'
      });
    }

    const body = req.body || {};
    if (!body.roomId || !mongoose.isObjectIdOrHexString(body.roomId)) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn phòng hợp lệ!' });
    }

    const room = await Room.findById(body.roomId);
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng!' });
    }

    const house = await House.findOne({ _id: room.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền tạo hóa đơn cho phòng này!'
      });
    }

    const month = Math.min(12, Math.max(1, Number(body.month) || new Date().getUTCMonth() + 1));
    const year = Number(body.year) || new Date().getUTCFullYear();
    const due =
      (body.dueDate && String(body.dueDate).trim()) ||
      (body.originalDueDate && String(body.originalDueDate).trim()) ||
      defaultDueDateStr(year, month);
    const origDue =
      (body.originalDueDate && String(body.originalDueDate).trim()) || due;

    const invoice = await Invoice.create({
      houseId: house._id,
      roomId: room._id,
      tenantId: room.tenantId || null,
      tenantEmail: room.tenantEmail || '',
      month,
      year,
      originalDueDate: origDue,
      dueDate: due,
      useElectric: body.useElectric !== undefined ? Boolean(body.useElectric) : true,
      electricPrice:
        Number(body.electricPrice) > 0
          ? Math.round(Number(body.electricPrice))
          : house.electricPrice,
      electricOld: Math.max(0, Number(body.electricOld) || 0),
      electricNew: Math.max(0, Number(body.electricNew) || 0),
      useWater: body.useWater !== undefined ? Boolean(body.useWater) : true,
      waterPrice:
        Number(body.waterPrice) > 0
          ? Math.round(Number(body.waterPrice))
          : house.waterPrice,
      waterOld: Math.max(0, Number(body.waterOld) || 0),
      waterNew: Math.max(0, Number(body.waterNew) || 0),
      useRent: body.useRent !== undefined ? Boolean(body.useRent) : true,
      rentAmount:
        body.rentAmount !== undefined
          ? Math.max(0, Math.round(Number(body.rentAmount) || 0))
          : room.rentPrice,
      interestRatePerDay:
        body.interestRatePerDay !== undefined ? Math.max(0, Number(body.interestRatePerDay)) : 0.5,
      note: body.note ? String(body.note).trim() : ''
    });

    const tenant = invoice.tenantId ? await User.findById(invoice.tenantId) : null;
    const dto = toInvoiceDto(invoice, { house, room, tenant });

    await Notification.create({
      houseId: house._id,
      roomId: room._id,
      tenantId: invoice.tenantId || null,
      tenantEmail: invoice.tenantEmail || '',
      type: 'invoice',
      title: `Hóa đơn Tháng ${month}/${year} đã được tạo`,
      message: `${room.name} có hóa đơn Tháng ${month}/${year} với tổng tiền ${dto.totalAmount.toLocaleString('vi-VN')} đ. Hạn thanh toán: ${formatDisplayDate(due)}.`,
      createdBy: user._id,
      isCreatedByAdmin: true,
      readBy: [user._id]
    });

    return res.status(201).json({
      success: true,
      message: 'Tạo hóa đơn thành công!',
      invoice: dto
    });
  } catch (error) {
    console.error('create-invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Không tạo được hóa đơn!'
    });
  }
});

// PUT /api/invoices/:invoiceId
router.put('/:invoiceId', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được chỉnh sửa hóa đơn!'
      });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const house = await House.findOne({ _id: invoice.houseId, ownerId: user._id });
    if (!house) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền chỉnh sửa hóa đơn này!'
      });
    }

    const body = req.body || {};
    if (body.month !== undefined) {
      invoice.month = Math.min(12, Math.max(1, Number(body.month) || invoice.month));
    }
    if (body.year !== undefined && Number(body.year) > 0) {
      invoice.year = Number(body.year);
    }
    if (body.originalDueDate !== undefined && String(body.originalDueDate).trim()) {
      invoice.originalDueDate = String(body.originalDueDate).trim();
    }
    if (body.dueDate !== undefined && String(body.dueDate).trim()) {
      invoice.dueDate = String(body.dueDate).trim();
    }
    if (body.useElectric !== undefined) invoice.useElectric = Boolean(body.useElectric);
    if (body.electricPrice !== undefined) {
      invoice.electricPrice = Math.max(0, Math.round(Number(body.electricPrice) || 0));
    }
    if (body.electricOld !== undefined) {
      invoice.electricOld = Math.max(0, Number(body.electricOld) || 0);
    }
    if (body.electricNew !== undefined) {
      invoice.electricNew = Math.max(0, Number(body.electricNew) || 0);
    }
    if (body.useWater !== undefined) invoice.useWater = Boolean(body.useWater);
    if (body.waterPrice !== undefined) {
      invoice.waterPrice = Math.max(0, Math.round(Number(body.waterPrice) || 0));
    }
    if (body.waterOld !== undefined) {
      invoice.waterOld = Math.max(0, Number(body.waterOld) || 0);
    }
    if (body.waterNew !== undefined) {
      invoice.waterNew = Math.max(0, Number(body.waterNew) || 0);
    }
    if (body.useRent !== undefined) invoice.useRent = Boolean(body.useRent);
    if (body.rentAmount !== undefined) {
      invoice.rentAmount = Math.max(0, Math.round(Number(body.rentAmount) || 0));
    }
    if (body.interestRatePerDay !== undefined) {
      invoice.interestRatePerDay = Math.max(0, Number(body.interestRatePerDay) || 0);
    }
    if (body.note !== undefined) {
      invoice.note = String(body.note || '').trim();
    }

    await invoice.save();

    const [room, tenant] = await Promise.all([
      Room.findById(invoice.roomId),
      invoice.tenantId ? User.findById(invoice.tenantId) : Promise.resolve(null)
    ]);

    return res.json({
      success: true,
      message: 'Cập nhật hóa đơn thành công!',
      invoice: toInvoiceDto(invoice, { house, room, tenant })
    });
  } catch (error) {
    console.error('update-invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được hóa đơn!'
    });
  }
});

// POST /api/invoices/:invoiceId/pay
router.post('/:invoiceId/pay', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được xác nhận đã thanh toán hóa đơn!'
      });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room, tenant } = await loadInvoiceContext(invoice);
    if (!house || house.ownerId.toString() !== user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xác nhận hóa đơn này!'
      });
    }

    if (!invoice.paid) {
      invoice.paid = true;
      invoice.paidAt = new Date();
      invoice.extensionStatus = 'none';
      invoice.requestedDueDate = '';
      await invoice.save();

      const dto = toInvoiceDto(invoice, { house, room, tenant });
      const roomLabel = room ? room.name : 'Phòng';
      await Notification.create({
        houseId: invoice.houseId,
        roomId: invoice.roomId,
        tenantId: invoice.tenantId || null,
        tenantEmail: invoice.tenantEmail || '',
        type: 'invoice',
        title: `Đã xác nhận thanh toán hóa đơn Tháng ${invoice.month}/${invoice.year}`,
        message: `Chủ trọ đã xác nhận ${roomLabel} hoàn tất thanh toán hóa đơn Tháng ${invoice.month}/${invoice.year} (${dto.totalAmount.toLocaleString('vi-VN')} đ).`,
        createdBy: user._id,
        isCreatedByAdmin: true,
        readBy: [user._id]
      });
    }

    return res.json({
      success: true,
      message: 'Xác nhận đã thanh toán thành công!',
      invoice: toInvoiceDto(invoice, { house, room, tenant })
    });
  } catch (error) {
    console.error('pay-invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thực hiện được thanh toán!'
    });
  }
});

// POST /api/invoices/:invoiceId/request-extension
router.post('/:invoiceId/request-extension', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room, tenant } = await loadInvoiceContext(invoice);
    if (!canUserAccessInvoice(user, invoice, house, room)) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xin gia hạn hóa đơn này!'
      });
    }

    if (invoice.paid) {
      return res.status(400).json({
        success: false,
        message: 'Hóa đơn này đã được thanh toán!'
      });
    }

    const { requestedDueDate, reason } = req.body || {};
    const cleanDate = typeof requestedDueDate === 'string' ? requestedDueDate.trim() : '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return res.status(400).json({
        success: false,
        message: 'Ngày xin gia hạn phải có dạng yyyy-MM-dd!'
      });
    }

    if (cleanDate <= invoice.dueDate) {
      return res.status(400).json({
        success: false,
        message: 'Ngày xin gia hạn phải sau hạn thanh toán hiện tại!'
      });
    }

    invoice.extensionStatus = 'pending';
    invoice.requestedDueDate = cleanDate;
    invoice.extensionReason = reason ? String(reason).trim() : '';
    await invoice.save();

    const roomLabel = room ? room.name : 'Phòng';
    const displayDate = formatDisplayDate(cleanDate);

    await Notification.create({
      houseId: invoice.houseId,
      roomId: invoice.roomId,
      tenantId: invoice.tenantId || null,
      tenantEmail: invoice.tenantEmail || '',
      type: 'invoice',
      title: `${roomLabel} vừa xin gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} đến ${displayDate}`,
      message: invoice.extensionReason
        ? `${roomLabel} xin gia hạn thanh toán đến ngày ${displayDate}. Lý do: ${invoice.extensionReason}`
        : `${roomLabel} xin gia hạn thanh toán hóa đơn Tháng ${invoice.month}/${invoice.year} đến ngày ${displayDate}.`,
      createdBy: user._id,
      isCreatedByAdmin: false,
      readBy: [user._id]
    });

    return res.json({
      success: true,
      message: 'Đã gửi yêu cầu gia hạn!',
      invoice: toInvoiceDto(invoice, { house, room, tenant })
    });
  } catch (error) {
    console.error('request-extension:', error);
    return res.status(500).json({
      success: false,
      message: 'Không gửi được yêu cầu gia hạn!'
    });
  }
});

// POST /api/invoices/:invoiceId/extend
router.post('/:invoiceId/extend', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được gia hạn hóa đơn!'
      });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room, tenant } = await loadInvoiceContext(invoice);
    if (!house || house.ownerId.toString() !== user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền gia hạn hóa đơn này!'
      });
    }

    const { newDueDate, interestRatePerDay } = req.body || {};
    const cleanDate = typeof newDueDate === 'string' ? newDueDate.trim() : '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return res.status(400).json({
        success: false,
        message: 'Hạn thanh toán mới phải có dạng yyyy-MM-dd!'
      });
    }

    invoice.dueDate = cleanDate;
    if (
      interestRatePerDay !== undefined &&
      interestRatePerDay !== null &&
      !Number.isNaN(Number(interestRatePerDay))
    ) {
      invoice.interestRatePerDay = Math.max(0, Number(interestRatePerDay));
    }
    invoice.extensionStatus = 'approved';
    invoice.requestedDueDate = '';
    await invoice.save();

    const roomLabel = room ? room.name : 'Phòng';
    const displayDate = formatDisplayDate(cleanDate);

    await Notification.create({
      houseId: invoice.houseId,
      roomId: invoice.roomId,
      tenantId: invoice.tenantId || null,
      tenantEmail: invoice.tenantEmail || '',
      type: 'invoice',
      title: `Hóa đơn Tháng ${invoice.month}/${invoice.year} đã được gia hạn đến ${displayDate}`,
      message: `Chủ trọ đã gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} của ${roomLabel} đến ngày ${displayDate}.`,
      createdBy: user._id,
      isCreatedByAdmin: true,
      readBy: [user._id]
    });

    return res.json({
      success: true,
      message: 'Đã gia hạn hóa đơn thành công!',
      invoice: toInvoiceDto(invoice, { house, room, tenant })
    });
  } catch (error) {
    console.error('admin-extend-invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Không gia hạn được hóa đơn!'
    });
  }
});

// POST /api/invoices/:invoiceId/review-extension
router.post('/:invoiceId/review-extension', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được duyệt yêu cầu gia hạn!'
      });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room, tenant } = await loadInvoiceContext(invoice);
    if (!house || house.ownerId.toString() !== user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền duyệt hóa đơn này!'
      });
    }

    const approve = Boolean(req.body && req.body.approve);
    const roomLabel = room ? room.name : 'Phòng';

    if (approve) {
      invoice.dueDate = invoice.requestedDueDate || invoice.dueDate;
      invoice.extensionStatus = 'approved';
      invoice.requestedDueDate = '';
      await invoice.save();

      await Notification.create({
        houseId: invoice.houseId,
        roomId: invoice.roomId,
        tenantId: invoice.tenantId || null,
        tenantEmail: invoice.tenantEmail || '',
        type: 'invoice',
        title: `Yêu cầu gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} đã được phê duyệt`,
        message: `Yêu cầu gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} của ${roomLabel} đã được duyệt. Hạn thanh toán mới: ${formatDisplayDate(invoice.dueDate)}.`,
        createdBy: user._id,
        isCreatedByAdmin: true,
        readBy: [user._id]
      });
    } else {
      invoice.extensionStatus = 'rejected';
      await invoice.save();

      await Notification.create({
        houseId: invoice.houseId,
        roomId: invoice.roomId,
        tenantId: invoice.tenantId || null,
        tenantEmail: invoice.tenantEmail || '',
        type: 'invoice',
        title: `Yêu cầu gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} đã bị từ chối`,
        message: `Yêu cầu gia hạn hóa đơn Tháng ${invoice.month}/${invoice.year} của ${roomLabel} không được phê duyệt. Vui lòng thanh toán theo hạn ${formatDisplayDate(invoice.dueDate)}.`,
        createdBy: user._id,
        isCreatedByAdmin: true,
        readBy: [user._id]
      });
    }

    return res.json({
      success: true,
      message: approve ? 'Đã phê duyệt yêu cầu gia hạn!' : 'Đã từ chối yêu cầu gia hạn!',
      invoice: toInvoiceDto(invoice, { house, room, tenant })
    });
  } catch (error) {
    console.error('review-extension:', error);
    return res.status(500).json({
      success: false,
      message: 'Không xử lý được yêu cầu gia hạn!'
    });
  }
});

// POST /api/invoices/:invoiceId/remind
router.post('/:invoiceId/remind', async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!mongoose.isObjectIdOrHexString(invoiceId)) {
      return res.status(400).json({ success: false, message: 'Mã hóa đơn không hợp lệ!' });
    }

    const [user, invoice] = await Promise.all([
      User.findById(req.userId),
      Invoice.findById(invoiceId)
    ]);

    if (!user) {
      return res.status(401).json({ success: false, message: 'Tài khoản không còn tồn tại!' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Chỉ chủ trọ mới được gửi nhắc nhở!'
      });
    }
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hóa đơn!' });
    }

    const { house, room } = await loadInvoiceContext(invoice);
    if (!house || house.ownerId.toString() !== user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền gửi nhắc nhở cho hóa đơn này!'
      });
    }

    const roomLabel = room ? room.name : 'Phòng';
    const dto = toInvoiceDto(invoice, { house, room });

    await Notification.create({
      houseId: invoice.houseId,
      roomId: invoice.roomId,
      tenantId: invoice.tenantId || null,
      tenantEmail: invoice.tenantEmail || '',
      type: 'invoice',
      title: `Nhắc nhở thanh toán hóa đơn Tháng ${invoice.month}/${invoice.year}`,
      message: `Vui lòng thanh toán hóa đơn Tháng ${invoice.month}/${invoice.year} của ${roomLabel} với số tiền ${dto.totalAmount.toLocaleString('vi-VN')} đ (hạn ${formatDisplayDate(invoice.dueDate)}).`,
      createdBy: user._id,
      isCreatedByAdmin: true,
      readBy: [user._id]
    });

    return res.json({
      success: true,
      message: 'Đã gửi nhắc nhở thanh toán!'
    });
  } catch (error) {
    console.error('remind-invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Không gửi được nhắc nhở!'
    });
  }
});

module.exports = router;
