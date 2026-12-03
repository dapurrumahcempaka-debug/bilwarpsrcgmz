import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { BridgeBilling, BridgeUnitRow } from './billing.ts';
import type { BridgeConfig } from './config.ts';
import type { BridgeDbContext } from './db.ts';
import { createBridgeVouchers } from './vouchers.ts';

interface ClientSocket extends WebSocket {
  isAlive?: boolean;
  role?: 'pc' | 'tv' | 'admin';
  unitUuid?: string;
  unitName?: string;
  appVersion?: { code: number; name: string } | null;
  updateStatus?: string;
  badRedeem?: number;
  lockUntil?: number;
}

const LAYOUT_RANGES: Record<string, [number, number, number]> = {
  title: [50, 250, 100],
  text: [50, 250, 100],
  vfont: [50, 250, 100],
  vwidth: [50, 250, 100],
  vbtn: [50, 250, 100],
  tx: [10, 90, 50],
  ty: [10, 90, 50],
  vx: [10, 90, 50],
  vy: [10, 90, 50],
};

function clampLay(k: string, v: unknown): number {
  const [lo, hi, def] = LAYOUT_RANGES[k];
  const n = parseInt(String(v), 10);
  return Math.min(hi, Math.max(lo, Number.isNaN(n) ? def : n));
}

const hashPin = (pin: string) => crypto.createHash('sha256').update(`rcgz:${String(pin)}`).digest('hex');

