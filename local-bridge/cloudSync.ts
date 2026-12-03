import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import type { BridgeBilling } from './billing.ts';
import type { BridgeConfig } from './config.ts';
import type { BridgeDbContext } from './db.ts';
import { type LanServer, lanIPs } from './lanServer.ts';

interface OutboxRow {
  id: number;
  event_uuid: string;
  command_id: string | null;
  entity_type: string;
  action: string;
  payload: string;
  occurred_at: number;
  retry_count: number;
}

interface CloudCommand {
  command_id: string;
  unitUuid: string | null;
  action: string;
  payload: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

export function createCloudSync(
  cfg: BridgeConfig,
  ctx: BridgeDbContext,
  billing: BridgeBilling,
  lan: LanServer
) {
  const { db, getMeta, setMeta, setSetting, mediaDir, apkDir } = ctx;

  let ws: WebSocket | null = null;
  let reconnectDelay = 1000;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let pingTimer: NodeJS.Timeout | null = null;
  let flushing = false;
  let stopped = false;

  const isConfigured = () => Boolean(cfg.onlineServerUrl && cfg.storeId && cfg.bridgeToken);

  function toWsUrl(baseHttpUrl: string): string {
    const clean = baseHttpUrl.replace(/\/+$/, '');
    if (clean.startsWith('https://')) return `${clean.replace(/^https:\/\//, 'wss://')}/ws/bridge`;
    if (clean.startsWith('http://')) return `${clean.replace(/^http:\/\//, 'ws://')}/ws/bridge`;
    return `wss://${clean}/ws/bridge`;
  }

  function applyMasterDelta(delta: Record<string, unknown>) {
    const now = Date.now();
    const tx = db.transaction(() => {
      const cats = Array.isArray(delta.categories) ? (delta.categories as Array<Record<string, unknown>>) : [];
      for (const c of cats) {
        db.prepare(
          `INSERT INTO categories (uuid, name, updated_at, deleted_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
        ).run(String(c.uuid), String(c.name), Number(c.updated_at || now), c.deleted_at ? Number(c.deleted_at) : null);
      }

      const pkgs = Array.isArray(delta.packages) ? (delta.packages as Array<Record<string, unknown>>) : [];
      for (const p of pkgs) {
        db.prepare(
          `INSERT INTO packages (uuid, category_uuid, minutes, price, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET category_uuid = excluded.category_uuid, minutes = excluded.minutes, price = excluded.price, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
        ).run(
          String(p.uuid),
          String(p.category_uuid),
          Number(p.minutes),
          Number(p.price),
          Number(p.updated_at || now),
          p.deleted_at ? Number(p.deleted_at) : null
        );
      }

      const promos = Array.isArray(delta.promos) ? (delta.promos as Array<Record<string, unknown>>) : [];
      for (const pr of promos) {
        db.prepare(
          `INSERT INTO promos (uuid, min_minutes, bonus_minutes, category_uuid, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET min_minutes = excluded.min_minutes, bonus_minutes = excluded.bonus_minutes, category_uuid = excluded.category_uuid, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
        ).run(
          String(pr.uuid),
          Number(pr.min_minutes),
          Number(pr.bonus_minutes),
          pr.category_uuid ? String(pr.category_uuid) : null,
          Number(pr.updated_at || now),
          pr.deleted_at ? Number(pr.deleted_at) : null
        );
      }

      const fnbs = Array.isArray(delta.fnbItems) ? (delta.fnbItems as Array<Record<string, unknown>>) : [];
      for (const f of fnbs) {
        db.prepare(
          `INSERT INTO fnb_items (uuid, name, category, cost, price, stock, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, category = excluded.category, cost = excluded.cost, price = excluded.price, stock = excluded.stock, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
        ).run(
          String(f.uuid),
          String(f.name),
          String(f.category || 'Makanan'),
          Number(f.cost || 0),
          Number(f.price || 0),
          Number(f.stock || 0),
          Number(f.updated_at || now),
          f.deleted_at ? Number(f.deleted_at) : null
        );
      }

      const members = Array.isArray(delta.members) ? (delta.members as Array<Record<string, unknown>>) : [];
      for (const m of members) {
        db.prepare(
          `INSERT INTO members (uuid, name, phone, balance, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, phone = excluded.phone, balance = excluded.balance, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
        ).run(
          String(m.uuid),
          String(m.name),
          String(m.phone || ''),
          Number(m.balance || 0),
          Number(m.updated_at || now),
          m.deleted_at ? Number(m.deleted_at) : null
        );
      }

      const vouchers = Array.isArray(delta.vouchers) ? (delta.vouchers as Array<Record<string, unknown>>) : [];
      for (const v of vouchers) {
        db.prepare(
          `INSERT INTO vouchers (uuid, code, minutes, price, category_uuid, created_ts, expires_ts, used_ts, used_unit_uuid, used_unit_name, note, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET
             minutes = excluded.minutes,
             price = excluded.price,
             category_uuid = excluded.category_uuid,
             expires_ts = excluded.expires_ts,
             used_ts = COALESCE(vouchers.used_ts, excluded.used_ts),
             used_unit_uuid = COALESCE(vouchers.used_unit_uuid, excluded.used_unit_uuid),
             used_unit_name = COALESCE(vouchers.used_unit_name, excluded.used_unit_name),
             note = excluded.note,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at`
        ).run(
          String(v.uuid),
          String(v.code),
          Number(v.minutes),
          Number(v.price || 0),
          v.category_uuid ? String(v.category_uuid) : null,
          Number(v.created_ts || now),
          v.expires_ts ? Number(v.expires_ts) : null,
          v.used_ts ? Number(v.used_ts) : null,
          v.used_unit_uuid ? String(v.used_unit_uuid) : null,
          v.used_unit_name ? String(v.used_unit_name) : null,
          String(v.note || ''),
          Number(v.updated_at || now),
          v.deleted_at ? Number(v.deleted_at) : null
        );
      }

      const units = Array.isArray(delta.units) ? (delta.units as Array<Record<string, unknown>>) : [];
      for (const u of units) {
        db.prepare(
          `INSERT INTO units (uuid, name, kind, local_ip, category_uuid, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET
             name = excluded.name,
             kind = excluded.kind,
             local_ip = COALESCE(NULLIF(excluded.local_ip, ''), units.local_ip),
             category_uuid = excluded.category_uuid,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at`
        ).run(
          String(u.uuid),
          String(u.name),
          String(u.kind || 'TV'),
          String(u.local_ip || ''),
          u.category_uuid ? String(u.category_uuid) : null,
          Number(u.updated_at || now),
          u.deleted_at ? Number(u.deleted_at) : null
        );
      }

      if (delta.settings && typeof delta.settings === 'object') {
        for (const [k, v] of Object.entries(delta.settings as Record<string, string>)) {
          setSetting(k, v);
        }
      }

      if (delta.serverTime) {
        setMeta('last_master_sync_at', String(delta.serverTime));
      }
    });

    tx();
    lan.pushAllUnits();

    // Background cache download for media & APK files
    void syncAssetsFromCloud(delta);
  }

  async function downloadProtectedAsset(remotePath: string, destDir: string, expectedSha256?: string) {
    if (!remotePath || !cfg.onlineServerUrl) return;
    const fileName = path.basename(remotePath);
    const dest = path.resolve(destDir, fileName);
    if (!dest.startsWith(path.resolve(destDir) + path.sep)) return;
    if (fs.existsSync(dest)) return;

    const url = `${cfg.onlineServerUrl}${remotePath}`;
    const res = await fetch(url, {
      headers: {
        'X-Store-Id': cfg.storeId,
        Authorization: `Bearer ${cfg.bridgeToken}`,
      },
    });
    if (!res.ok) return;
    const buf = Buffer.from(await res.arrayBuffer());
    if (expectedSha256) {
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual !== expectedSha256.toLowerCase()) return;
    }
    const tmp = `${dest}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    lan.pushAllUnits();
  }

  async function syncAssetsFromCloud(delta: Record<string, unknown>) {
    try {
      const media = (delta.media || {}) as Record<string, string>;
      for (const slot of ['lock', 'start', 'end', 'logo']) {
        if (media[slot]) {
          await downloadProtectedAsset(media[slot], mediaDir);
        }
      }
      const apk = delta.apk as { downloadPath?: string; sha256?: string } | null | undefined;
      if (apk?.downloadPath) {
        await downloadProtectedAsset(apk.downloadPath, apkDir, apk.sha256);
      }
    } catch (err) {
      console.warn('[LocalBridge] Asset cache download warning:', err instanceof Error ? err.message : err);
    }
  }

  function executeCloudCommand(cmd: CloudCommand) {
    const existing = db
      .prepare<{ status: string; reason: string }>(
        'SELECT status, reason FROM applied_commands WHERE command_id = ?'
      )
      .get(cmd.command_id);

    if (existing) {
      sendCommandAck(
        cmd.command_id,
        existing.status === 'rejected' ? 'rejected' : 'acked',
        existing.reason,
        cmd.unitUuid ? lan.buildSingleSnapshotUnit(cmd.unitUuid) : null
      );
      return;
    }

    if (cmd.expiresAt && Date.now() > cmd.expiresAt) {
      db.prepare(
        'INSERT INTO applied_commands (command_id, action, status, reason, applied_at) VALUES (?, ?, ?, ?, ?)'
      ).run(cmd.command_id, cmd.action, 'rejected', 'COMMAND_EXPIRED', Date.now());
      sendCommandAck(cmd.command_id, 'rejected', 'COMMAND_EXPIRED', null);
      return;
    }

    const p = cmd.payload || {};
    const unitUuid = cmd.unitUuid;

    try {
      switch (cmd.action) {
        case 'START_SESSION': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (billing.activeSession(unitUuid)) {
            throw new Error('UNIT_BUSY_IN_LAN');
          }
          billing.startSession(unitUuid, Number(p.minutes || 60), {
            memberUuid: p.memberUuid ? String(p.memberUuid) : null,
            payMethod: String(p.payMethod || 'TUNAI'),
            cashier: String(p.cashier || 'Cloud Admin'),
            origin: 'cloud',
            commandId: cmd.command_id,
          });
          break;
        }
        case 'EXTEND_SESSION': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (!billing.activeSession(unitUuid)) throw new Error('NO_ACTIVE_SESSION_IN_LAN');
          billing.extend(unitUuid, Number(p.minutes || 30), { commandId: cmd.command_id });
          break;
        }
        case 'PAUSE_SESSION': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (!billing.activeSession(unitUuid)) throw new Error('NO_ACTIVE_SESSION_IN_LAN');
          billing.pause(unitUuid, cmd.command_id);
          break;
        }
        case 'RESUME_SESSION': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (!billing.activeSession(unitUuid)) throw new Error('NO_ACTIVE_SESSION_IN_LAN');
          billing.resume(unitUuid, cmd.command_id);
          break;
        }
        case 'ADD_ITEM': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (!billing.activeSession(unitUuid)) throw new Error('NO_ACTIVE_SESSION_IN_LAN');
          billing.addItem(unitUuid, String(p.itemUuid || ''), Number(p.qty || 1), cmd.command_id);
          break;
        }
        case 'STOP_SESSION': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          if (!billing.activeSession(unitUuid)) throw new Error('NO_ACTIVE_SESSION_IN_LAN');
          billing.stop(unitUuid, {
            payMethod: p.payMethod ? String(p.payMethod) : undefined,
            commandId: cmd.command_id,
          });
          break;
        }
        case 'LOCK_UNIT': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          billing.lockUnit(unitUuid, cmd.command_id);
          break;
        }
        case 'UNLOCK_UNIT': {
          if (!unitUuid) throw new Error('unitUuid wajib');
          billing.unlockUnit(unitUuid, Number(p.minutes || 15), cmd.command_id);
          break;
        }
        default:
          throw new Error(`Aksi tidak dikenal: ${cmd.action}`);
      }

      db.prepare(
        'INSERT INTO applied_commands (command_id, action, status, reason, applied_at) VALUES (?, ?, ?, ?, ?)'
      ).run(cmd.command_id, cmd.action, 'acked', '', Date.now());

      if (unitUuid) lan.pushUnit(unitUuid);
      sendCommandAck(
        cmd.command_id,
        'acked',
        '',
        unitUuid ? lan.buildSingleSnapshotUnit(unitUuid) : null
      );
      flushOutboxViaWs();
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'COMMAND_FAILED';
      db.prepare(
        'INSERT INTO applied_commands (command_id, action, status, reason, applied_at) VALUES (?, ?, ?, ?, ?)'
      ).run(cmd.command_id, cmd.action, 'rejected', reason, Date.now());

      sendCommandAck(
        cmd.command_id,
        'rejected',
        reason,
        unitUuid ? lan.buildSingleSnapshotUnit(unitUuid) : null
      );
    }
  }

  function sendCommandAck(
    commandId: string,
    status: 'acked' | 'rejected',
    reason: string,
    unitState: unknown
  ) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'command:ack',
          command_id: commandId,
          status,
          reason,
          unitState,
        })
      );
      return;
    }
    if (!isConfigured()) return;
    void fetch(`${cfg.onlineServerUrl}/api/bridge/ack-command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Store-Id': cfg.storeId,
        Authorization: `Bearer ${cfg.bridgeToken}`,
      },
      body: JSON.stringify({ command_id: commandId, status, reason, unitState }),
    }).catch(() => {});
  }

  function markEventsAcked(eventUuids: string[]) {
    if (!eventUuids.length) return;
    const now = Date.now();
    const stmt = db.prepare('UPDATE local_sync_queue SET synced_at = ? WHERE event_uuid = ? AND synced_at IS NULL');
    const tx = db.transaction(() => {
      for (const uuid of eventUuids) stmt.run(now, uuid);
    });
    tx();
  }

  function getUnsyncedBatch(limit = 50): OutboxRow[] {
    return db
      .prepare<OutboxRow>(
        'SELECT * FROM local_sync_queue WHERE synced_at IS NULL ORDER BY id ASC LIMIT ?'
      )
      .all(limit);
  }

  function flushOutboxViaWs() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const rows = getUnsyncedBatch(50);
    if (!rows.length) return;

    ws.send(
      JSON.stringify({
        type: 'event:push',
        events: rows.map((r) => ({
          event_uuid: r.event_uuid,
          command_id: r.command_id,
          entity_type: r.entity_type,
          action: r.action,
          occurred_at: r.occurred_at,
          payload: (() => {
            try {
              return JSON.parse(r.payload);
            } catch {
              return {};
            }
          })(),
        })),
      })
    );
  }

  async function httpSyncFallback() {
    if (!isConfigured() || flushing) return;
    flushing = true;
    try {
      const rows = getUnsyncedBatch(50);
      const res = await fetch(`${cfg.onlineServerUrl}/api/bridge/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': cfg.storeId,
          Authorization: `Bearer ${cfg.bridgeToken}`,
        },
        body: JSON.stringify({
          bridgeUuid: ctx.getBridgeUuid(),
          name: cfg.bridgeName,
          localIps: lanIPs(),
          localPort: cfg.localPort,
          appVersion: '4.0.0',
          lastMasterSyncAt: Number(getMeta('last_master_sync_at') || 0),
          events: rows.map((r) => ({
            event_uuid: r.event_uuid,
            command_id: r.command_id,
            entity_type: r.entity_type,
            action: r.action,
            occurred_at: r.occurred_at,
            payload: JSON.parse(r.payload),
          })),
          snapshot: {
            sentAt: Date.now(),
            units: lan.buildSnapshotUnits(),
          },
        }),
      });
      if (!res.ok) return;
      const body = (await res.json()) as {
        ackedEventUuids?: string[];
        pendingCommands?: CloudCommand[];
        masterDelta?: Record<string, unknown>;
      };
      if (Array.isArray(body.ackedEventUuids)) markEventsAcked(body.ackedEventUuids);
      if (body.masterDelta) applyMasterDelta(body.masterDelta);
      if (Array.isArray(body.pendingCommands)) {
        for (const cmd of body.pendingCommands) executeCloudCommand(cmd);
      }
    } catch {
      // Offline — silently retry on next interval
    } finally {
      flushing = false;
    }
  }

  function connectWs() {
    if (stopped || !isConfigured()) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const wsUrl = toWsUrl(cfg.onlineServerUrl);
    console.log(`[LocalBridge] Menghubungkan ke Server Online: ${wsUrl}`);

    const sock = new WebSocket(wsUrl, {
      headers: {
        'X-Store-Id': cfg.storeId,
        Authorization: `Bearer ${cfg.bridgeToken}`,
      },
    });
    ws = sock;

    sock.on('open', () => {
      reconnectDelay = 1000;
      lan.setCloudConnected(true);
      console.log('[LocalBridge] Terhubung ke Server Online (WSS)');

      sock.send(
        JSON.stringify({
          type: 'bridge:hello',
          storeId: cfg.storeId,
          bridgeToken: cfg.bridgeToken,
          bridgeUuid: ctx.getBridgeUuid(),
          name: cfg.bridgeName,
          localIps: lanIPs(),
          localPort: cfg.localPort,
          version: '4.0.0',
          lastMasterSyncAt: Number(getMeta('last_master_sync_at') || 0),
        })
      );

      // Push LAN-Authoritative snapshot immediately on reconnect, then flush queued events
      sock.send(
        JSON.stringify({
          type: 'bridge:state_snapshot',
          sentAt: Date.now(),
          units: lan.buildSnapshotUnits(),
        })
      );
      flushOutboxViaWs();
    });

    sock.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'event:ack' && Array.isArray(msg.ackedEventUuids)) {
        markEventsAcked(msg.ackedEventUuids.map(String));
        if (getUnsyncedBatch(1).length > 0) flushOutboxViaWs();
        return;
      }

      if (msg.type === 'command:dispatch') {
        executeCloudCommand(msg as unknown as CloudCommand);
        return;
      }

      if (msg.type === 'master:delta') {
        applyMasterDelta(msg);
        return;
      }

      if (msg.type === 'screen:watch') {
        lan.setWatchTarget(msg.unitUuid ? String(msg.unitUuid) : null, Number(msg.width || 960));
        return;
      }

      if (msg.type === 'screen:unwatch') {
        lan.setWatchTarget(null);
      }
    });

    sock.on('close', () => {
      if (ws === sock) ws = null;
      lan.setCloudConnected(false);
      if (stopped) return;
      const jitter = Math.floor(Math.random() * 500);
      console.warn(`[LocalBridge] Koneksi ke Server Online terputus. Reconnect dalam ${Math.round((reconnectDelay + jitter) / 1000)}d...`);
      reconnectTimer = setTimeout(connectWs, reconnectDelay + jitter);
      reconnectDelay = Math.min(30000, reconnectDelay * 2);
    });

    sock.on('error', (err) => {
      console.warn('[LocalBridge] WSS error:', err.message);
      try {
        sock.close();
      } catch {
        // ignore
      }
    });
  }

  function start() {
    lan.setHooks({
      onUnitChanged(unitUuid) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          const snap = lan.buildSingleSnapshotUnit(unitUuid);
          if (snap) {
            ws.send(JSON.stringify({ type: 'unit:telemetry', ts: Date.now(), units: [snap] }));
          }
        }
      },
      onOutboxAdded() {
        flushOutboxViaWs();
      },
      onScreenFrame(unitUuid, data, w, h) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'screen:frame', unitUuid, data, w, h }));
        }
      },
    });

    if (!isConfigured()) {
      console.warn(
        '[LocalBridge] ONLINE_SERVER_URL / BRIDGE_STORE_ID / BRIDGE_TOKEN belum diisi. Berjalan dalam mode LAN murni hingga dikonfigurasi.'
      );
      return;
    }

    connectWs();

    // Heartbeat & periodic outbox / HTTP fallback sync
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'bridge:ping', ts: Date.now() }));
        if (getUnsyncedBatch(1).length > 0) flushOutboxViaWs();
      } else {
        void httpSyncFallback();
      }
    }, 15000);
  }

  function stop() {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (pingTimer) clearInterval(pingTimer);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  }

  return { start, stop, flushOutboxViaWs, httpSyncFallback };
}
