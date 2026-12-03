'use strict';
// Logika klien PC yang tidak bergantung pada Electron (supaya bisa diuji).
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const { execFile } = require('child_process');

const hashPin = pin => crypto.createHash('sha256').update('rcgz:' + String(pin)).digest('hex');

/** "http://192.168.1.10:3000/" -> { host: '192.168.1.10', port: 3000 } ; host kosong = otomatis */
function parseServerInput(input, fallbackPort) {
  let s = String(input == null ? '' : input).trim();
  s = s.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  if (!s) return { host: '', port: fallbackPort };
  let host = s, port = fallbackPort;
  const m = s.match(/^([^:]+):(\d{1,5})$/);
  if (m) { host = m[1]; port = parseInt(m[2], 10); }
  if (!/^[A-Za-z0-9.\-]+$/.test(host)) throw new Error('IP server tidak valid. Contoh: 192.168.1.10');
  if (!(port >= 1 && port <= 65535)) throw new Error('Port tidak valid (1-65535)');
  return { host, port };
}

function createCore({ dir, defaults = {}, exec = execFile, udpPort = 41234 }) {
  const file = path.join(dir, 'client-settings.json');
  const base = Object.assign({
    unitName: 'PC-01', serverHost: '', serverPort: 3000, adminPin: '1234', warnMinutes: 5, powerNeedsPin: true
  }, defaults);
  let saved = {}, hadFile = false;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); hadFile = true; } catch (e) { /* belum ada / rusak: pakai bawaan */ }
  const s = Object.assign({}, base, saved);
  // Klien lama (sudah punya client-settings.json sebelum fitur ini) dianggap sudah terpasang: tidak ditimpa server.
  s.provisioned = saved.provisioned !== undefined ? !!saved.provisioned : hadFile;

  let adminUntil = 0, bad = 0, lockedUntil = 0;

  function persist() {
    fs.mkdirSync(dir, { recursive: true });
    const out = { unitName: s.unitName, serverHost: s.serverHost, serverPort: s.serverPort,
      warnMinutes: s.warnMinutes, powerNeedsPin: s.powerNeedsPin, provisioned: !!s.provisioned };
    if (s.pinHash) out.pinHash = s.pinHash;
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
  }

  function get() {
    return { unitName: s.unitName, serverHost: s.serverHost, serverPort: s.serverPort,
      warnMinutes: s.warnMinutes, powerNeedsPin: !!s.powerNeedsPin, provisioned: !!s.provisioned };
  }

  // ---------- PIN admin ----------
  function verifyPin(pin) {
    const now = Date.now();
    if (now < lockedUntil) return { ok: false, locked: true, wait: Math.ceil((lockedUntil - now) / 1000) };
    const good = s.pinHash ? hashPin(pin) === s.pinHash : String(pin) === String(s.adminPin);
    if (good) { bad = 0; adminUntil = now + 5 * 60000; return { ok: true }; }
    if (++bad >= 5) { bad = 0; lockedUntil = now + 30000; return { ok: false, locked: true, wait: 30 }; }
    return { ok: false };
  }
  const isAdmin = () => Date.now() < adminUntil;
  function requireAdmin() { if (!isAdmin()) throw new Error('Perlu PIN admin'); }

  function changePin(newPin) {
    requireAdmin();
    newPin = String(newPin == null ? '' : newPin);
    if (newPin.length < 4 || newPin.length > 12) throw new Error('PIN harus 4-12 karakter');
    s.pinHash = hashPin(newPin);
    s.provisioned = true;   // admin memilih PIN sendiri: jangan ditimpa PIN dari server
    persist();
  }

  // ---------- pengaturan ----------
  function update(patch) {
    requireAdmin();
    patch = patch || {};
    if (patch.unitName !== undefined) {
      const n = String(patch.unitName).trim();
      if (!n || n.length > 32) throw new Error('Nama unit wajib diisi (maks 32 karakter)');
      s.unitName = n;
    }
    if (patch.serverHost !== undefined || patch.serverPort !== undefined) {
      const port = patch.serverPort !== undefined && patch.serverPort !== '' ? parseInt(patch.serverPort, 10) : s.serverPort;
      const r = parseServerInput(patch.serverHost !== undefined ? patch.serverHost : s.serverHost, port);
      s.serverHost = r.host; s.serverPort = r.port;
    }
    if (patch.warnMinutes !== undefined) {
      const w = parseInt(patch.warnMinutes, 10);
      if (!(w >= 1 && w <= 60)) throw new Error('Peringatan sisa waktu harus 1-60 menit');
      s.warnMinutes = w;
    }
    if (patch.powerNeedsPin !== undefined) s.powerNeedsPin = !!patch.powerNeedsPin;
    persist();
    return get();
  }

  // ---------- pengaturan awal dari server ----------
  function httpGetJson(host, port, p, timeoutMs) {
    return new Promise(resolve => {
      let done = false;
      const fin = v => { if (!done) { done = true; resolve(v); } };
      const req = http.get({ host, port, path: p, timeout: timeoutMs, agent: false }, res => {
        let body = '';
        res.on('data', d => { body += d; if (body.length > 16384) req.destroy(); });
        res.on('end', () => { try { fin(res.statusCode === 200 ? JSON.parse(body) : null); } catch (e) { fin(null); } });
      });
      req.on('timeout', () => { req.destroy(); fin(null); });
      req.on('error', () => fin(null));
    });
  }

  const isProvisioned = () => !!s.provisioned;

  /**
   * Klien yang baru dipasang mengambil pengaturan awal dari server (waktu peringatan, PIN untuk Restart/Shut Down, PIN admin).
   * Nama unit dan IP server tidak ikut (unik per PC). Hash PIN hanya dikirim server saat mode pemasangan aktif;
   * selama belum diterima, klien tetap "belum terpasang" dan mencoba lagi nanti.
   */
  async function fetchServerDefaults(host, port, opts = {}) {
    if (s.provisioned && !opts.force) return { applied: false, provisioned: true };
    if (opts.force) requireAdmin();   // ambil ulang manual dari menu roda: wajib PIN admin
    const r = await httpGetJson(host, port, '/api/client-config', 3000);
    if (!r || typeof r !== 'object') return { applied: false, provisioned: !!s.provisioned, error: 'Server tidak membalas' };
    const w = parseInt(r.warnMinutes, 10);
    if (w >= 1 && w <= 60) s.warnMinutes = w;
    if (r.powerNeedsPin !== undefined) s.powerNeedsPin = !!r.powerNeedsPin;
    if (typeof r.pinHash === 'string' && /^[0-9a-f]{64}$/.test(r.pinHash)) { s.pinHash = r.pinHash; s.provisioned = true; }
    else if (r.pinConfigured === false) s.provisioned = true;   // server tidak memakai PIN klien: selesai
    persist();
    return { applied: true, provisioned: !!s.provisioned, pinApplied: !!r.pinHash, installOpen: !!r.installOpen, pinConfigured: !!r.pinConfigured };
  }

  // ---------- jaringan ----------
  function httpPing(host, port, timeoutMs) {
    return new Promise(resolve => {
      let done = false;
      const fin = v => { if (!done) { done = true; resolve(v); } };
      const req = http.get({ host, port, path: '/api/ping', timeout: timeoutMs, agent: false }, res => {
        let body = '';
        res.on('data', d => { body += d; if (body.length > 4096) req.destroy(); });
        res.on('end', () => {
          try { const j = JSON.parse(body); fin(j && j.app === 'alf-billing' ? { ok: true } : { ok: false, message: 'Bukan server RC Game Zone Biling' }); }
          catch (e) { fin({ ok: false, message: 'Balasan server tidak dikenal' }); }
        });
      });
      req.on('timeout', () => { req.destroy(); fin({ ok: false, message: 'Tidak ada balasan (timeout) - cek IP dan firewall server' }); });
      req.on('error', e => fin({ ok: false, message: e.code === 'ECONNREFUSED' ? 'Ditolak - server belum jalan atau port salah' : 'Gagal: ' + (e.code || e.message) }));
    });
  }

  async function testServer(host, port) {
    try {
      const r = parseServerInput(host, parseInt(port, 10) || s.serverPort);
      if (!r.host) return { ok: false, message: 'Isi IP server dulu' };
      const res = await httpPing(r.host, r.port, 3000);
      return res.ok ? { ok: true, message: `Terhubung ke server di ${r.host}:${r.port}` } : res;
    } catch (e) { return { ok: false, message: e.message }; }
  }

  function localPrefixes() {
    const set = new Set();
    for (const list of Object.values(os.networkInterfaces()))
      for (const i of list || []) {
        if (i.family !== 'IPv4' || i.internal || i.address.startsWith('169.254.')) continue;
        set.add(i.address.split('.').slice(0, 3).join('.'));
      }
    return [...set];
  }

  /** Cadangan bila UDP broadcast diblokir: cek port server (TCP) di seluruh subnet /24. */
  async function scanSubnet(port, isCancelled = () => false) {
    for (const prefix of localPrefixes()) {
      const hosts = []; for (let n = 1; n <= 254; n++) hosts.push(prefix + '.' + n);
      let found = null, idx = 0;
      const worker = async () => {
        while (!found && !isCancelled()) {
          const h = hosts[idx++]; if (!h) return;
          const r = await httpPing(h, port, 700);
          if (r.ok) found = { host: h, port };
        }
      };
      await Promise.all(Array.from({ length: 64 }, worker));
      if (found) return found;
    }
    return null;
  }

  function discoverUdp(timeoutMs = 2500) {
    return new Promise(resolve => {
      const sock = dgram.createSocket('udp4');
      let finished = false;
      const done = v => { if (finished) return; finished = true; try { sock.close(); } catch (e) {} resolve(v); };
      sock.on('message', (msg, rinfo) => {
        try { const j = JSON.parse(msg.toString()); if (j.app === 'alf-billing') done({ host: rinfo.address, port: j.port }); } catch (e) {}
      });
      sock.on('error', () => done(null));
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch (e) { return done(null); }
        const targets = new Set(['255.255.255.255']);
        for (const list of Object.values(os.networkInterfaces()))
          for (const i of list || []) {
            if (i.family !== 'IPv4' || i.internal) continue;
            const ip = i.address.split('.').map(Number), mk = i.netmask.split('.').map(Number);
            targets.add(ip.map((b, k) => (b | (~mk[k] & 255))).join('.'));
          }
        for (const t of targets) { try { sock.send(Buffer.from('ALF_DISCOVER'), udpPort, t); } catch (e) {} }
      });
      setTimeout(() => done(null), timeoutMs);
    });
  }

  /** IP dari pengaturan jika diisi; jika kosong: UDP lalu scan TCP, diulang sampai ketemu / dibatalkan. */
  async function findServer(onStatus = () => {}, isCancelled = () => false) {
    if (s.serverHost) return { host: s.serverHost, port: s.serverPort, fixed: true };
    while (!isCancelled()) {
      onStatus('Mencari server di jaringan...');
      let f = await discoverUdp();
      if (!f && !isCancelled()) {
        onStatus('Pencarian cepat gagal, memindai jaringan (bisa 10 detik)...');
        f = await scanSubnet(s.serverPort, isCancelled);
      }
      if (f) return { host: f.host, port: f.port, fixed: false };
      if (isCancelled()) return null;
      onStatus('Server belum ditemukan. Klik ikon roda di atas untuk mengisi IP server.');
      await new Promise(r => setTimeout(r, 2000));
    }
    return null;
  }

  // ---------- daya ----------
  function power(action) {
    if (s.powerNeedsPin) requireAdmin();
    const args = action === 'restart' ? ['/r', '/t', '0'] : action === 'shutdown' ? ['/s', '/t', '0'] : null;
    if (!args) throw new Error('Aksi tidak dikenal');
    exec('shutdown', args, () => {});
    return { ok: true };
  }

  return { get, update, verifyPin, isAdmin, requireAdmin, changePin, testServer, scanSubnet,
    discoverUdp, findServer, power, file, isProvisioned, fetchServerDefaults };
}

module.exports = { createCore, parseServerInput, hashPin };