export function lanIPs(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

export function createLanServer(cfg: BridgeConfig, ctx: BridgeDbContext, billing: BridgeBilling) {
  const { db, getSetting, setSetting, mediaDir, apkDir } = ctx;
  const vouchers = createBridgeVouchers(ctx, billing);
  const app = express();
  app.use(express.json());

  const unitSockets = new Map<string, ClientSocket>();
  const adminSockets = new Set<ClientSocket>();

  let cloudConnected = false;
  let onUnitChanged: ((unitUuid: string) => void) | null = null;
  let onOutboxAdded: (() => void) | null = null;
  let onScreenFrame: ((unitUuid: string, data: string, w: number, h: number) => void) | null = null;
  let cloudWatchUnitUuid: string | null = null;
  let cloudWatchWidth = 960;

  function verifyLocalPin(pin: string): boolean {
    const a = Buffer.from(String(pin || ''));
    const b = Buffer.from(cfg.localAdminPin);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function layout() {
    const o: Record<string, number> = {};
    for (const k of Object.keys(LAYOUT_RANGES)) {
      o[k] = clampLay(k, getSetting(`lay_${k}`));
    }
    return o;
  }

  function mediaUrls() {
    const f = (k: string) => {
      const n = getSetting(`media_${k}`);
      return n ? `/media/${n}` : '';
    };
    return { lock: f('lock'), start: f('start'), end: f('end') };
  }

  function apkForClients() {
    try {
      const m = JSON.parse(getSetting('apk_meta') || 'null') as {
        file?: string;
        versionCode?: number;
        versionName?: string;
        sha256?: string;
        size?: number;
      } | null;
      if (!m || !m.file) return null;
      if (getSetting('apk_rollout') !== String(m.versionCode)) return null;
      return {
        versionCode: m.versionCode,
        versionName: m.versionName,
        sha256: m.sha256,
        size: m.size,
        url: `/apk/${m.file}`,
      };
    } catch {
      return null;
    }
  }

  function unitStateForClient(unitUuid: string) {
    const s = billing.activeSession(unitUuid);
    const media = mediaUrls();
    const theme = getSetting('client_theme') || getSetting('theme') || 'biru';
    const apk = apkForClients();
    const lay = layout();
    if (!s) {
      return {
        locked: true,
        remainingMs: 0,
        paused: false,
        total: 0,
        sessionId: 0,
        sessionUuid: '',
        startedAgoMs: 0,
        media,
        theme,
        apk,
        layout: lay,
        cloudConnected,
      };
    }
    const rem = billing.remainingMs(s);
    return {
      locked: rem <= 0,
      remainingMs: rem,
      paused: Boolean(s.paused),
      total: s.rental_cost + s.fnb_cost,
      sessionId: s.id,
      sessionUuid: s.uuid,
      startedAgoMs: Date.now() - s.start_ts,
      media,
      theme,
      apk,
      layout: lay,
      cloudConnected,
    };
  }

  function pushUnit(unitUuid: string) {
    const ws = unitSockets.get(unitUuid);
    if (ws && ws.readyState === WebSocket.OPEN) {
      const u = db.prepare<{ name: string }>('SELECT name FROM units WHERE uuid = ?').get(unitUuid);
      ws.send(
        JSON.stringify({
          type: 'state',
          unit: u?.name || ws.unitName || '',
          serverTime: Date.now(),
          ...unitStateForClient(unitUuid),
        })
      );
    }
  }

  function pushAllUnits() {
    for (const unitUuid of unitSockets.keys()) {
      pushUnit(unitUuid);
    }
  }

  function listLocalUnits() {
    const now = Date.now();
    const rows = db
      .prepare<BridgeUnitRow & { category: string | null }>(
        `SELECT u.*, c.name AS category
         FROM units u
         LEFT JOIN categories c ON c.uuid = u.category_uuid AND c.deleted_at IS NULL
         WHERE u.deleted_at IS NULL
         ORDER BY u.name ASC`
      )
      .all();

    return rows.map((u) => {
      const s = billing.activeSession(u.uuid);
      const w = unitSockets.get(u.uuid);
      return {
        ...u,
        online: Boolean(w && w.readyState === WebSocket.OPEN),
        session: s ? billing.view(s, now) : null,
        appVersion: w?.appVersion || null,
        updateStatus: w?.updateStatus || '',
      };
    });
  }

  function buildSingleSnapshotUnit(unitUuid: string) {
    const u = db
      .prepare<BridgeUnitRow & { category: string | null }>(
        `SELECT u.*, c.name AS category
         FROM units u
         LEFT JOIN categories c ON c.uuid = u.category_uuid AND c.deleted_at IS NULL
         WHERE u.uuid = ? AND u.deleted_at IS NULL`
      )
      .get(unitUuid);
    if (!u) return null;
    const now = Date.now();
    const s = billing.activeSession(u.uuid);
    const w = unitSockets.get(u.uuid);
    const onlineLan = Boolean(w && w.readyState === WebSocket.OPEN);
    const locked = s ? (s.paused ? true : billing.remainingMs(s, now) <= 0) : true;
    return {
      unitUuid: u.uuid,
      name: u.name,
      kind: u.kind,
      localIp: u.local_ip,
      categoryUuid: u.category_uuid,
      categoryName: u.category || u.kind,
      onlineLan,
      locked,
      appVersion: w?.appVersion || null,
      updateStatus: w?.updateStatus || '',
      lastSeenAt: u.last_client_seen_at || now,
      session: s
        ? {
            sessionUuid: s.uuid,
            memberUuid: s.member_uuid,
            startTs: s.start_ts,
            endTs: s.end_ts,
            remainingMs: billing.remainingMs(s, now),
            paused: Boolean(s.paused),
            totalMinutes: s.total_minutes,
            rentalCost: s.rental_cost,
            fnbCost: s.fnb_cost,
            payMethod: s.pay_method,
            cashier: s.cashier,
            origin: s.origin,
            version: s.version,
          }
        : null,
    };
  }

  function buildSnapshotUnits() {
    const rows = db
      .prepare<{ uuid: string }>('SELECT uuid FROM units WHERE deleted_at IS NULL ORDER BY name ASC')
      .all();
    return rows.map((r) => buildSingleSnapshotUnit(r.uuid)).filter((x): x is NonNullable<typeof x> => x !== null);
  }

  // Static local media & APK cache (strictly confined inside mediaDir & apkDir)
  app.get('/media/:filename', (req, res) => {
    try {
      const target = path.resolve(mediaDir, path.basename(req.params.filename));
      if (!target.startsWith(path.resolve(mediaDir) + path.sep) || !fs.existsSync(target)) {
        res.status(404).end();
        return;
      }
      res.sendFile(target);
    } catch {
      res.status(400).end();
    }
  });

  app.get('/apk/:filename', (req, res) => {
    try {
      const target = path.resolve(apkDir, path.basename(req.params.filename));
      if (!target.startsWith(path.resolve(apkDir) + path.sep) || !fs.existsSync(target)) {
        res.status(404).end();
        return;
      }
      res.sendFile(target);
    } catch {
      res.status(400).end();
    }
  });

  // Public client discovery & polling endpoints (backward-compatible with alf-billing v3.4.0)
  app.get('/api/ping', (_req, res) => {
    const pendingSync =
      db.prepare<{ c: number }>('SELECT COUNT(*) AS c FROM local_sync_queue WHERE synced_at IS NULL').get()?.c ?? 0;
    res.json({
      ok: true,
      app: 'alf-billing',
      mode: 'local-bridge',
      bridgeUuid: ctx.getBridgeUuid(),
      ips: lanIPs(),
      cloudConnected,
      pendingSync,
    });
  });

  app.get('/api/unit-state', (req, res) => {
    try {
      const name = String(req.query.name || '').trim();
      if (!name) throw new Error('name wajib');
      const kind = req.query.kind === 'PC' ? 'PC' : 'TV';
      const device = req.query.device ? String(req.query.device) : undefined;
      const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
      const u = billing.ensureUnit(name, kind, device, ip);
      res.json({ unit: u.name, serverTime: Date.now(), ...unitStateForClient(u.uuid) });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Gagal' });
    }
  });

  app.get('/api/client-config', (_req, res) => {
    const pin = getSetting('client_admin_pin') || '';
    const installOpen = Date.now() < (parseInt(getSetting('client_install_until') || '0', 10) || 0);
    const warn = Math.min(60, Math.max(1, parseInt(getSetting('client_warn_minutes') || '5', 10) || 5));
    const out: Record<string, unknown> = {
      warnMinutes: warn,
      powerNeedsPin: getSetting('client_power_needs_pin') !== '0',
      pinConfigured: Boolean(pin),
      installOpen,
    };
    if (installOpen && pin) out.pinHash = hashPin(pin);
    res.json(out);
  });

  // Local emergency LAN dashboard API (available offline via local IP)
  app.use('/api/local', (req, res, next) => {
    const pin = req.get('x-pin') || '';
    if (!verifyLocalPin(pin)) {
      res.status(401).json({ error: 'PIN kasir lokal salah' });
      return;
    }
    next();
  });

  app.get('/api/local/status', (_req, res) => {
    const pendingSync =
      db.prepare<{ c: number }>('SELECT COUNT(*) AS c FROM local_sync_queue WHERE synced_at IS NULL').get()?.c ?? 0;
    res.json({
      cloudConnected,
      pendingSync,
      bridgeUuid: ctx.getBridgeUuid(),
      units: listLocalUnits(),
      categories: db.prepare('SELECT * FROM categories WHERE deleted_at IS NULL ORDER BY name').all(),
      fnb: db.prepare('SELECT * FROM fnb_items WHERE deleted_at IS NULL ORDER BY category, name').all(),
      members: db.prepare('SELECT * FROM members WHERE deleted_at IS NULL ORDER BY name').all(),
    });
  });

  app.get('/api/local/packages/:catUuid', (req, res) => {
    res.json(
      db
        .prepare('SELECT * FROM packages WHERE category_uuid = ? AND deleted_at IS NULL ORDER BY minutes ASC')
        .all(req.params.catUuid)
    );
  });

  const localUnitAct = (
    routeName: string,
    fn: (unitUuid: string, body: Record<string, unknown>) => unknown
  ) => {
    app.post(`/api/local/units/:unitUuid/${routeName}`, (req, res) => {
      try {
        const result = fn(req.params.unitUuid, (req.body || {}) as Record<string, unknown>);
        pushUnit(req.params.unitUuid);
        onUnitChanged?.(req.params.unitUuid);
        onOutboxAdded?.();
        res.json(result ?? { ok: true });
      } catch (e) {
        res.status(400).json({ error: e instanceof Error ? e.message : 'Gagal' });
      }
    });
  };

  localUnitAct('start', (u, b) =>
    billing.startSession(u, Number(b.minutes || 60), {
      payMethod: String(b.payMethod || 'TUNAI'),
      memberUuid: b.memberUuid ? String(b.memberUuid) : null,
      cashier: 'Kasir Lokal',
      origin: 'lan',
    })
  );
  localUnitAct('extend', (u, b) => billing.extend(u, Number(b.minutes || 30)));
  localUnitAct('pause', (u) => billing.pause(u));
  localUnitAct('resume', (u) => billing.resume(u));
  localUnitAct('item', (u, b) => billing.addItem(u, String(b.itemUuid || ''), Number(b.qty || 1)));
  localUnitAct('stop', (u, b) => billing.stop(u, { payMethod: b.payMethod ? String(b.payMethod) : undefined }));
  localUnitAct('lock', (u) => billing.lockUnit(u));

  // Built-in lightweight emergency local UI for offline LAN cashier
  app.get('/', (_req, res) => {
    res.type('html').send(EMERGENCY_LOCAL_HTML);
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 3 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    if ((req.url || '').startsWith('/ws')) {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: ClientSocket, req) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (m.type === 'hello') {
        if (m.role === 'admin') {
          if (!verifyLocalPin(String(m.pin || ''))) {
            ws.close(4001, 'PIN lokal salah');
            return;
          }
          ws.role = 'admin';
          adminSockets.add(ws);
          return;
        }

        if (!m.unit) return;
        const kind = m.role === 'pc' ? 'PC' : 'TV';
        const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
        const u = billing.ensureUnit(String(m.unit), kind, m.device ? String(m.device) : undefined, ip);
        const old = unitSockets.get(u.uuid);
        if (old && old !== ws) {
          try {
            old.close();
          } catch {
            // ignore
          }
        }
        ws.unitUuid = u.uuid;
        ws.unitName = u.name;
        ws.role = kind === 'PC' ? 'pc' : 'tv';
        if (m.appVersion && typeof m.appVersion === 'object') {
          const av = m.appVersion as { code?: number; name?: string };
          ws.appVersion = { code: Number(av.code || 0), name: String(av.name || '').slice(0, 30) };
        }
        unitSockets.set(u.uuid, ws);

        db.prepare('UPDATE units SET last_client_seen_at = ?, local_ip = COALESCE(NULLIF(?, \'\'), local_ip) WHERE uuid = ?').run(
          Date.now(),
          ip,
          u.uuid
        );

        ws.send(
          JSON.stringify({
            type: 'state',
            unit: u.name,
            unitUuid: u.uuid,
            serverTime: Date.now(),
            ...unitStateForClient(u.uuid),
          })
        );
        onUnitChanged?.(u.uuid);
        return;
      }

      if (m.type === 'client_status' && ws.unitUuid) {
        const now = Date.now();
        const locked = m.locked ? 1 : 0;
        const viewMode = String(m.viewMode || '').slice(0, 32);
        db.prepare(
          'UPDATE units SET client_reported_locked = ?, client_reported_view = ?, last_client_seen_at = ? WHERE uuid = ?'
        ).run(locked, viewMode, now, ws.unitUuid);
        return;
      }

      if (m.type === 'redeem' && ws.unitUuid) {
        const now = Date.now();
        if (ws.lockUntil && now < ws.lockUntil) {
          ws.send(
            JSON.stringify({
              type: 'redeem_result',
              requestId: m.requestId || null,
              ok: false,
              message: 'Terlalu banyak percobaan, tunggu beberapa detik',
            })
          );
          return;
        }
        try {
          const r = vouchers.redeem(ws.unitUuid, String(m.code || ''));
          ws.badRedeem = 0;
          ws.send(
            JSON.stringify({
              type: 'redeem_result',
              requestId: m.requestId || null,
              ok: true,
              message: `Voucher berhasil: ${r.minutes} menit`,
              minutes: r.minutes,
            })
          );
          pushUnit(ws.unitUuid);
          onUnitChanged?.(ws.unitUuid);
          onOutboxAdded?.();
        } catch (err) {
          ws.badRedeem = (ws.badRedeem || 0) + 1;
          if (ws.badRedeem >= 5) {
            ws.lockUntil = now + 30000;
            ws.badRedeem = 0;
          }
          ws.send(
            JSON.stringify({
              type: 'redeem_result',
              requestId: m.requestId || null,
              ok: false,
              message: err instanceof Error ? err.message : 'Gagal',
            })
          );
        }
        return;
      }

      if (m.type === 'update_status' && ws.unitUuid) {
        ws.updateStatus = String(m.status || '').slice(0, 120);
        onUnitChanged?.(ws.unitUuid);
        return;
      }

      if (m.type === 'screen' && ws.unitUuid && ws.role === 'pc' && typeof m.data === 'string') {
        if (m.data.length > 2.5 * 1024 * 1024) return;
        onScreenFrame?.(ws.unitUuid, m.data, Number(m.w || 0), Number(m.h || 0));
      }
    });

    ws.on('close', () => {
      adminSockets.delete(ws);
      if (ws.unitUuid && unitSockets.get(ws.unitUuid) === ws) {
        unitSockets.delete(ws.unitUuid);
        onUnitChanged?.(ws.unitUuid);
      }
    });
  });

  // 1-second local timer loop: auto-close expired voucher sessions + push state to LAN clients & local admin
  setInterval(() => {
    try {
      const closedUnits = billing.closeExpiredVouchers();
      for (const u of closedUnits) {
        pushUnit(u);
        onUnitChanged?.(u);
        onOutboxAdded?.();
      }
    } catch (err) {
      console.error('[LocalBridge] auto-close error:', err);
    }

    pushAllUnits();

    if (adminSockets.size > 0) {
      const pendingSync =
        db.prepare<{ c: number }>('SELECT COUNT(*) AS c FROM local_sync_queue WHERE synced_at IS NULL').get()?.c ?? 0;
      const msg = JSON.stringify({
        type: 'tick',
        cloudConnected,
        pendingSync,
        units: listLocalUnits(),
      });
      for (const a of adminSockets) {
        if (a.readyState === WebSocket.OPEN) a.send(msg);
      }
    }
  }, 1000);

  // Screen watch keepalive when cloud admin is watching a PC unit
  setInterval(() => {
    if (!cloudWatchUnitUuid) return;
    const w = unitSockets.get(cloudWatchUnitUuid);
    if (w && w.readyState === WebSocket.OPEN && w.role === 'pc') {
      w.send(JSON.stringify({ type: 'screen_request', width: cloudWatchWidth }));
    }
  }, 4000);

  // Dead socket cleanup
  setInterval(() => {
    for (const ws of wss.clients as Set<ClientSocket>) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);

  // UDP Discovery (:41234) so PC & TV clients find Local Bridge without internet
  const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udp.on('message', (msg, rinfo) => {
    if (msg.toString().trim() === 'ALF_DISCOVER') {
      const resp = Buffer.from(
        JSON.stringify({
          app: 'alf-billing',
          port: cfg.localPort,
          bridgeUuid: ctx.getBridgeUuid(),
          storeId: cfg.storeId,
        })
      );
      udp.send(resp, rinfo.port, rinfo.address);
    }
  });
  udp.on('error', (err) => console.error('[LocalBridge] UDP discovery error:', err.message));

  function start() {
    udp.bind(cfg.discoveryPort);
    server.listen(cfg.localPort, cfg.localHost, () => {
      console.log(`[LocalBridge] Server LAN aktif di port ${cfg.localPort} (UDP Discovery :${cfg.discoveryPort})`);
      for (const ip of lanIPs()) {
        console.log(`[LocalBridge] Klien PC/TV -> ws://${ip}:${cfg.localPort}/ws | Darurat LAN -> http://${ip}:${cfg.localPort}`);
      }
    });
  }

  return {
    start,
    pushUnit,
    pushAllUnits,
    buildSnapshotUnits,
    buildSingleSnapshotUnit,
    setCloudConnected(v: boolean) {
      cloudConnected = v;
    },
    setWatchTarget(unitUuid: string | null, width = 960) {
      cloudWatchUnitUuid = unitUuid;
      cloudWatchWidth = width;
      if (unitUuid) {
        const w = unitSockets.get(unitUuid);
        if (w && w.readyState === WebSocket.OPEN && w.role === 'pc') {
          w.send(JSON.stringify({ type: 'screen_request', width }));
        }
      }
    },
    setHooks(hooks: {
      onUnitChanged?: (unitUuid: string) => void;
      onOutboxAdded?: () => void;
      onScreenFrame?: (unitUuid: string, data: string, w: number, h: number) => void;
    }) {
      onUnitChanged = hooks.onUnitChanged || null;
      onOutboxAdded = hooks.onOutboxAdded || null;
      onScreenFrame = hooks.onScreenFrame || null;
    },
    applySettingsPatch(patch: Record<string, string>) {
      for (const [k, v] of Object.entries(patch)) {
        if (k.startsWith('lay_') && LAYOUT_RANGES[k.slice(4)]) {
          setSetting(k, clampLay(k.slice(4), v));
        } else {
          setSetting(k, v);
        }
      }
      pushAllUnits();
    },
  };
}

export type LanServer = ReturnType<typeof createLanServer>;

const EMERGENCY_LOCAL_HTML = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Local Bridge - Mode LAN Darurat</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#080d1e;color:#e8ecff;padding:20px}
.top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:18px;padding-bottom:12px;border-bottom:1px solid #24325c}
.pill{padding:6px 12px;border-radius:999px;font-size:12px;background:#141e3d;border:1px solid #2a3b70}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.card{background:#111933;border:1px solid #263566;border-radius:14px;padding:16px}
.time{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;margin:8px 0}
button,input,select{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #2d3e75;background:#1a2549;color:#fff}
button{cursor:pointer;background:#3b82f6;border:0;font-weight:600}
button.r{background:#ef4444}button.w{background:#f59e0b;color:#111}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
</style></head><body>
<div class="top">
  <div><b>RC Game Zone — Local Bridge (Mode LAN)</b><div style="font-size:12px;color:#93a3d1">Berfungsi penuh meski internet terputus</div></div>
  <div style="display:flex;gap:8px;align-items:center"><span class="pill" id="cstatus">Memeriksa...</span><span class="pill" id="qstatus">Antrean: 0</span></div>
</div>
<div id="auth" class="card" style="max-width:340px;margin:40px auto">
  <h3>PIN Kasir Lokal</h3>
  <input id="pin" type="password" placeholder="Masukkan PIN lokal" style="width:100%;box-sizing:border-box;margin-bottom:10px">
  <button onclick="login()" style="width:100%">Masuk Mode LAN</button>
</div>
<div id="main" style="display:none"><div class="grid" id="grid"></div></div>
<script>
let PIN = '';
const fmt = ms => { const s = Math.max(0, Math.floor(ms/1000)); return [Math.floor(s/3600), Math.floor(s%3600/60), s%60].map(v => String(v).padStart(2,'0')).join(':'); };
async function api(p, m='GET', b){
  const r = await fetch('/api/local'+p, {method:m, headers:{'Content-Type':'application/json','x-pin':PIN}, body:b?JSON.stringify(b):undefined});
  if(!r.ok) throw new Error((await r.json().catch(()=>({}))).error || 'Gagal');
  return r.json();
}
async function login(){
  PIN = document.getElementById('pin').value;
  await refresh();
  document.getElementById('auth').style.display='none';
  document.getElementById('main').style.display='block';
  setInterval(refresh, 1000);
}
async function refresh(){
  const d = await api('/status');
  document.getElementById('cstatus').textContent = d.cloudConnected ? 'Cloud: Online' : 'Cloud: Offline (Mode Lokal)';
  document.getElementById('qstatus').textContent = 'Antrean Sync: ' + d.pendingSync;
  document.getElementById('grid').innerHTML = d.units.map(u => {
    const s = u.session;
    return '<div class="card"><b>'+u.name+'</b> <small>('+(u.online?'LAN Online':'LAN Offline')+')</small>'
      + (s ? '<div class="time">'+fmt(s.remainingMs)+(s.paused?' ⏸':'')+'</div><div class="row">'
        + '<button onclick="act(\\''+u.uuid+'\\',\\'extend\\',{minutes:30})">+30m</button>'
        + (s.paused ? '<button onclick="act(\\''+u.uuid+'\\',\\'resume\\',{})">Lanjut</button>' : '<button class="w" onclick="act(\\''+u.uuid+'\\',\\'pause\\',{})">Pause</button>')
        + '<button class="r" onclick="act(\\''+u.uuid+'\\',\\'stop\\',{})">Selesai</button></div>'
      : '<div class="time" style="color:#8b97c4;font-size:18px">Kosong / Terkunci</div><div class="row">'
        + '<button onclick="act(\\''+u.uuid+'\\',\\'start\\',{minutes:60})">Mulai 60m</button>'
        + '<button onclick="act(\\''+u.uuid+'\\',\\'start\\',{minutes:30})">30m</button></div>')
      + '</div>';
  }).join('');
}
async function act(uuid, a, body){ await api('/units/'+uuid+'/'+a, 'POST', body); await refresh(); }
</script></body></html>`;
