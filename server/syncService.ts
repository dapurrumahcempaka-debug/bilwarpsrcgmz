import crypto from 'node:crypto';
import { db, getAllStoreSettings, getStoreSetting } from './db.ts';
import type {
  BridgeSnapshotUnit,
  BridgeSyncEvent,
  CommandAction,
  CommandRow,
  SessionRow,
  UnitRow,
} from './types.ts';

function ensureCategoryUuid(storeId: number, categoryName?: string | null): string | null {
  if (!categoryName) return null;
  const row = db
    .prepare<{ uuid: string }>(
      'SELECT uuid FROM categories WHERE store_id = ? AND name = ? AND deleted_at IS NULL'
    )
    .get(storeId, categoryName);
  return row ? row.uuid : null;
}

export function listStoreUnitsWithState(storeId: number) {
  const now = Date.now();
  const units = db
    .prepare<UnitRow>(
      `SELECT u.*, c.name AS category_name
       FROM units u
       LEFT JOIN categories c ON c.uuid = u.category_uuid AND c.deleted_at IS NULL
       WHERE u.store_id = ? AND u.deleted_at IS NULL
       ORDER BY u.name ASC`
    )
    .all(storeId);

  const activeSessions = db
    .prepare<SessionRow>(
      `SELECT * FROM sessions WHERE store_id = ? AND status = 'active'`
    )
    .all(storeId);

  const sessionByUnit = new Map<string, SessionRow>();
  for (const s of activeSessions) {
    sessionByUnit.set(s.unit_uuid, s);
  }

  return units.map((u) => {
    const s = sessionByUnit.get(u.uuid);
    const remainingMs = s
      ? s.paused
        ? Math.max(0, s.remaining_ms ?? 0)
        : Math.max(0, s.end_ts - now)
      : 0;
    return {
      uuid: u.uuid,
      name: u.name,
      kind: u.kind,
      localIp: u.local_ip,
      categoryUuid: u.category_uuid,
      category: u.category_name || u.kind,
      onlineLan: Boolean(u.online_lan),
      locked: Boolean(u.is_locked),
      appVersion: u.app_version_code
        ? { code: u.app_version_code, name: u.app_version_name || String(u.app_version_code) }
        : null,
      updateStatus: u.update_status || '',
      lastSeenAt: u.last_client_seen_at,
      session: s
        ? {
            sessionUuid: s.uuid,
            unitUuid: s.unit_uuid,
            unitName: u.name,
            memberUuid: s.member_uuid,
            start: s.start_ts,
            end: s.end_ts,
            paused: Boolean(s.paused),
            remainingMs,
            totalMinutes: s.total_minutes,
            rental: s.rental_cost,
            fnb: s.fnb_cost,
            total: s.rental_cost + s.fnb_cost,
            payMethod: s.pay_method || 'TUNAI',
            origin: s.origin,
            version: s.version,
          }
        : null,
    };
  });
}

export function getStoreBridgeSummary(storeId: number) {
  const bridges = db
    .prepare<{
      bridge_uuid: string;
      name: string;
      local_ips: string;
      local_port: number;
      app_version: string;
      status: string;
      last_heartbeat_at: number;
      last_sync_at: number;
    }>('SELECT bridge_uuid, name, local_ips, local_port, app_version, status, last_heartbeat_at, last_sync_at FROM bridges WHERE store_id = ?')
    .all(storeId);

  const pendingCmds = db
    .prepare<{ c: number }>(
      "SELECT COUNT(*) AS c FROM command_queue WHERE store_id = ? AND status IN ('pending', 'dispatched') AND expires_at > ?"
    )
    .get(storeId, Date.now());

  return {
    bridgeOnline: bridges.some((b) => b.status === 'online'),
    bridges: bridges.map((b) => ({
      ...b,
      localIps: (() => {
        try {
          return JSON.parse(b.local_ips) as string[];
        } catch {
          return [];
        }
      })(),
    })),
    pendingCommands: pendingCmds?.c ?? 0,
  };
}

