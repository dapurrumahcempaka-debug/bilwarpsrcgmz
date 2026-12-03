// Voucher waktu bermain: kode acak, ada kadaluarsa, sekali pakai.
const crypto = require('crypto');
const { db } = require('./db');
const billing = require('./billing');

db.exec(`
CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,        -- tersimpan tanpa tanda strip, huruf besar
  minutes INTEGER NOT NULL,
  price INTEGER NOT NULL DEFAULT 0, -- nilai rupiah, dicatat ke pembukuan saat dipakai
  category_id INTEGER,              -- NULL = berlaku untuk semua unit
  created_ts INTEGER NOT NULL,
  expires_ts INTEGER,               -- NULL = tanpa kadaluarsa
  used_ts INTEGER,
  used_unit TEXT,
  note TEXT
);
`);

// tanpa 0/O/1/I agar tidak membingungkan saat diketik
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode() {
  const b = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHA[b[i] % ALPHA.length];
  return s;
}
const pretty = c => c.slice(0, 4) + '-' + c.slice(4);
const normalize = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function create({ minutes, count = 1, price = 0, expiresDays = 0, categoryId = null, note = '' }) {
  minutes = parseInt(minutes, 10); count = Math.min(Math.max(parseInt(count, 10) || 1, 1), 200);
  price = parseInt(price, 10) || 0; expiresDays = parseFloat(expiresDays) || 0;
  if (!(minutes > 0)) throw new Error('Durasi voucher tidak valid');
  const now = Date.now();
  const expires = expiresDays > 0 ? now + expiresDays * 86400000 : null;
  const ins = db.prepare('INSERT INTO vouchers(code,minutes,price,category_id,created_ts,expires_ts,note) VALUES(?,?,?,?,?,?,?)');
  const out = [];
  db.transaction(() => {
    while (out.length < count) {
      const code = randomCode();
      try { ins.run(code, minutes, price, categoryId || null, now, expires, note); out.push(pretty(code)); }
      catch (e) { if (!/UNIQUE/i.test(e.message)) throw e; }   // kode kembar: acak ulang
    }
  })();
  return out;
}

function list() {
  const now = Date.now();
  return db.prepare('SELECT v.*, c.name AS category FROM vouchers v LEFT JOIN categories c ON c.id=v.category_id ORDER BY v.id DESC LIMIT 500').all()
    .map(v => ({
      ...v, code: pretty(v.code),
      status: v.used_ts ? 'terpakai' : (v.expires_ts && v.expires_ts < now ? 'kadaluarsa' : 'aktif')
    }));
}

function remove(id) { db.prepare('DELETE FROM vouchers WHERE id=?').run(id); }

// Dipakai klien: buka layar / tambah waktu. Mengembalikan menit yang didapat.
function redeem(unitId, rawCode) {
  const code = normalize(rawCode);
  if (code.length !== 8) throw new Error('Kode voucher tidak valid');
  const v = db.prepare('SELECT * FROM vouchers WHERE code=?').get(code);
  if (!v) throw new Error('Kode voucher tidak ditemukan');
  if (v.used_ts) throw new Error('Voucher sudah dipakai');
  if (v.expires_ts && v.expires_ts < Date.now()) throw new Error('Voucher sudah kadaluarsa');
  const unit = db.prepare('SELECT * FROM units WHERE id=?').get(unitId);
  if (!unit) throw new Error('Unit tidak dikenal');
  if (v.category_id && v.category_id !== unit.category_id) throw new Error('Voucher tidak berlaku untuk unit ini');

  db.transaction(() => {
    if (billing.activeSession(unitId)) billing.extend(unitId, v.minutes, v.price);
    else billing.startSession(unitId, v.minutes, { payMethod: 'VOUCHER', costOverride: v.price });
    const r = db.prepare('UPDATE vouchers SET used_ts=?, used_unit=? WHERE id=? AND used_ts IS NULL').run(Date.now(), unit.name, v.id);
    if (r.changes !== 1) throw new Error('Voucher sudah dipakai');
  })();
  return { minutes: v.minutes };
}

module.exports = { create, list, remove, redeem };
