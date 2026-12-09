function todayIsoStr() {
  return new Date().toISOString().slice(0, 10);
}

function normalizeRefDate(refDate) {
  if (typeof refDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(refDate.trim())) {
    return refDate.trim();
  }
  return todayIsoStr();
}

function daysBetween(fromStr, toStr) {
  if (!fromStr || !toStr) return 0;
  const f = String(fromStr).trim().slice(0, 10);
  const t = String(toStr).trim().slice(0, 10);
  const fParts = f.split('-').map(Number);
  const tParts = t.split('-').map(Number);
  if (fParts.length !== 3 || tParts.length !== 3) return 0;
  const [fy, fm, fd] = fParts;
  const [ty, tm, td] = tParts;
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  if (Number.isNaN(fromUtc) || Number.isNaN(toUtc)) return 0;
  return Math.max(0, Math.round((toUtc - fromUtc) / 86400000));
}

function formatDisplayDate(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '';
  const clean = isoStr.trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function extractIdAndDoc(field) {
  if (!field) return { id: null, doc: null };
  if (typeof field === 'object' && field._id) {
    return { id: field._id.toString(), doc: field };
  }
  return { id: field.toString(), doc: null };
}

function toInvoiceDto(invoice, options = {}) {
  const refDateStr = normalizeRefDate(options.refDate);

  const { id: rawHouseId, doc: popHouse } = extractIdAndDoc(invoice.houseId);
  const { id: rawRoomId, doc: popRoom } = extractIdAndDoc(invoice.roomId);
  const { id: rawTenantId, doc: popTenant } = extractIdAndDoc(invoice.tenantId);

  const house = options.house || popHouse || null;
  const room = options.room || popRoom || null;
  const tenant = options.tenant || popTenant || null;

  const houseId = rawHouseId || (house && house._id ? house._id.toString() : '');
  const houseName = (house && house.name) || options.houseName || '';

  const roomId = rawRoomId || (room && room._id ? room._id.toString() : '');
  const roomName = (room && room.name) || options.roomName || '';

  const tenantId = rawTenantId || (room && room.tenantId ? room.tenantId.toString() : null);
  const tenantName =
    (tenant && tenant.fullName) ||
    (room && room.tenantName) ||
    options.tenantName ||
    '';

  const useElectric = Boolean(invoice.useElectric);
  const electricPrice = Math.round(Number(invoice.electricPrice || 0));
  const electricOld = Number(invoice.electricOld || 0);
  const electricNew = Number(invoice.electricNew || 0);
  const electricUsage = Math.round(Math.max(0, electricNew - electricOld) * 100) / 100;
  const electricCost = useElectric ? Math.round(electricUsage * electricPrice) : 0;

  const useWater = Boolean(invoice.useWater);
  const waterPrice = Math.round(Number(invoice.waterPrice || 0));
  const waterOld = Number(invoice.waterOld || 0);
  const waterNew = Number(invoice.waterNew || 0);
  const waterUsage = Math.round(Math.max(0, waterNew - waterOld) * 100) / 100;
  const waterCost = useWater ? Math.round(waterUsage * waterPrice) : 0;

  const useRent = Boolean(invoice.useRent);
  const rentAmount = Math.round(Number(invoice.rentAmount || 0));
  const rentCost = useRent ? Math.round(rentAmount) : 0;

  const serviceAmount = electricCost + waterCost + rentCost;

  const originalDueDate = invoice.originalDueDate || invoice.dueDate || '';
  const dueDate = invoice.dueDate || originalDueDate || '';
  const paid = Boolean(invoice.paid);
  const interestRefDate = paid && invoice.paidAt
    ? new Date(invoice.paidAt).toISOString().slice(0, 10)
    : refDateStr;

  const isLate = !paid && Boolean(dueDate) && refDateStr > dueDate;
  const daysLate = isLate ? daysBetween(dueDate, refDateStr) : 0;

  const extDays =
    originalDueDate && dueDate && dueDate > originalDueDate
      ? daysBetween(originalDueDate, dueDate)
      : 0;

  let interestDays = 0;
  if ((!paid || invoice.paidAt) && originalDueDate && interestRefDate > originalDueDate) {
    interestDays = Math.max(extDays, daysBetween(originalDueDate, interestRefDate));
  } else if (dueDate > originalDueDate) {
    interestDays = extDays;
  }

  const interestRatePerDay = Number(invoice.interestRatePerDay ?? 0);
  const interestAmount =
    interestDays > 0 && interestRatePerDay > 0
      ? Math.round(serviceAmount * (interestRatePerDay / 100) * interestDays)
      : 0;

  const totalAmount = serviceAmount + interestAmount;

  return {
    id: invoice._id.toString(),
    houseId,
    houseName,
    roomId,
    roomName,
    tenantId,
    tenantName,
    month: Number(invoice.month),
    year: Number(invoice.year),
    originalDueDate,
    dueDate,
    useElectric,
    electricPrice,
    electricOld,
    electricNew,
    electricUsage,
    electricCost,
    useWater,
    waterPrice,
    waterOld,
    waterNew,
    waterUsage,
    waterCost,
    useRent,
    rentAmount,
    interestRatePerDay,
    interestDays,
    serviceAmount,
    interestAmount,
    totalAmount,
    paid,
    paidAt: invoice.paidAt ? new Date(invoice.paidAt).toISOString() : null,
    note: invoice.note || '',
    extensionStatus: invoice.extensionStatus || 'none',
    requestedDueDate: invoice.requestedDueDate || '',
    extensionReason: invoice.extensionReason || '',
    isLate,
    daysLate
  };
}

module.exports = {
  todayIsoStr,
  normalizeRefDate,
  daysBetween,
  formatDisplayDate,
  toInvoiceDto
};
