const Room = require('../models/Room');
const Invoice = require('../models/Invoice');
const Feedback = require('../models/Feedback');
const { todayIsoStr } = require('./invoiceCalc');

function isRoomOccupied(room) {
  if (!room) return false;
  return Boolean(
    room.tenantId != null ||
      (typeof room.tenantEmail === 'string' && room.tenantEmail.trim()) ||
      (typeof room.tenantName === 'string' && room.tenantName.trim())
  );
}

function toUserData(user) {
  if (!user) return null;
  return {
    id: user._id.toString(),
    email: user.email || '',
    fullName: user.fullName || '',
    phone: user.phone || '',
    role: user.role || 'user',
    avatarUrl: user.avatarUrl || '',
    dateOfBirth: user.dateOfBirth
      ? new Date(user.dateOfBirth).toISOString().slice(0, 10)
      : null,
    hometown: user.hometown || '',
    currentAddress: user.currentAddress || '',
    citizenId: user.citizenId || ''
  };
}

function computeLeaseInfo(leaseEnd, todayStr = todayIsoStr()) {
  const cleanEnd = typeof leaseEnd === 'string' ? leaseEnd.trim().slice(0, 10) : '';
  const contractActive = Boolean(cleanEnd && cleanEnd >= todayStr);
  if (!contractActive) {
    return { monthsRemaining: 0, contractActive: false };
  }
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [ey, em, ed] = cleanEnd.split('-').map(Number);
  if (!ty || !tm || !td || !ey || !em || !ed) {
    return { monthsRemaining: 0, contractActive };
  }
  let months = (ey - ty) * 12 + (em - tm);
  if (ed < td) {
    months -= 1;
  }
  return {
    monthsRemaining: Math.max(0, months),
    contractActive
  };
}

function toRoomSummary(room, house, todayStr = todayIsoStr()) {
  const { monthsRemaining, contractActive } = computeLeaseInfo(room.leaseEnd, todayStr);
  return {
    id: room._id.toString(),
    name: room.name || '',
    rentPrice: Math.round(Number(room.rentPrice || 0)),
    leaseStart: room.leaseStart || '',
    leaseEnd: room.leaseEnd || '',
    monthsRemaining,
    contractActive,
    houseId: house ? house._id.toString() : room.houseId.toString(),
    houseName: house ? house.name || '' : '',
    houseAddress: house ? house.address || '' : '',
    electricPrice: house ? Math.round(Number(house.electricPrice ?? 3500)) : 3500,
    waterPrice: house ? Math.round(Number(house.waterPrice ?? 17000)) : 17000
  };
}

function computeRoomBilling(invoices = [], todayStr = todayIsoStr()) {
  const unpaidInvoices = invoices.filter((inv) => !inv.paid);
  const unpaidCount = unpaidInvoices.length;
  let billingStatus = 'NONE';

  if (unpaidInvoices.some((inv) => inv.extensionStatus === 'pending')) {
    billingStatus = 'EXTENSION';
  } else if (unpaidInvoices.some((inv) => inv.dueDate && todayStr > inv.dueDate)) {
    billingStatus = 'LATE';
  } else if (unpaidCount > 0) {
    billingStatus = 'UNPAID';
  } else if (invoices.some((inv) => inv.paid)) {
    billingStatus = 'PAID';
  }

  return { billingStatus, unpaidCount };
}

function toRoomDto(room, house, invoices = [], todayStr = todayIsoStr()) {
  const { billingStatus, unpaidCount } = computeRoomBilling(invoices, todayStr);
  return {
    id: room._id.toString(),
    houseId: house ? house._id.toString() : room.houseId.toString(),
    houseName: house ? house.name || '' : '',
    houseAddress: house ? house.address || '' : '',
    electricPrice: house ? Math.round(Number(house.electricPrice ?? 3500)) : 3500,
    waterPrice: house ? Math.round(Number(house.waterPrice ?? 17000)) : 17000,
    name: room.name || '',
    rentPrice: Math.round(Number(room.rentPrice || 0)),
    occupied: isRoomOccupied(room),
    tenantId: room.tenantId ? room.tenantId.toString() : null,
    tenantEmail: room.tenantEmail || '',
    tenantName: room.tenantName || '',
    tenantPhone: room.tenantPhone || '',
    tenantBirthday: room.tenantBirthday || '',
    tenantHometown: room.tenantHometown || '',
    tenantAddress: room.tenantAddress || '',
    tenantCitizenId: room.tenantCitizenId || '',
    leaseStart: room.leaseStart || '',
    leaseEnd: room.leaseEnd || '',
    billingStatus,
    unpaidCount
  };
}

function toHouseDto(house, stats = {}) {
  const unpaidInvoiceCount = Number(stats.unpaidInvoiceCount ?? 0);
  const pendingExtensionCount = Number(stats.pendingExtensionCount ?? 0);
  const pendingFeedbackCount = Number(stats.pendingFeedbackCount ?? 0);
  const roomCount = Number(stats.roomCount ?? house.roomCount ?? 0);
  const occupiedCount = Number(stats.occupiedCount ?? 0);

  return {
    id: house._id.toString(),
    name: house.name || '',
    address: house.address || '',
    roomCount,
    occupiedCount,
    electricPrice: Math.round(Number(house.electricPrice ?? 3500)),
    waterPrice: Math.round(Number(house.waterPrice ?? 17000)),
    govElectricPrice: Math.round(Number(house.govElectricPrice ?? 2649)),
    govWaterPrice: Math.round(Number(house.govWaterPrice ?? 15929)),
    hasAlert:
      unpaidInvoiceCount > 0 ||
      pendingExtensionCount > 0 ||
      pendingFeedbackCount > 0,
    unpaidInvoiceCount,
    pendingExtensionCount,
    pendingFeedbackCount
  };
}

