// SQLite bawaan Node.js (node:sqlite, Node 22.13+ / 24) - tanpa modul native, tanpa Visual Studio.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const raw = new DatabaseSync(path.join(process.env.ALF_DATA_DIR || __dirname, 'billing.db'));
raw.exec('PRAGMA journal_mode = WAL');

// pembungkus kecil agar kompatibel dengan gaya better-sqlite3 (prepare/get/all/run/transaction)
const db = {
  exec: sql => raw.exec(sql),
  prepare: sql => {
    const st = raw.prepare(sql);
    return {
      get: (...a) => st.get(...a),
      all: (...a) => st.all(...a),
      run: (...a) => {
        const r = st.run(...a);
        return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
      }
    };
  },
  transaction: fn => (...args) => {
    raw.exec('BEGIN');
    try { const r = fn(...args); raw.exec('COMMIT'); return r; }
    catch (e) { try { raw.exec('ROLLBACK'); } catch {} throw e; }
  }
};

db.exec(`
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  price INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  min_minutes INTEGER NOT NULL,
  bonus_minutes INTEGER NOT NULL,
  category_id INTEGER            -- NULL = semua kategori
);
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL DEFAULT 'TV',   -- 'TV' (Android receiver) | 'PC' (klien PC)
  ip TEXT,
  category_id INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_id INTEGER NOT NULL,
  member_id INTEGER,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER NOT NULL,            -- waktu selesai (ms) saat berjalan
  remaining_ms INTEGER,               -- diisi saat pause
  paused INTEGER NOT NULL DEFAULT 0,
  total_minutes INTEGER NOT NULL,
  rental_cost INTEGER NOT NULL DEFAULT 0,
  fnb_cost INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- active | closed
  pay_method TEXT,
  closed_ts INTEGER,
  cashier TEXT
);
CREATE TABLE IF NOT EXISTS session_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price INTEGER NOT NULL,
  cost INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fnb_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Makanan',
  cost INTEGER NOT NULL DEFAULT 0,
  price INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  balance INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS member_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_ts INTEGER NOT NULL,
  payload TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0
);
`);

const defaults = {
  rental_name: 'RC Game Zone',
  address: '',
  phone: '',
  base_rate_hour: '5000',
  sheets_url: '',          // URL Web App Google Apps Script
  sheets_secret: '',
  admin_pin: '1234',
  client_warn_minutes: '5',        // pengaturan awal klien PC: peringatan sisa waktu (menit)
  client_power_needs_pin: '1',     // Restart/Shut Down di klien minta PIN admin (1/0)
  client_admin_pin: '1234',        // PIN admin klien PC (dikirim sebagai hash, hanya saat mode pemasangan aktif)
  client_install_until: '0',       // mode pemasangan klien baru aktif sampai timestamp ini
  lay_title: '100', lay_text: '100', lay_vfont: '100', lay_vwidth: '100', lay_vbtn: '100', lay_tx: '50', lay_ty: '50', lay_vx: '50', lay_vy: '50',   // tata letak layar kunci klien (persen, 50-250)
  theme: 'biru'            // tema tampilan layar klien PC/TV: biru | merah | hijau | ungu | emas
};
const setDef = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
for (const [k, v] of Object.entries(defaults)) setDef.run(k, v);

if (db.prepare('SELECT COUNT(*) c FROM categories').get().c === 0) {
  const addCat = db.prepare('INSERT INTO categories(name) VALUES(?)');
  const addPkg = db.prepare('INSERT INTO packages(category_id,minutes,price) VALUES(?,?,?)');
  for (const name of ['PS3', 'PS4', 'PS5', 'PC']) {
    const id = addCat.run(name).lastInsertRowid;
    addPkg.run(id, 30, 3000); addPkg.run(id, 60, 5000); addPkg.run(id, 120, 9000);
  }
}

function getSetting(key) {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? r.value : '';
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}

module.exports = { db, getSetting, setSetting };
