const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { toInvoiceDto } = require('../utils/invoiceCalc');
const { validateRoomDates } = require('../utils/roomDates');

const root = path.resolve(__dirname, '..');
const tenant = { _id: 'new-user', role: 'user', email: 'New.User@example.invalid' };
const previous = { _id: 'old-user', role: 'user', email: 'old@example.invalid' };
const owner = { _id: 'owner', role: 'admin' };
const house = { _id: 'house', ownerId: owner._id, name: 'Test house' };

function fixture() {
  const room = {
    _id: 'room', houseId: house._id, tenantId: tenant._id,
    tenantEmail: tenant.email, leaseStart: '', leaseEnd: '', tenantBirthday: '',
    async save() { state.saves++; }
  };
  const state = {
    user: tenant, room, invoices: [], filters: [], saves: 0, created: null,
    notifications: [], notificationFilters: [], matchedUser: tenant
  };
  const models = {
    User: {
      findById: async () => state.user,
      findOne: async () => state.matchedUser,
      find: () => ({ lean: async () => [tenant, previous] })
    },
    House: {
      findById: () => ({ then: resolve => resolve(house), lean: async () => house }),
      findOne: async () => house,
      find: () => ({ lean: async () => [house] })
    },
    Room: {
      findById: async () => room,
      findOne: async () => room,
      find: () => ({ lean: async () => [room] })
    },
    Invoice: {
      find(filter) {
        state.filters.push(filter);
        return { lean: async () => state.invoices.filter(inv => matches(inv, filter)) };
      },
      findById: async () => state.invoices[0],
      async create(body) {
        state.created = body;
        return { _id: 'created', ...body };
      },
      async updateMany(filter) { state.filters.push(filter); }
    },
    Notification: {
      find(filter) {
        state.notificationFilters.push(filter);
        const query = {
          sort() { return query; },
          limit() { return query; },
          lean: async () => state.notifications.filter(n => matches(n, filter))
        };
        return query;
      },
      countDocuments: async filter => state.notifications.filter(n => matches(n, filter)).length,
      updateMany: async filter => state.notificationFilters.push(filter),
      create: async body => state.notifications.push(body)
    }
  };
  const cache = new Map();
  const routes = {};
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
      module, console, Date, Map, Set,
      require(name) {
        if (name === 'express') {
          return { Router: () => ({
            use() {},
            get(p, fn) { routes['GET ' + p] = fn; },
            post(p, fn) { routes['POST ' + p] = fn; },
            put(p, fn) { routes['PUT ' + p] = fn; },
            patch(p, fn) { routes['PATCH ' + p] = fn; },
            delete(p, fn) { routes['DELETE ' + p] = fn; }
          }) };
        }
        if (name === 'mongoose') return { isObjectIdOrHexString: () => true };
        if (name.includes('/models/')) return models[path.basename(name)];
        if (name.includes('authMiddleware')) return () => {};
        return load(path.resolve(path.dirname(file), name + '.js'));
      }
    }, { filename: file });
    cache.set(file, module.exports);
    return module.exports;
  }
  return { state, routes, load: name => load(path.join(root, name)) };
}

function matches(value, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(branch => matches(value, branch));
    if (expected && typeof expected.test === 'function') return expected.test(value[key] || '');
    if (expected && expected.$in) return expected.$in.includes(value[key]);
    return expected == null ? value[key] == null : String(value[key]) === String(expected);
  });
}

async function request(handler, options = {}) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await handler({ userId: tenant._id, params: {}, query: {}, body: {}, ...options }, res);
  return res;
}

function invoice(overrides = {}) {
  return {
    _id: 'invoice', houseId: house._id, roomId: 'room', tenantId: tenant._id,
    month: 12, year: 2026, useRent: true, rentAmount: 1000000,
    originalDueDate: '2026-12-01', dueDate: '2026-12-01',
    interestRatePerDay: 0.5, paid: false, ...overrides
  };
}

test('payment preserves interest and remains stable when reading on a later date', () => {
  const before = toInvoiceDto(invoice(), { refDate: '2026-12-09' });
  const paid = invoice({ paid: true, paidAt: new Date('2026-12-09T12:00:00Z') });
  assert.equal(before.totalAmount, 1040000);
  assert.equal(toInvoiceDto(paid, { refDate: '2027-01-10' }).totalAmount, before.totalAmount);
  assert.equal(toInvoiceDto(paid, { refDate: '2026-12-01' }).interestAmount, 40000);
  assert.equal(toInvoiceDto(invoice({ paid: true }), { refDate: '2027-01-01' }).totalAmount, 1000000);
});