export function upsertBridgePresence(
  storeId: number,
  bridgeUuid: string,
  info: {
    name?: string;
    localIps?: string[];
    localPort?: number;
    appVersion?: string;
    status: 'online' | 'offline';
  }
) {
  const now = Date.now();
  const ipsJson = JSON.stringify(info.localIps || []);
  db.prepare(
    `INSERT INTO bridges (store_id, bridge_uuid, name, local_ips, local_port, app_version, status, last_heartbeat_at, last_sync_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(bridge_uuid) DO UPDATE SET
       store_id = excluded.store_id,
       name = COALESCE(NULLIF(excluded.name, ''), bridges.name),
       local_ips = CASE WHEN excluded.local_ips = '[]' THEN bridges.local_ips ELSE excluded.local_ips END,
       local_port = COALESCE(excluded.local_port, bridges.local_port),
       app_version = COALESCE(NULLIF(excluded.app_version, ''), bridges.app_version),
       status = excluded.status,
       last_heartbeat_at = excluded.last_heartbeat_at`
  ).run(
    storeId,
    bridgeUuid,
    info.name || 'Local Bridge',
    ipsJson,
    info.localPort || 3000,
    info.appVersion || '',
    info.status,
    now,
    now
  );
}

export function reconcileSnapshot(
  storeId: number,
  bridgeUuid: string,
  units: BridgeSnapshotUnit[],
  sentAt = Date.now()
) {
  const tx = db.transaction(() => {
    const now = Date.now();
    if (bridgeUuid) {
      db.prepare('UPDATE bridges SET last_sync_at = ?, last_heartbeat_at = ? WHERE bridge_uuid = ? AND store_id = ?').run(
        now,
        now,
        bridgeUuid,
        storeId
      );
    }

    for (const u of units) {
      let existing = u.unitUuid
        ? db.prepare<UnitRow>('SELECT * FROM units WHERE uuid = ? AND store_id = ?').get(u.unitUuid, storeId)
        : undefined;
      if (!existing) {
        existing = db
          .prepare<UnitRow>('SELECT * FROM units WHERE store_id = ? AND name = ?')
          .get(storeId, u.name);
      }

      const unitUuid = existing?.uuid || u.unitUuid || crypto.randomUUID();
      const catUuid =
        u.categoryUuid ||
        existing?.category_uuid ||
        ensureCategoryUuid(storeId, u.categoryName) ||
        ensureCategoryUuid(storeId, u.kind === 'PC' ? 'PC' : 'PS4');

      if (!existing) {
        db.prepare(
          `INSERT INTO units (uuid, store_id, name, kind, local_ip, category_uuid, online_lan, is_locked, app_version_code, app_version_name, update_status, last_client_seen_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          unitUuid,
          storeId,
          u.name,
          u.kind || 'TV',
          u.localIp || '',
          catUuid,
          u.onlineLan ? 1 : 0,
          u.locked ? 1 : 0,
          u.appVersion?.code ?? null,
          u.appVersion?.name ?? null,
          u.updateStatus || '',
          u.lastSeenAt ?? now,
          now
        );
      } else {
        db.prepare(
          `UPDATE units SET
             name = ?,
             kind = ?,
             local_ip = COALESCE(NULLIF(?, ''), local_ip),
             category_uuid = COALESCE(?, category_uuid),
             online_lan = ?,
             is_locked = ?,
             app_version_code = COALESCE(?, app_version_code),
             app_version_name = COALESCE(?, app_version_name),
             update_status = COALESCE(?, update_status),
             last_client_seen_at = ?,
             deleted_at = NULL,
             updated_at = ?
           WHERE uuid = ?`
        ).run(
          u.name,
          u.kind || existing.kind,
          u.localIp || '',
          catUuid,
          u.onlineLan ? 1 : 0,
          u.locked ? 1 : 0,
          u.appVersion?.code ?? null,
          u.appVersion?.name ?? null,
          u.updateStatus ?? null,
          u.lastSeenAt ?? now,
          now,
          unitUuid
        );
      }

      // LAN-Authoritative session reconciliation
      if (u.session && u.session.sessionUuid) {
        const s = u.session;
        // Close any other stale active sessions on this unit first
        db.prepare(
          `UPDATE sessions SET status = 'closed', closed_ts = ?, updated_at = ?
           WHERE store_id = ? AND unit_uuid = ? AND status = 'active' AND uuid != ?`
        ).run(now, now, storeId, unitUuid, s.sessionUuid);

        db.prepare(
          `INSERT INTO sessions (
             uuid, store_id, unit_uuid, member_uuid, start_ts, end_ts, remaining_ms, paused,
             total_minutes, rental_cost, fnb_cost, status, pay_method, cashier, origin, version, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET
             end_ts = excluded.end_ts,
             remaining_ms = excluded.remaining_ms,
             paused = excluded.paused,
             total_minutes = excluded.total_minutes,
             rental_cost = excluded.rental_cost,
             fnb_cost = excluded.fnb_cost,
             pay_method = COALESCE(excluded.pay_method, sessions.pay_method),
             version = MAX(sessions.version, excluded.version),
             updated_at = excluded.updated_at`
        ).run(
          s.sessionUuid,
          storeId,
          unitUuid,
          s.memberUuid || null,
          s.startTs,
          s.endTs,
          s.remainingMs,
          s.paused ? 1 : 0,
          s.totalMinutes,
          s.rentalCost,
          s.fnbCost,
          s.payMethod || 'TUNAI',
          s.cashier || '',
          s.origin || 'lan',
          s.version || 1,
          now
        );
      } else {
        // LAN reports no active session on this unit; close stale active sessions older than 5s
        db.prepare(
          `UPDATE sessions SET status = 'closed', closed_ts = ?, updated_at = ?
           WHERE store_id = ? AND unit_uuid = ? AND status = 'active' AND updated_at < ?`
        ).run(now, now, storeId, unitUuid, sentAt - 5000);
      }
    }
  });

  tx();
}

export function processBridgeEvents(storeId: number, events: BridgeSyncEvent[]): string[] {
  if (!events.length) return [];

  const acked: string[] = [];
  const tx = db.transaction(() => {
    const now = Date.now();
    const checkDup = db.prepare<{ event_uuid: string }>(
      'SELECT event_uuid FROM processed_events WHERE event_uuid = ?'
    );
    const markProc = db.prepare(
      'INSERT INTO processed_events (event_uuid, store_id, event_type, received_at) VALUES (?, ?, ?, ?)'
    );

    for (const ev of events) {
      if (!ev || !ev.event_uuid) continue;
      if (checkDup.get(ev.event_uuid)) {
        acked.push(ev.event_uuid);
        continue;
      }

      const p = ev.payload || {};
      switch (ev.action) {
        case 'SESSION_STARTED': {
          const sessionUuid = String(p.sessionUuid || '');
          const unitUuid = String(p.unitUuid || '');
          if (sessionUuid && unitUuid) {
            db.prepare(
              `INSERT INTO sessions (
                 uuid, store_id, unit_uuid, member_uuid, start_ts, end_ts, remaining_ms, paused,
                 total_minutes, rental_cost, fnb_cost, status, pay_method, cashier, origin, version, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'active', ?, ?, ?, 1, ?)
               ON CONFLICT(uuid) DO NOTHING`
            ).run(
              sessionUuid,
              storeId,
              unitUuid,
              p.memberUuid ? String(p.memberUuid) : null,
              Number(p.startTs || ev.occurred_at),
              Number(p.endTs || ev.occurred_at),
              Number(p.remainingMs || 0),
              Number(p.totalMinutes || 0),
              Number(p.rentalCost || 0),
              String(p.payMethod || 'TUNAI'),
              String(p.cashier || ''),
              String(p.origin || 'lan'),
              now
            );

            db.prepare('UPDATE units SET is_locked = 0, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
              now,
              unitUuid,
              storeId
            );

            if (p.payMethod === 'MEMBER' && p.memberUuid && Number(p.rentalCost || 0) > 0) {
              const cost = Number(p.rentalCost);
              const memberUuid = String(p.memberUuid);
              db.prepare('UPDATE members SET balance = MAX(0, balance - ?), updated_at = ? WHERE uuid = ? AND store_id = ?').run(
                cost,
                now,
                memberUuid,
                storeId
              );
              db.prepare(
                `INSERT OR IGNORE INTO member_log (uuid, store_id, ts, member_uuid, type, amount, note, event_uuid)
                 VALUES (?, ?, ?, ?, 'PAKAI', ?, ?, ?)`
              ).run(
                crypto.randomUUID(),
                storeId,
                ev.occurred_at,
                memberUuid,
                cost,
                String(p.note || 'Rental'),
                ev.event_uuid
              );
            }
          }
          break;
        }

        case 'SESSION_EXTENDED': {
          const sessionUuid = String(p.sessionUuid || '');
          if (sessionUuid) {
            db.prepare(
              `UPDATE sessions SET
                 end_ts = ?,
                 remaining_ms = ?,
                 total_minutes = ?,
                 rental_cost = ?,
                 version = version + 1,
                 updated_at = ?
               WHERE uuid = ? AND store_id = ?`
            ).run(
              Number(p.endTs || now),
              Number(p.remainingMs || 0),
              Number(p.totalMinutes || 0),
              Number(p.rentalCost || 0),
              now,
              sessionUuid,
              storeId
            );
          }
          break;
        }

        case 'SESSION_PAUSED':
        case 'SESSION_RESUMED': {
          const sessionUuid = String(p.sessionUuid || '');
          if (sessionUuid) {
            db.prepare(
              `UPDATE sessions SET
                 paused = ?,
                 remaining_ms = ?,
                 end_ts = ?,
                 version = version + 1,
                 updated_at = ?
               WHERE uuid = ? AND store_id = ?`
            ).run(
              ev.action === 'SESSION_PAUSED' ? 1 : 0,
              Number(p.remainingMs || 0),
              Number(p.endTs || now),
              now,
              sessionUuid,
              storeId
            );
          }
          break;
        }

        case 'SESSION_ITEM_ADDED': {
          const sessionUuid = String(p.sessionUuid || '');
          const itemUuid = String(p.itemUuid || '');
          const qty = Number(p.qty || 1);
          const price = Number(p.price || 0);
          const cost = Number(p.cost || 0);
          const name = String(p.name || 'Item');
          if (sessionUuid && itemUuid) {
            db.prepare(
              `INSERT OR IGNORE INTO session_items (uuid, store_id, session_uuid, item_uuid, name, qty, price, cost, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              String(p.sessionItemUuid || crypto.randomUUID()),
              storeId,
              sessionUuid,
              itemUuid,
              name,
              qty,
              price,
              cost,
              ev.occurred_at
            );
            db.prepare('UPDATE sessions SET fnb_cost = fnb_cost + ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
              price * qty,
              now,
              sessionUuid,
              storeId
            );
            db.prepare('UPDATE fnb_items SET stock = MAX(0, stock - ?), updated_at = ? WHERE uuid = ? AND store_id = ?').run(
              qty,
              now,
              itemUuid,
              storeId
            );
          }
          break;
        }

        case 'SESSION_STOPPED': {
          const sessionUuid = String(p.sessionUuid || '');
          const unitUuid = String(p.unitUuid || '');
          if (sessionUuid) {
            db.prepare(
              `UPDATE sessions SET
                 status = 'closed',
                 closed_ts = ?,
                 pay_method = COALESCE(?, pay_method),
                 rental_cost = COALESCE(?, rental_cost),
                 fnb_cost = COALESCE(?, fnb_cost),
                 total_minutes = COALESCE(?, total_minutes),
                 updated_at = ?
               WHERE uuid = ? AND store_id = ?`
            ).run(
              Number(p.closedTs || ev.occurred_at),
              p.payMethod ? String(p.payMethod) : null,
              p.rentalCost != null ? Number(p.rentalCost) : null,
              p.fnbCost != null ? Number(p.fnbCost) : null,
              p.totalMinutes != null ? Number(p.totalMinutes) : null,
              now,
              sessionUuid,
              storeId
            );
          }
          if (unitUuid) {
            db.prepare('UPDATE units SET is_locked = 1, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
              now,
              unitUuid,
              storeId
            );
          }
          break;
        }

        case 'VOUCHER_REDEEMED': {
          const code = String(p.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (code) {
            db.prepare(
              `UPDATE vouchers SET
                 used_ts = COALESCE(used_ts, ?),
                 used_unit_uuid = COALESCE(used_unit_uuid, ?),
                 used_unit_name = COALESCE(used_unit_name, ?),
                 updated_at = ?
               WHERE store_id = ? AND code = ?`
            ).run(
              Number(p.usedTs || ev.occurred_at),
              p.unitUuid ? String(p.unitUuid) : null,
              p.unitName ? String(p.unitName) : null,
              now,
              storeId,
              code
            );
          }
          break;
        }

        case 'MEMBER_TOPUP': {
          const memberUuid = String(p.memberUuid || '');
          const amount = Number(p.amount || 0);
          if (memberUuid && amount > 0) {
            db.prepare('UPDATE members SET balance = balance + ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
              amount,
              now,
              memberUuid,
              storeId
            );
            db.prepare(
              `INSERT OR IGNORE INTO member_log (uuid, store_id, ts, member_uuid, type, amount, note, event_uuid)
               VALUES (?, ?, ?, ?, 'TOPUP', ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              storeId,
              ev.occurred_at,
              memberUuid,
              amount,
              String(p.note || 'Topup'),
              ev.event_uuid
            );
          }
          break;
        }

        case 'UNIT_STATE': {
          const unitUuid = String(p.unitUuid || '');
          if (unitUuid) {
            db.prepare(
              `UPDATE units SET
                 is_locked = COALESCE(?, is_locked),
                 online_lan = COALESCE(?, online_lan),
                 local_ip = COALESCE(NULLIF(?, ''), local_ip),
                 updated_at = ?
               WHERE uuid = ? AND store_id = ?`
            ).run(
              p.locked != null ? (p.locked ? 1 : 0) : null,
              p.onlineLan != null ? (p.onlineLan ? 1 : 0) : null,
              p.localIp ? String(p.localIp) : '',
              now,
              unitUuid,
              storeId
            );
          }
          break;
        }

        default:
          break;
      }

      if (ev.command_id) {
        db.prepare(
          `UPDATE command_queue SET status = 'acked', acked_at = COALESCE(acked_at, ?)
           WHERE command_id = ? AND store_id = ? AND status IN ('pending', 'dispatched')`
        ).run(now, ev.command_id, storeId);
      }

      markProc.run(ev.event_uuid, storeId, ev.action, now);
      acked.push(ev.event_uuid);
    }
  });

  tx();
  return acked;
}

export function createCommand(
  storeId: number,
  unitUuid: string | null,
  action: CommandAction,
  payload: Record<string, unknown>,
  createdBy = 'admin',
  ttlMs = 5 * 60 * 1000
): CommandRow {
  const commandId = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + ttlMs;
  db.prepare(
    `INSERT INTO command_queue (command_id, store_id, unit_uuid, action, payload, status, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
  ).run(commandId, storeId, unitUuid, action, JSON.stringify(payload || {}), createdBy, now, expiresAt);

  return db.prepare<CommandRow>('SELECT * FROM command_queue WHERE command_id = ?').get(commandId)!;
}

export function markCommandDispatched(commandId: string) {
  db.prepare("UPDATE command_queue SET status = 'dispatched' WHERE command_id = ? AND status = 'pending'").run(commandId);
}

export function getPendingCommands(storeId: number): CommandRow[] {
  const now = Date.now();
  db.prepare(
    `UPDATE command_queue SET status = 'expired', error_message = 'Kedaluwarsa sebelum bridge online'
     WHERE store_id = ? AND status IN ('pending', 'dispatched') AND expires_at < ?`
  ).run(storeId, now);

  return db
    .prepare<CommandRow>(
      `SELECT * FROM command_queue
       WHERE store_id = ? AND status IN ('pending', 'dispatched') AND expires_at >= ?
       ORDER BY id ASC LIMIT 100`
    )
    .all(storeId, now);
}

export function ackCommand(
  storeId: number,
  commandId: string,
  status: 'acked' | 'rejected',
  errorMessage = '',
  unitState?: BridgeSnapshotUnit
) {
  const now = Date.now();
  db.prepare(
    `UPDATE command_queue SET status = ?, error_message = ?, acked_at = ?
     WHERE command_id = ? AND store_id = ?`
  ).run(status, errorMessage.slice(0, 300), now, commandId, storeId);

  if (unitState) {
    reconcileSnapshot(storeId, '', [unitState], now);
  }
}

export function getMasterDelta(storeId: number, sinceTs = 0) {
  const categories = db
    .prepare('SELECT uuid, name, updated_at, deleted_at FROM categories WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);
  const packages = db
    .prepare('SELECT uuid, category_uuid, minutes, price, updated_at, deleted_at FROM packages WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);
  const promos = db
    .prepare('SELECT uuid, min_minutes, bonus_minutes, category_uuid, updated_at, deleted_at FROM promos WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);
  const fnbItems = db
    .prepare('SELECT uuid, name, category, cost, price, stock, updated_at, deleted_at FROM fnb_items WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);
  const members = db
    .prepare('SELECT uuid, name, phone, balance, updated_at, deleted_at FROM members WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);
  const vouchers = db
    .prepare(
      'SELECT uuid, code, minutes, price, category_uuid, created_ts, expires_ts, used_ts, used_unit_uuid, used_unit_name, note, updated_at, deleted_at FROM vouchers WHERE store_id = ? AND updated_at > ?'
    )
    .all(storeId, sinceTs);
  const units = db
    .prepare('SELECT uuid, name, kind, local_ip, category_uuid, updated_at, deleted_at FROM units WHERE store_id = ? AND updated_at > ?')
    .all(storeId, sinceTs);

  const settings = getAllStoreSettings(storeId);
  const apkMetaRaw = getStoreSetting(storeId, 'apk_meta');
  const apkRollout = getStoreSetting(storeId, 'apk_rollout');
  let apk: Record<string, unknown> | null = null;
  try {
    const parsed = apkMetaRaw ? (JSON.parse(apkMetaRaw) as Record<string, unknown>) : null;
    if (parsed && parsed.file && apkRollout === String(parsed.versionCode)) {
      apk = {
        ...parsed,
        downloadPath: `/api/bridge/apk/${storeId}/${parsed.file}`,
      };
    }
  } catch {
    apk = null;
  }

  return {
    serverTime: Date.now(),
    categories,
    packages,
    promos,
    fnbItems,
    members,
    vouchers,
    units,
    settings,
    media: {
      logo: settings.media_logo ? `/api/bridge/media/${storeId}/${settings.media_logo}` : '',
      lock: settings.media_lock ? `/api/bridge/media/${storeId}/${settings.media_lock}` : '',
      start: settings.media_start ? `/api/bridge/media/${storeId}/${settings.media_start}` : '',
      end: settings.media_end ? `/api/bridge/media/${storeId}/${settings.media_end}` : '',
    },
    apk,
  };
}
