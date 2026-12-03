const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const { WebSocketServer } = require('ws');
const { db, getSetting, setSetting } = require('./db');
const billing = require('./billing');
const sheets = require('./sheets');
const vouchers = require('./vouchers');
const apkTool = require('./apk');
const fs = require('fs');
const crypto = require('crypto');
const hashPin = pin => crypto.createHash('sha256').update('rcgz:' + String(pin)).digest('hex');   // sama dengan klien PC

const PORT = parseInt(process.env.PORT || '3000', 10);
const DISCOVERY_PORT = 41234;
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const mediaDir = path.join(process.env.ALF_DATA_DIR || __dirname, 'media');
fs.mkdirSync(mediaDir, { recursive: true });
app.use('/media', express.static(mediaDir));   // gambar/video untuk klien (dukung range untuk video)
const apkDir = path.join(process.env.ALF_DATA_DIR || __dirname, 'apk');
fs.mkdirSync(apkDir, { recursive: true });
app.use('/apk', express.static(apkDir));       // APK klien TV (diunduh TV saat update dari server)
const TV_PACKAGE = 'com.rcgamezone.tvclient';


// ---------- util ----------
const wrap = fn => (req, res) => {
  try { res.json(fn(req, res) ?? { ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
};
function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  return out;
}

// ---------- koneksi unit (PC / TV) ----------
const unitSockets = new Map();   // unitId -> ws
const adminSockets = new Set();

function categoryIdByName(name) {
  const c = db.prepare('SELECT id FROM categories WHERE name=?').get(name);
  return c && c.id;
}

// device: nama perangkat yang dikirim klien TV (PS3/PS4/PS5), dipakai untuk menentukan/memperbarui kategori unit
function ensureUnit(name, kind, device) {
  let u = db.prepare('SELECT * FROM units WHERE name=?').get(name);
  if (!u) {
    const wanted = kind === 'PC' ? 'PC' : (device || 'PS4');
    const catId = categoryIdByName(wanted) || categoryIdByName('PS4');
    const id = db.prepare('INSERT INTO units(name,kind,category_id) VALUES(?,?,?)').run(name, kind, catId).lastInsertRowid;
    u = db.prepare('SELECT * FROM units WHERE id=?').get(id);
  } else if (kind !== 'PC' && device) {
    // TV sudah terdaftar tapi pilihan perangkatnya diubah di pengaturan -> sinkronkan kategori di server
    const catId = categoryIdByName(device);
    if (catId && catId !== u.category_id) {
      db.prepare('UPDATE units SET category_id=? WHERE id=?').run(catId, u.id);
      u.category_id = catId;
    }
  }
  return u;
}

function mediaUrls() {
  const f = k => { const n = getSetting('media_' + k); return n ? '/media/' + n : ''; };
  return { lock: f('lock'), start: f('start'), end: f('end') };
}

// ---------- update APK klien TV ----------
// Info APK yang diunggah kasir. 'rollout' menyala = semua TV diminta memasang APK ini (TV yang sedang dipakai menunggu sampai kosong).
function apkMeta() {
  try { const m = JSON.parse(getSetting('apk_meta') || 'null'); return m && m.file ? m : null; } catch { return null; }
}
function apkRollout() {
  const m = apkMeta();
  return !!m && getSetting('apk_rollout') === String(m.versionCode);
}
function apkForClients() {
  const m = apkMeta();
  if (!m || !apkRollout()) return null;
  return { versionCode: m.versionCode, versionName: m.versionName, sha256: m.sha256, size: m.size, url: '/apk/' + m.file };
}
function pushAllUnits() { for (const id of unitSockets.keys()) pushUnit(id); }

// Tata letak layar kunci klien: ukuran (persen, 50-250) dan posisi (10-90, 50 = posisi bawaan).
const LAYOUT_RANGES = { title: [50, 250, 100], text: [50, 250, 100], vfont: [50, 250, 100], vwidth: [50, 250, 100], vbtn: [50, 250, 100],
  tx: [10, 90, 50], ty: [10, 90, 50], vx: [10, 90, 50], vy: [10, 90, 50] };
const LAYOUT_KEYS = Object.keys(LAYOUT_RANGES);
function clampLay(k, v) { const [lo, hi, def] = LAYOUT_RANGES[k]; const n = parseInt(v, 10); return Math.min(hi, Math.max(lo, isNaN(n) ? def : n)); }
function layout() {
  const o = {};
  for (const k of LAYOUT_KEYS) o[k] = clampLay(k, getSetting('lay_' + k));
  return o;
}

function unitState(unitId) {
  const s = billing.activeSession(unitId);
  const media = mediaUrls();
  const theme = getSetting('theme') || 'biru';
  const apk = apkForClients(), lay = layout();
  if (!s) return { locked: true, remainingMs: 0, paused: false, total: 0, sessionId: 0, startedAgoMs: 0, media, theme, apk, layout: lay };
  const rem = s.paused ? s.remaining_ms : Math.max(0, s.end_ts - Date.now());
  return { locked: rem <= 0, remainingMs: rem, paused: !!s.paused, total: s.rental_cost + s.fnb_cost,
    sessionId: s.id, startedAgoMs: Date.now() - s.start_ts, media, theme, apk, layout: lay };
}

function listUnits() {
  const now = Date.now();
  return db.prepare(`SELECT u.*, c.name AS category FROM units u LEFT JOIN categories c ON c.id=u.category_id ORDER BY u.name`).all()
    .map(u => {
      const s = billing.activeSession(u.id);
      const w = unitSockets.get(u.id);
      return { ...u, online: !!w, session: s ? billing.view(s, now) : null,
        appVersion: w && w.appVersion || null, updateStatus: w && w.updateStatus || '' };
    });
}

const wss = new WebSocketServer({ server: undefined, noServer: true, maxPayload: 3 * 1024 * 1024 });
const server = http.createServer(app);
server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/ws')) wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  else socket.destroy();
});

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'redeem') {
      if (!ws.unitId) return;
      const now = Date.now();
      if (ws.lockUntil && now < ws.lockUntil) {
        ws.send(JSON.stringify({ type: 'redeem_result', ok: false, message: 'Terlalu banyak percobaan, tunggu beberapa detik' }));
        return;
      }
      try {
        const r = vouchers.redeem(ws.unitId, m.code);
        ws.bad = 0;
        ws.send(JSON.stringify({ type: 'redeem_result', ok: true, message: `Voucher berhasil: ${r.minutes} menit`, minutes: r.minutes }));
        pushUnit(ws.unitId);
      } catch (e) {
        ws.bad = (ws.bad || 0) + 1;
        if (ws.bad >= 5) { ws.lockUntil = now + 30000; ws.bad = 0; }   // anti tebak-tebakan kode
        ws.send(JSON.stringify({ type: 'redeem_result', ok: false, message: e.message }));
      }
      return;
    }
    // ---- lihat layar klien PC: kasir (admin) minta, klien PC mengirim JPEG, server meneruskan ----
    if (m.type === 'watch' && ws.role === 'admin') {
      ws.watchUnit = +m.unitId || null; ws.watchWidth = Math.min(1920, Math.max(480, +m.width || 960));
      requestScreens();
      return;
    }
    if (m.type === 'unwatch' && ws.role === 'admin') { ws.watchUnit = null; return; }
    if (m.type === 'screen') {
      if (!ws.unitId || ws.role !== 'pc' || typeof m.data !== 'string' || m.data.length > 2.5 * 1024 * 1024) return;
      let out = null;
      for (const a of adminSockets) {
        if (a.watchUnit === ws.unitId && a.readyState === 1) {
          out = out || JSON.stringify({ type: 'screen', unitId: ws.unitId, data: m.data, w: m.w, h: m.h });
          a.send(out);
        }
      }
      return;
    }
    if (m.type === 'update_status') {   // laporan progres update APK dari klien TV
      if (ws.unitId) ws.updateStatus = String(m.status || '').slice(0, 120);
      return;
    }
    if (m.type === 'hello') {
      if (m.role === 'admin') {
        if (m.pin !== getSetting('admin_pin')) { ws.close(); return; }
        adminSockets.add(ws); ws.role = 'admin';
        return;
      }
      if (!m.unit) return;
      const kind = m.role === 'pc' ? 'PC' : 'TV';
      const u = ensureUnit(String(m.unit).trim(), kind, m.device);
      const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
      db.prepare('UPDATE units SET ip=? WHERE id=?').run(ip, u.id);
      const old = unitSockets.get(u.id);
      if (old && old !== ws) try { old.close(); } catch {}
      ws.unitId = u.id; ws.role = m.role; unitSockets.set(u.id, ws);
      if (m.appVersion && typeof m.appVersion === 'object') ws.appVersion = { code: +m.appVersion.code || 0, name: String(m.appVersion.name || '').slice(0, 30) };
      ws.send(JSON.stringify({ type: 'state', unit: u.name, serverTime: Date.now(), ...unitState(u.id) }));
    }
  });
  ws.on('close', () => {
    adminSockets.delete(ws);
    if (ws.unitId && unitSockets.get(ws.unitId) === ws) unitSockets.delete(ws.unitId);
  });
});