test('extended invoice keeps the agreed extension interest after payment', () => {
  const unpaid = invoice({ dueDate: '2026-12-11' });
  assert.equal(toInvoiceDto(unpaid, { refDate: '2026-12-09' }).interestAmount, 50000);
  assert.equal(toInvoiceDto({ ...unpaid, paid: true, paidAt: '2026-12-09' }).interestAmount, 50000);
});

test('tenant invoice list excludes a previous tenant and unassigned legacy invoices', async () => {
  const f = fixture();
  f.load('routes/invoices.js');
  f.state.invoices = [
    invoice({ _id: 'mine' }),
    invoice({ _id: 'previous', tenantId: previous._id }),
    invoice({ _id: 'legacy', tenantId: null }),
    invoice({ _id: 'pre-registration', tenantId: null, tenantEmail: tenant.email.toLowerCase() })
  ];
  const result = await request(f.routes['GET /']);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(Array.from(result.body.invoices, inv => inv.id), ['mine', 'pre-registration']);
});

test('detail and extension reject the new tenant accessing an old tenant invoice', async () => {
  const f = fixture();
  f.load('routes/invoices.js');
  f.state.invoices = [invoice({ tenantId: previous._id, tenantEmail: tenant.email })];
  for (const route of ['GET /:invoiceId', 'POST /:invoiceId/request-extension']) {
    const res = await request(f.routes[route], { params: { invoiceId: 'invoice' } });
    assert.equal(res.statusCode, 403);
  }
});

test('original tenant and house owner still read the historical invoice', async () => {
  const f = fixture();
  f.load('routes/invoices.js');
  f.state.invoices = [invoice({ tenantId: previous._id })];
  for (const user of [previous, owner]) {
    f.state.user = user;
    assert.equal((await request(f.routes['GET /:invoiceId'], {
      params: { invoiceId: 'invoice' }
    })).statusCode, 200);
  }
});

test('pre-registration access matches the saved email literally and ignores current room ownership', () => {
  const f = fixture();
  const { canTenantAccessInvoice } = f.load('utils/tenantRoom.js');
  assert.equal(canTenantAccessInvoice(tenant, invoice({tenantId: null, tenantEmail: tenant.email.toUpperCase()})), true);
  assert.equal(canTenantAccessInvoice(tenant, invoice({tenantId: null, tenantEmail: 'NewXUser@example.invalid'})), false);
  assert.equal(canTenantAccessInvoice(tenant, invoice({tenantId: previous._id, tenantEmail: tenant.email})), false);
  assert.equal(canTenantAccessInvoice(tenant, invoice({tenantId: null})), false);
});

test('dashboard statistics and tenant room billing exclude previous tenant debt', async () => {
  for (const [file, route] of [
    ['routes/dashboard.js', 'GET /home'],
    ['routes/statistics.js', 'GET /tenant'],
    ['routes/rooms.js', 'GET /:roomId']
  ]) {
    const f = fixture();
    f.state.invoices = [invoice({ tenantId: previous._id })];
    f.load(file);
    const res = await request(f.routes[route], { params: {roomId: 'room'} });
    assert.equal(res.statusCode, 200);
    assert.equal(f.state.filters.length, 1);
    assert.equal(matches(f.state.invoices[0], f.state.filters[0]), false);
    if (res.body.latestInvoice !== undefined) assert.equal(res.body.latestInvoice, null);
    if (res.body.months) assert.equal(res.body.months.length, 0);
    if (file === 'routes/rooms.js') assert.equal(res.body.room.unpaidCount, 0);
  }
});

test('new invoices snapshot tenant email before the tenant registers', async () => {
  const f = fixture();
  f.state.user = owner;
  f.state.room.tenantId = null;
  f.load('routes/invoices.js');
  const res = await request(f.routes['POST /'], {
    body: {roomId: 'room', month: 12, year: 2026, useRent: true, rentAmount: 1000}
  });
  assert.equal(res.statusCode, 201);
  assert.equal(f.state.created.tenantId, null);
  assert.equal(f.state.created.tenantEmail, tenant.email);
  assert.equal(f.state.notifications[0].tenantEmail, tenant.email);
});

test('payment route returns the settled total and snapshots the notification recipient', async () => {
  const f = fixture();
  f.state.user = owner;
  const due = new Date(Date.now() - 8 * 86400000).toISOString().slice(0, 10);
  const inv = invoice({
    dueDate: due, originalDueDate: due, tenantEmail: tenant.email,
    async save() { f.state.saves++; }
  });
  f.state.invoices = [inv];
  f.load('routes/invoices.js');
  const expected = toInvoiceDto(inv).totalAmount;
  const response = await request(f.routes['POST /:invoiceId/pay'], {params:{invoiceId:'invoice'}});
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.invoice.totalAmount, expected);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.notifications[0].tenantId, tenant._id);
  assert.equal(f.state.notifications[0].tenantEmail, tenant.email);
});