async function enrichHousesToDtos(houses) {
  if (!houses || houses.length === 0) return [];
  const houseIds = houses.map((h) => h._id);

  const [rooms, unpaidInvoices, pendingFeedbacks] = await Promise.all([
    Room.find({ houseId: { $in: houseIds } }).lean(),
    Invoice.find({ houseId: { $in: houseIds }, paid: false }).lean(),
    Feedback.find({ houseId: { $in: houseIds }, status: 'pending' }).lean()
  ]);

  const statsMap = new Map();
  for (const h of houses) {
    statsMap.set(h._id.toString(), {
      roomCount: 0,
      occupiedCount: 0,
      unpaidInvoiceCount: 0,
      pendingExtensionCount: 0,
      pendingFeedbackCount: 0
    });
  }

  for (const r of rooms) {
    const s = statsMap.get(r.houseId.toString());
    if (s) {
      s.roomCount += 1;
      if (isRoomOccupied(r)) s.occupiedCount += 1;
    }
  }

  for (const inv of unpaidInvoices) {
    const s = statsMap.get(inv.houseId.toString());
    if (s) {
      s.unpaidInvoiceCount += 1;
      if (inv.extensionStatus === 'pending') {
        s.pendingExtensionCount += 1;
      }
    }
  }

  for (const fb of pendingFeedbacks) {
    const s = statsMap.get(fb.houseId.toString());
    if (s) {
      s.pendingFeedbackCount += 1;
    }
  }

  return houses.map((h) => toHouseDto(h, statsMap.get(h._id.toString())));
}

function toNotificationDto(notif, userIdStr, houseMap = new Map(), roomMap = new Map()) {
  const rawHouse = notif.houseId;
  const houseId =
    rawHouse && rawHouse._id
      ? rawHouse._id.toString()
      : rawHouse
        ? rawHouse.toString()
        : '';
  const house =
    (rawHouse && rawHouse._id ? rawHouse : null) || houseMap.get(houseId) || null;

  const rawRoom = notif.roomId;
  const roomId =
    rawRoom && rawRoom._id
      ? rawRoom._id.toString()
      : rawRoom
        ? rawRoom.toString()
        : null;
  const room =
    roomId
      ? (rawRoom && rawRoom._id ? rawRoom : null) || roomMap.get(roomId) || null
      : null;

  const readBy = Array.isArray(notif.readBy) ? notif.readBy : [];
  const isRead = Boolean(
    userIdStr && readBy.some((id) => id && id.toString() === userIdStr)
  );

  return {
    id: notif._id.toString(),
    houseId,
    houseName: house ? house.name || '' : '',
    roomId,
    roomName: room ? room.name || '' : '',
    type: notif.type || 'general',
    title: notif.title || '',
    message: notif.message || '',
    isRead,
    isCreatedByAdmin: notif.isCreatedByAdmin !== false,
    createdAt: notif.createdAt ? new Date(notif.createdAt).toISOString() : new Date().toISOString()
  };
}

function toFeedbackDto(fb, houseMap = new Map(), roomMap = new Map(), userMap = new Map()) {
  const rawHouse = fb.houseId;
  const houseId =
    rawHouse && rawHouse._id
      ? rawHouse._id.toString()
      : rawHouse
        ? rawHouse.toString()
        : '';
  const house =
    (rawHouse && rawHouse._id ? rawHouse : null) || houseMap.get(houseId) || null;

  const rawRoom = fb.roomId;
  const roomId =
    rawRoom && rawRoom._id
      ? rawRoom._id.toString()
      : rawRoom
        ? rawRoom.toString()
        : '';
  const room =
    (rawRoom && rawRoom._id ? rawRoom : null) || roomMap.get(roomId) || null;

  const rawTenant = fb.tenantId;
  const tenantId =
    rawTenant && rawTenant._id
      ? rawTenant._id.toString()
      : rawTenant
        ? rawTenant.toString()
        : '';
  const tenant =
    (rawTenant && rawTenant._id ? rawTenant : null) || userMap.get(tenantId) || null;

  const tenantName =
    (tenant && tenant.fullName) || (room && room.tenantName) || '';

  return {
    id: fb._id.toString(),
    houseId,
    houseName: house ? house.name || '' : '',
    roomId,
    roomName: room ? room.name || '' : '',
    tenantId,
    tenantName,
    title: fb.title || '',
    category: fb.category || 'Khác',
    description: fb.description || '',
    status: fb.status || 'pending',
    createdAt: fb.createdAt ? new Date(fb.createdAt).toISOString() : new Date().toISOString(),
    resolvedAt: fb.resolvedAt ? new Date(fb.resolvedAt).toISOString() : null
  };
}

module.exports = {
  isRoomOccupied,
  toUserData,
  computeLeaseInfo,
  toRoomSummary,
  computeRoomBilling,
  toRoomDto,
  toHouseDto,
  enrichHousesToDtos,
  toNotificationDto,
  toFeedbackDto
};