// Minta klien PC mengirim layar hanya selama ada kasir yang sedang melihatnya (diulang tiap 4 detik sebagai "keep-alive").
function requestScreens() {
  const want = new Map();
  for (const a of adminSockets) if (a.watchUnit && a.readyState === 1) want.set(a.watchUnit, Math.max(want.get(a.watchUnit) || 0, a.watchWidth || 960));
  for (const [unitId, width] of want) {
    const w = unitSockets.get(unitId);
    if (w && w.readyState === 1 && w.role === 'pc') w.send(JSON.stringify({ type: 'screen_request', width }));
  }
}
setInterval(requestScreens, 4000);

function pushUnit(unitId) {
  const ws = unitSockets.get(unitId);
  if (ws && ws.readyState === 1) {
    const u = db.prepare('SELECT name FROM units WHERE id=?').get(unitId);
    ws.send(JSON.stringify({ type: 'state', unit: u && u.name, serverTime: Date.now(), ...unitState(unitId) }));
  }
}

setInterval(() => {
  // Sesi voucher tanpa FNB yang waktunya habis ditutup otomatis (tidak perlu kasir) -> transaksi masuk pembukuan
  try {
    const now = Date.now();
    for (const sess of db.prepare("SELECT * FROM sessions WHERE status='active' AND paused=0 AND end_ts<? AND pay_method='VOUCHER' AND fnb_cost=0").all(now)) {
      billing.stop(sess.unit_id, { payMethod: 'VOUCHER' });
      pushUnit(sess.unit_id);
    }
  } catch (e) { console.error('auto-close error:', e.message); }
  for (const id of unitSockets.keys()) pushUnit(id);
  if (adminSockets.size) {
    const msg = JSON.stringify({ type: 'tick', units: listUnits(), pendingSync: sheets.pending() });
    for (const a of adminSockets) if (a.readyState === 1) a.send(msg);
  }
}, 1000);

