const { todayIsoStr } = require('./invoiceCalc');

function isValidDate(value) {
  if (value == null || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateRoomDates(room, today = todayIsoStr()) {
  const { leaseStart, leaseEnd, tenantBirthday } = room;
  if (![leaseStart, leaseEnd, tenantBirthday].every(isValidDate)) {
    return 'Ngày không hợp lệ, vui lòng nhập theo dạng yyyy-MM-dd!';
  }
  if (leaseStart && leaseEnd && leaseEnd < leaseStart) {
    return 'Ngày kết thúc hợp đồng phải từ ngày bắt đầu trở đi!';
  }
  if (tenantBirthday && tenantBirthday > today) {
    return 'Ngày sinh không được ở tương lai!';
  }
  return null;
}

module.exports = { validateRoomDates };
