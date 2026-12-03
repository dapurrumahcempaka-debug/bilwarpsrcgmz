const { db, getSetting } = require('./db');
const sheets = require('./sheets');

const MIN = 60000;

function priceFor(categoryId, minutes) {
  const pkg = db.prepare('SELECT price FROM packages WHERE category_id=? AND minutes=?').get(categoryId, minutes);
  if (pkg) return pkg.price;
  const rate = parseInt(getSetting('base_rate_hour') || '5000', 10);
  return Math.ceil((rate * minutes / 60) / 500) * 500;
}

function bonusFor(categoryId, minutes) {
  const r = db.prepare(`SELECT MAX(bonus_minutes) b FROM promos
    WHERE min_minutes<=? AND (category_id IS NULL OR category_id=?)`).get(minutes, categoryId);
  return (r && r.b) || 0;
}

function activeSession(unitId) {
  return db.prepare("SELECT * FROM sessions WHERE unit_id=? AND status='active'").get(unitId);
}

function remainingMs(s, now = Date.now()) {
  if (s.paused) return s.remaining_ms || 0;
  return Math.max(0, s.end_ts - now);
}

function view(s, now = Date.now()) {
  const unit = db.prepare('SELECT * FROM units WHERE id=?').get(s.unit_id);
  return {
    id: s.id, unitId: s.unit_id, unitName: unit && unit.name,
    start: s.start_ts, end: s.end_ts, paused: !!s.paused,
    remainingMs: remainingMs(s, now), totalMinutes: s.total_minutes,
    rental: s.rental_cost, fnb: s.fnb_cost, total: s.rental_cost + s.fnb_cost
  };
}

function startSession(unitId, minutes, { memberId = null, payMethod = 'TUNAI', cashier = '', costOverride = null } = {}) {
  const unit = db.prepare('SELECT * FROM units WHERE id=?').get(unitId);
  if (!unit) throw new Error('Unit tidak ditemukan');
  if (activeSession(unitId)) throw new Error('Unit sedang dipakai');
  minutes = parseInt(minutes, 10);
  if (!(minutes > 0)) throw new Error('Durasi tidak valid');
  const cost = costOverride != null ? costOverride : priceFor(unit.category_id, minutes);
  const bonus = costOverride != null ? 0 : bonusFor(unit.category_id, minutes);
  const total = minutes + bonus;
  const now = Date.now();
  if (payMethod === 'MEMBER') {
    const m = db.prepare('SELECT * FROM members WHERE id=?').get(memberId);
    if (!m) throw new Error('Member tidak ditemukan');
    if (m.balance < cost) throw new Error('Saldo member kurang');
    db.prepare('UPDATE members SET balance=balance-? WHERE id=?').run(cost, memberId);
    db.prepare('INSERT INTO member_log(ts,member_id,type,amount,note) VALUES(?,?,?,?,?)')
      .run(now, memberId, 'PAKAI', cost, 'Rental ' + unit.name);
  }
  const id = db.prepare(`INSERT INTO sessions(unit_id,member_id,start_ts,end_ts,total_minutes,rental_cost,pay_method,cashier)
    VALUES(?,?,?,?,?,?,?,?)`).run(unitId, memberId, now, now + total * MIN, total, cost, payMethod, cashier).lastInsertRowid;
  return view(db.prepare('SELECT * FROM sessions WHERE id=?').get(id));
}

function extend(unitId, minutes, costOverride = null) {
  const s = activeSession(unitId);
  if (!s) throw new Error('Tidak ada sesi aktif');
  const unit = db.prepare('SELECT * FROM units WHERE id=?').get(unitId);
  minutes = parseInt(minutes, 10);
  const cost = costOverride != null ? costOverride : priceFor(unit.category_id, minutes);
  if (s.paused) {
    db.prepare('UPDATE sessions SET remaining_ms=remaining_ms+?, total_minutes=total_minutes+?, rental_cost=rental_cost+? WHERE id=?')
      .run(minutes * MIN, minutes, cost, s.id);
  } else {
    const base = Math.max(s.end_ts, Date.now());
    db.prepare('UPDATE sessions SET end_ts=?, total_minutes=total_minutes+?, rental_cost=rental_cost+? WHERE id=?')
      .run(base + minutes * MIN, minutes, cost, s.id);
  }
  return view(db.prepare('SELECT * FROM sessions WHERE id=?').get(s.id));
}

function pause(unitId) {
  const s = activeSession(unitId);
  if (!s || s.paused) throw new Error('Tidak bisa pause');
  db.prepare('UPDATE sessions SET paused=1, remaining_ms=? WHERE id=?').run(remainingMs(s), s.id);
}

function resume(unitId) {
  const s = activeSession(unitId);
  if (!s || !s.paused) throw new Error('Tidak bisa lanjut');
  db.prepare('UPDATE sessions SET paused=0, end_ts=? WHERE id=?').run(Date.now() + s.remaining_ms, s.id);
}

function addItem(unitId, itemId, qty = 1) {
  const s = activeSession(unitId);
  if (!s) throw new Error('Tidak ada sesi aktif');
  const it = db.prepare('SELECT * FROM fnb_items WHERE id=?').get(itemId);
  if (!it) throw new Error('Menu tidak ditemukan');
  qty = parseInt(qty, 10) || 1;
  if (it.stock < qty) throw new Error('Stok tidak cukup');
  db.transaction(() => {
    db.prepare('UPDATE fnb_items SET stock=stock-? WHERE id=?').run(qty, itemId);
    db.prepare('INSERT INTO session_items(session_id,item_id,name,qty,price,cost) VALUES(?,?,?,?,?,?)')
      .run(s.id, itemId, it.name, qty, it.price, it.cost);
    db.prepare('UPDATE sessions SET fnb_cost=fnb_cost+? WHERE id=?').run(it.price * qty, s.id);
  })();
}

function stop(unitId, { payMethod } = {}) {
  const s = activeSession(unitId);
  if (!s) throw new Error('Tidak ada sesi aktif');
  const unit = db.prepare('SELECT * FROM units WHERE id=?').get(unitId);
  const cat = unit.category_id ? db.prepare('SELECT name FROM categories WHERE id=?').get(unit.category_id) : null;
  const now = Date.now();
  db.prepare("UPDATE sessions SET status='closed', closed_ts=?, pay_method=COALESCE(?,pay_method) WHERE id=?")
    .run(now, payMethod || null, s.id);
  const items = db.prepare('SELECT name,qty,price FROM session_items WHERE session_id=?').all(s.id);
  const fnbCost = db.prepare('SELECT COALESCE(SUM(cost*qty),0) c FROM session_items WHERE session_id=?').get(s.id).c;
  const row = {
    id: s.id,
    waktu: new Date(now).toISOString(),
    unit: unit.name,
    kategori: cat ? cat.name : '',
    mulai: new Date(s.start_ts).toISOString(),
    durasi_menit: s.total_minutes,
    rental: s.rental_cost,
    fnb: s.fnb_cost,
    modal_fnb: fnbCost,
    total: s.rental_cost + s.fnb_cost,
    metode: payMethod || s.pay_method || 'TUNAI',
    kasir: s.cashier || '',
    item: items.map(i => `${i.name} x${i.qty}`).join('; ')
  };
  sheets.enqueue(row);
  return row;
}

function activeViews() {
  const now = Date.now();
  return db.prepare("SELECT * FROM sessions WHERE status='active'").all().map(s => view(s, now));
}

module.exports = { priceFor, bonusFor, activeSession, startSession, extend, pause, resume, addItem, stop, activeViews, view };