test('room invoice notifications stay private in listing dashboard and mark-read', async () => {
  for (const [file, route] of [
    ['routes/notifications.js', 'GET /'],
    ['routes/notifications.js', 'POST /mark-read'],
    ['routes/dashboard.js', 'GET /home']
  ]) {
    const f = fixture();
    const old = {
      _id:'old', houseId:house._id, roomId:'room', type:'invoice', tenantId:previous._id
    };
    const mine = {...old, _id:'mine', tenantId:tenant._id};
    const broadcast = {...old, _id:'broadcast', roomId:null};
    const general = {...old, _id:'general', type:'general'};
    const legacy = {...old, _id:'legacy', tenantId:null};
    const pending = {...legacy, _id:'pending', tenantEmail:tenant.email};
    f.state.notifications = [old, mine, broadcast, general, legacy, pending];
    f.load(file);
    const res = await request(f.routes[route]);
    assert.equal(res.statusCode, 200);
    const visible = f.state.notifications
      .filter(n => matches(n, f.state.notificationFilters[0])).map(n => n._id);
    assert.deepEqual(visible, ['mine','broadcast','general','pending']);
  }
});

test('matching a newly registered tenant does not reassign unknown historical invoices', async () => {
  const f = fixture();
  f.state.room.tenantId = null;
  let lookups = 0;
  // The first lookup by tenant ID misses, the second lookup by email finds the room.
  const original = fs.readFileSync(path.join(root, 'utils/tenantRoom.js'), 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(original, {
    module,
    require(name) {
      if (name.endsWith('/Room')) return {findOne: async () => ++lookups === 1 ? null : f.state.room};
      if (name.endsWith('/Invoice')) return {updateMany: async filter => f.state.filters.push(filter)};
      throw new Error(name);
    }
  });
  await module.exports.findActiveRoomForUser(tenant);
  assert.equal(matches(invoice({tenantId:null}), f.state.filters[0]), false);
  assert.equal(matches(invoice({tenantId:null,tenantEmail:tenant.email}), f.state.filters[0]), true);
});

test('room date validation handles empty values leap years and malformed or future dates', () => {
  assert.equal(validateRoomDates({}, '2026-12-09'), null);
  assert.equal(validateRoomDates({leaseStart:'2026-12-09',leaseEnd:'2026-12-09',tenantBirthday:'2000-02-29'}, '2026-12-09'), null);
  for (const room of [
    {leaseStart:'2026-12-20',leaseEnd:'2026-12-01'},
    {tenantBirthday:'2030-01-01'},
    {leaseStart:'2026-02-30'}, {tenantBirthday:'2026-12-09extra'},
    {leaseStart:false}, {leaseEnd:[]}, {leaseStart:'2026-1-01'}
  ]) assert.ok(validateRoomDates(room, '2026-12-09'));
});

test('room update rejects invalid dates before saving and checks retained fields on partial updates', async () => {
  for (const body of [
    {leaseStart:'2026-12-20',leaseEnd:'2026-12-01'},
    {tenantBirthday:'2030-01-01'}, {leaseStart:'2026-02-30'},
    {leaseEnd:'2026-11-01'}
  ]) {
    const f = fixture();
    f.state.user = owner;
    f.state.room.leaseStart = '2026-12-01';
    f.load('routes/rooms.js');
    const res = await request(f.routes['PUT /:roomId/tenant'], {params:{roomId:'room'},body});
    assert.equal(res.statusCode, 400);
    assert.equal(f.state.saves, 0);
  }
});

test('valid room update still saves', async () => {
  const f = fixture();
  f.state.user = owner;
  f.load('routes/rooms.js');
  const res = await request(f.routes['PUT /:roomId/tenant'], {
    params:{roomId:'room'},
    body:{leaseStart:'2026-12-01',leaseEnd:'2027-12-01',tenantBirthday:'2000-01-01'}
  });
  assert.equal(res.statusCode, 200);
  assert.equal(f.state.saves, 1);
});

test('room update rejects a future birthday inherited from a legacy profile', async () => {
  const f = fixture();
  f.state.user = owner;
  f.state.matchedUser = {...tenant, dateOfBirth:'2030-01-01'};
  f.load('routes/rooms.js');
  const res = await request(f.routes['PUT /:roomId/tenant'], {
    params:{roomId:'room'}, body:{tenantEmail:tenant.email}
  });
  assert.equal(res.statusCode, 400);
  assert.equal(f.state.saves, 0);
});