setInterval(() => {   // buang koneksi mati
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 15000);

// ---------- auth sederhana (PIN kasir) ----------
app.use('/api', (req, res, next) => {
  const open = ['/unit-state', '/ping', '/client-config'];
  if (open.includes(req.path)) return next();
  if (req.get('x-pin') !== getSetting('admin_pin')) return res.status(401).json({ error: 'PIN salah' });
  next();
});

// ---------- API publik untuk klien (termasuk Android polling) ----------
app.get('/api/ping', (_, res) => res.json({ ok: true, app: 'alf-billing', ips: lanIPs() }));
app.get('/api/unit-state', wrap(req => {
  const name = String(req.query.name || '');
  if (!name) throw new Error('name wajib');
  const u = ensureUnit(name, req.query.kind === 'PC' ? 'PC' : 'TV', req.query.device);
  return { unit: u.name, serverTime: Date.now(), ...unitState(u.id) };
}));

// Pengaturan awal klien PC. Nilai biasa selalu dikirim; hash PIN admin HANYA dikirim saat kasir
// mengaktifkan mode pemasangan (otomatis mati setelah 15 menit) supaya pelanggan di LAN tidak bisa mengambilnya.
app.get('/api/client-config', wrap(() => {
  const pin = getSetting('client_admin_pin') || '';
  const installOpen = Date.now() < (+getSetting('client_install_until') || 0);
  const warn = Math.min(60, Math.max(1, parseInt(getSetting('client_warn_minutes'), 10) || 5));
  const out = { warnMinutes: warn, powerNeedsPin: getSetting('client_power_needs_pin') !== '0', pinConfigured: !!pin, installOpen };
  if (installOpen && pin) out.pinHash = hashPin(pin);
  return out;
}));
app.post('/api/client-install-mode', wrap(req => {
  const until = req.body.on ? Date.now() + 15 * 60000 : 0;
  setSetting('client_install_until', until);
  return { until };
}));

// ---------- API kasir ----------
app.get('/api/units', wrap(() => listUnits()));
app.post('/api/units', wrap(req => {
  const { name, kind = 'TV', ip = '', category_id = null } = req.body;
  if (!name) throw new Error('Nama unit wajib');
  db.prepare('INSERT INTO units(name,kind,ip,category_id) VALUES(?,?,?,?)').run(name, kind, ip, category_id);
}));
app.delete('/api/units/:id', wrap(req => {
  if (billing.activeSession(+req.params.id)) throw new Error('Unit sedang aktif');
  db.prepare('DELETE FROM units WHERE id=?').run(+req.params.id);
}));
const unitAction = (name, fn) => app.post(`/api/units/:id/${name}`, wrap(req => {
  const id = +req.params.id;
  const r = fn(id, req.body || {});
  pushUnit(id);
  return r ?? { ok: true };
}));
unitAction('start', (id, b) => billing.startSession(id, b.minutes, b));
unitAction('extend', (id, b) => billing.extend(id, b.minutes));
unitAction('pause', id => billing.pause(id));
unitAction('resume', id => billing.resume(id));
unitAction('item', (id, b) => billing.addItem(id, b.itemId, b.qty));
unitAction('stop', (id, b) => billing.stop(id, b));

app.get('/api/categories', wrap(() => db.prepare('SELECT c.*,(SELECT COUNT(*) FROM packages p WHERE p.category_id=c.id) paket FROM categories c').all()));
app.post('/api/categories', wrap(req => db.prepare('INSERT INTO categories(name) VALUES(?)').run(req.body.name)));
app.delete('/api/categories/:id', wrap(req => {
  db.prepare('DELETE FROM packages WHERE category_id=?').run(+req.params.id);
  db.prepare('DELETE FROM categories WHERE id=?').run(+req.params.id);
}));
app.get('/api/packages/:cat', wrap(req => db.prepare('SELECT * FROM packages WHERE category_id=? ORDER BY minutes').all(+req.params.cat)));
app.post('/api/packages', wrap(req => db.prepare('INSERT INTO packages(category_id,minutes,price) VALUES(?,?,?)').run(req.body.category_id, req.body.minutes, req.body.price)));
app.delete('/api/packages/:id', wrap(req => db.prepare('DELETE FROM packages WHERE id=?').run(+req.params.id)));

app.get('/api/promos', wrap(() => db.prepare('SELECT p.*, c.name AS category FROM promos p LEFT JOIN categories c ON c.id=p.category_id').all()));
app.post('/api/promos', wrap(req => db.prepare('INSERT INTO promos(min_minutes,bonus_minutes,category_id) VALUES(?,?,?)').run(req.body.min_minutes, req.body.bonus_minutes, req.body.category_id || null)));
app.delete('/api/promos/:id', wrap(req => db.prepare('DELETE FROM promos WHERE id=?').run(+req.params.id)));

app.get('/api/fnb', wrap(() => db.prepare('SELECT * FROM fnb_items ORDER BY category,name').all()));
app.post('/api/fnb', wrap(req => {
  const { name, category = 'Makanan', cost = 0, price = 0, stock = 0 } = req.body;
  if (!name) throw new Error('Nama menu wajib');
  db.prepare('INSERT INTO fnb_items(name,category,cost,price,stock) VALUES(?,?,?,?,?)').run(name, category, cost, price, stock);
}));
app.post('/api/fnb/:id/stock', wrap(req => db.prepare('UPDATE fnb_items SET stock=stock+? WHERE id=?').run(+req.body.add, +req.params.id)));
app.delete('/api/fnb/:id', wrap(req => db.prepare('DELETE FROM fnb_items WHERE id=?').run(+req.params.id)));

app.get('/api/members', wrap(() => db.prepare('SELECT * FROM members ORDER BY name').all()));
app.post('/api/members', wrap(req => db.prepare('INSERT INTO members(name,phone) VALUES(?,?)').run(req.body.name, req.body.phone || '')));
app.post('/api/members/:id/topup', wrap(req => {
  const amt = parseInt(req.body.amount, 10);
  if (!(amt > 0)) throw new Error('Nominal tidak valid');
  db.transaction(() => {
    db.prepare('UPDATE members SET balance=balance+? WHERE id=?').run(amt, +req.params.id);
    db.prepare('INSERT INTO member_log(ts,member_id,type,amount,note) VALUES(?,?,?,?,?)').run(Date.now(), +req.params.id, 'TOPUP', amt, '');
  })();
}));
app.get('/api/member-log', wrap(() => db.prepare('SELECT l.*, m.name FROM member_log l JOIN members m ON m.id=l.member_id ORDER BY l.id DESC LIMIT 100').all()));

app.get('/api/report', wrap(req => {
  const from = req.query.from ? new Date(req.query.from).getTime() : new Date().setHours(0, 0, 0, 0);
  const to = req.query.to ? new Date(req.query.to).getTime() : Date.now() + 1;
  const rows = db.prepare(`SELECT s.*, u.name AS unit FROM sessions s JOIN units u ON u.id=s.unit_id
    WHERE s.status='closed' AND s.closed_ts BETWEEN ? AND ? ORDER BY s.closed_ts DESC`).all(from, to);
  const sum = k => rows.reduce((a, r) => a + r[k], 0);
  return { rows, rental: sum('rental_cost'), fnb: sum('fnb_cost'), total: sum('rental_cost') + sum('fnb_cost'), count: rows.length };
}));

app.get('/api/settings', wrap(() => {
  const o = {}; db.prepare('SELECT * FROM settings').all().forEach(r => o[r.key] = r.value);
  o.ips = lanIPs(); o.port = PORT; o.pendingSync = sheets.pending();
  return o;
}));
app.post('/api/settings', wrap(req => {
  for (const [k, v] of Object.entries(req.body)) {
    if (k.startsWith('lay_')) {   // tata letak: hanya kunci dikenal, nilai dibatasi 50-250 %
      if (!LAYOUT_KEYS.includes(k.slice(4))) continue;
      setSetting(k, clampLay(k.slice(4), v));
    } else setSetting(k, v);
  }
  if ('theme' in req.body || Object.keys(req.body).some(k => k.startsWith('lay_'))) for (const id of unitSockets.keys()) pushUnit(id);   // tema/tata letak baru langsung tampil di klien
}));
app.post('/api/sync/flush', async (req, res) => res.json(await sheets.flush()));

// ---------- voucher ----------
app.get('/api/vouchers', wrap(() => vouchers.list()));
app.post('/api/vouchers', wrap(req => ({ codes: vouchers.create({
  minutes: req.body.minutes, count: req.body.count, price: req.body.price,
  expiresDays: req.body.expiresDays, categoryId: req.body.category_id, note: req.body.note || ''
}) })));
app.delete('/api/vouchers/:id', wrap(req => vouchers.remove(+req.params.id)));

// ---------- media klien: gambar layar kunci, video mulai, video penutup ----------
const MEDIA_EXT = { lock: ['.png', '.jpg', '.jpeg', '.webp'], start: ['.mp4', '.webm', '.ogv'], end: ['.mp4', '.webm', '.ogv'] };
function clearMedia(slot) {
  const old = getSetting('media_' + slot);
  if (old) { try { fs.unlinkSync(path.join(mediaDir, path.basename(old))); } catch {} }
  setSetting('media_' + slot, '');
}
app.post('/api/media/:slot', express.raw({ type: () => true, limit: '500mb' }), wrap(req => {
  const slot = req.params.slot;
  if (!MEDIA_EXT[slot]) throw new Error('Slot media tidak dikenal');
  let fname = String(req.get('x-filename') || ''); try { fname = decodeURIComponent(fname); } catch {}
  const ext = path.extname(fname).toLowerCase();
  if (!MEDIA_EXT[slot].includes(ext)) throw new Error('Format harus: ' + MEDIA_EXT[slot].join(', '));
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Error('File kosong');
  clearMedia(slot);
  const name = `${slot}-${Date.now()}${ext}`;
  fs.writeFileSync(path.join(mediaDir, name), req.body);
  setSetting('media_' + slot, name);
  for (const id of unitSockets.keys()) pushUnit(id);   // klien langsung dapat media terbaru
  return { ok: true, file: name };
}));
app.delete('/api/media/:slot', wrap(req => {
  if (!MEDIA_EXT[req.params.slot]) throw new Error('Slot media tidak dikenal');
  clearMedia(req.params.slot);
  for (const id of unitSockets.keys()) pushUnit(id);
}));

// ---------- update APK klien TV (upload sekali, semua TV memperbarui diri) ----------
app.get('/api/apk', wrap(() => {
  const m = apkMeta();
  const tvs = listUnits().filter(u => u.kind !== 'PC');
  return { apk: m, rollout: apkRollout(), tvOnline: tvs.filter(u => u.online).length, tvTotal: tvs.length };
}));
app.post('/api/apk', express.raw({ type: () => true, limit: '300mb' }), wrap(req => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Error('File kosong');
  const info = apkTool.inspectApk(req.body);
  if (info.package !== TV_PACKAGE) throw new Error(`Ini bukan APK klien TV (package ${info.package}, seharusnya ${TV_PACKAGE})`);
  const prev = apkMeta();
  const file = `tv-client-v${info.versionCode}.apk`;
  const tmp = path.join(apkDir, file + '.tmp');
  fs.writeFileSync(tmp, req.body);
  fs.renameSync(tmp, path.join(apkDir, file));
  if (prev && prev.file !== file) { try { fs.unlinkSync(path.join(apkDir, path.basename(prev.file))); } catch {} }
  setSetting('apk_meta', JSON.stringify({ ...info, file, uploadedTs: Date.now() }));
  const rollout = req.get('x-rollout') === '1';
  setSetting('apk_rollout', rollout ? info.versionCode : '');
  pushAllUnits();
  return { ok: true, ...info, rollout, warning: prev && info.versionCode <= prev.versionCode ? 'versionCode tidak lebih besar dari APK sebelumnya; TV yang sudah memasang versi ini tidak akan memperbarui.' : '' };
}));
app.post('/api/apk/rollout', wrap(req => {
  const m = apkMeta();
  if (!m) throw new Error('Belum ada APK yang diunggah');
  setSetting('apk_rollout', req.body.on ? m.versionCode : '');
  pushAllUnits();   // seketika dikirim ke semua TV yang sedang terhubung
  return { ok: true, rollout: !!req.body.on };
}));
app.delete('/api/apk', wrap(() => {
  const m = apkMeta();
  if (m) { try { fs.unlinkSync(path.join(apkDir, path.basename(m.file))); } catch {} }
  setSetting('apk_meta', ''); setSetting('apk_rollout', '');
  pushAllUnits();
}));

// ---------- UDP discovery: klien PC/TV menemukan server tanpa internet ----------
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (msg, rinfo) => {
  if (msg.toString().trim() === 'ALF_DISCOVER') {
    udp.send(Buffer.from(JSON.stringify({ app: 'alf-billing', port: PORT })), rinfo.port, rinfo.address);
  }
});
udp.on('error', e => console.error('UDP discovery error:', e.message));
udp.bind(DISCOVERY_PORT);

sheets.startAutoSync();

server.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log(' RC Game Zone Biling server aktif');
  lanIPs().forEach(ip => console.log(`  Dashboard : http://${ip}:${PORT}`));
  console.log(`  Klien PC/TV konek ke ws://<IP-di-atas>:${PORT}/ws`);
  console.log('==============================================');
});

module.exports = { app, server };
