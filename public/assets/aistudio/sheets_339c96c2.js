// Antrean sinkron Google Sheets. Semua transaksi disimpan lokal dulu (SQLite),
// lalu dikirim ke Apps Script Web App saat internet tersedia.
const { db, getSetting } = require('./db');

function enqueue(payload) {
  db.prepare('INSERT INTO sync_queue(created_ts,payload) VALUES(?,?)').run(Date.now(), JSON.stringify(payload));
}

let flushing = false;
async function flush() {
  if (flushing) return { ok: false, reason: 'busy' };
  const url = getSetting('sheets_url');
  if (!url) return { ok: false, reason: 'URL Google Sheets belum diisi' };
  const rows = db.prepare('SELECT id,payload FROM sync_queue WHERE sent=0 ORDER BY id LIMIT 50').all();
  if (!rows.length) return { ok: true, sent: 0 };
  flushing = true;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // text/plain agar lolos CORS/redirect Apps Script
      body: JSON.stringify({ secret: getSetting('sheets_secret'), rows: rows.map(r => JSON.parse(r.payload)) }),
      signal: ctrl.signal,
      redirect: 'follow'
    });
    clearTimeout(t);
    const txt = await res.text();
    let json = {};
    try { json = JSON.parse(txt); } catch (_) {}
    if (!res.ok || json.ok === false) return { ok: false, reason: json.error || ('HTTP ' + res.status) };
    const mark = db.prepare('UPDATE sync_queue SET sent=1 WHERE id=?');
    db.transaction(() => rows.forEach(r => mark.run(r.id)))();
    return { ok: true, sent: rows.length };
  } catch (e) {
    return { ok: false, reason: 'offline / ' + e.message };
  } finally {
    flushing = false;
  }
}

function pending() {
  return db.prepare('SELECT COUNT(*) c FROM sync_queue WHERE sent=0').get().c;
}

function startAutoSync(intervalMs = 30000) {
  setInterval(() => { if (pending()) flush().catch(() => {}); }, intervalMs);
}

module.exports = { enqueue, flush, pending, startAutoSync };
