const Room = require('../models/Room');
const Invoice = require('../models/Invoice');

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tenantInvoiceFilter(user) {
  const filter = { tenantId: user._id };
  if (!user.email || !user.email.trim()) return filter;

  return {
    $or: [
      filter,
      {
        tenantId: null,
        tenantEmail: new RegExp(`^${escapeRegex(user.email.trim())}$`, 'i')
      }
    ]
  };
}

function canTenantAccessInvoice(user, invoice) {
  if (invoice.tenantId) {
    return invoice.tenantId.toString() === user._id.toString();
  }
  return Boolean(
    invoice.tenantEmail && user.email
      && invoice.tenantEmail.trim().toLowerCase() === user.email.trim().toLowerCase()
  );
}

function tenantNotificationFilter(user, room) {
  return {
    houseId: room.houseId,
    $or: [
      { roomId: null },
      { roomId: room._id, type: 'general' },
      { roomId: room._id, type: 'invoice', ...tenantInvoiceFilter(user) }
    ]
  };
}

async function findActiveRoomForUser(user) {
  if (!user || !user._id) return null;

  let room = await Room.findOne({ tenantId: user._id });

  if (!room && user.email && user.email.trim()) {
    const emailRegex = new RegExp(`^${escapeRegex(user.email.trim())}$`, 'i');
    room = await Room.findOne({ tenantEmail: emailRegex });

    if (room) {
      const currentTenantId = room.tenantId ? room.tenantId.toString() : null;
      if (currentTenantId !== user._id.toString()) {
        room.tenantId = user._id;
        await room.save();
        await Invoice.updateMany(
          { roomId: room._id, tenantId: null, tenantEmail: emailRegex },
          { $set: { tenantId: user._id } }
        );
      }
    }
  }

  return room;
}

module.exports = {
  escapeRegex,
  findActiveRoomForUser,
  tenantInvoiceFilter,
  canTenantAccessInvoice,
  tenantNotificationFilter
};
