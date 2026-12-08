const Room = require('../models/Room');
const Invoice = require('../models/Invoice');

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
          { roomId: room._id, tenantId: null },
          { $set: { tenantId: user._id } }
        );
      }
    }
  }

  return room;
}

module.exports = {
  escapeRegex,
  findActiveRoomForUser
};
