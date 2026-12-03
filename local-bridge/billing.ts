import crypto from 'node:crypto';
import type { BridgeDbContext } from './db.ts';

const MIN = 60000;

export interface BridgeUnitRow {
  id: number;
  uuid: string;
  name: string;
  kind: 'TV' | 'PC';
  local_ip: string;
  category_uuid: string | null;
  is_locked: number;
  client_reported_locked: number | null;
  client_reported_view: string;
  last_client_seen_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface BridgeSessionRow {
  id: number;
  uuid: string;
  unit_uuid: string;
  member_uuid: string | null;
  start_ts: number;
  end_ts: number;
  remaining_ms: number | null;
  paused: number;
  total_minutes: number;
  rental_cost: number;
  fnb_cost: number;
  status: 'active' | 'closed';
  pay_method: string;
  closed_ts: number | null;
  cashier: string;
  origin: 'cloud' | 'lan' | 'voucher';
  version: number;
  updated_at: number;
}

export function createBridgeBilling(ctx: BridgeDbContext) {
  const { db, getSetting } = ctx;

  function enqueueOutbox(
    entityType: string,
    action: string,
    payload: Record<string, unknown>,
    commandId: string | null = null,
    occurredAt = Date.now()
  ) {
    const eventUuid = crypto.randomUUID();
    db.prepare(
      `INSERT INTO local_sync_queue (event_uuid, command_id, entity_type, action, payload, occurred_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(eventUuid, commandId, entityType, action, JSON.stringify(payload), occurredAt);
    return eventUuid;
  }

  function categoryUuidByName(name: string): string | null {
    const row = db
      .prepare<{ uuid: string }>('SELECT uuid FROM categories WHERE name = ? AND deleted_at IS NULL')
      .get(name);
    return row ? row.uuid : null;
  }

  function ensureUnit(name: string, kind: 'TV' | 'PC', device?: string, localIp = ''): BridgeUnitRow {
    const cleanName = String(name).trim();
    let u = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE name = ?').get(cleanName);
    const now = Date.now();

    if (!u) {
      const wanted = kind === 'PC' ? 'PC' : device || 'PS4';
      const catUuid = categoryUuidByName(wanted) || categoryUuidByName('PS4');
      const uuid = crypto.randomUUID();
      db.prepare(
        `INSERT INTO units (uuid, name, kind, local_ip, category_uuid, is_locked, last_client_seen_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(uuid, cleanName, kind, localIp, catUuid, now, now);
      u = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ?').get(uuid)!;
      enqueueOutbox('unit_state', 'UNIT_STATE', {
        unitUuid: u.uuid,
        name: u.name,
        kind: u.kind,
        localIp,
        locked: true,
        onlineLan: true,
      });
    } else {
      let changed = false;
      let catUuid = u.category_uuid;
      if (kind !== 'PC' && device) {
        const targetCat = categoryUuidByName(device);
        if (targetCat && targetCat !== u.category_uuid) {
          catUuid = targetCat;
          changed = true;
        }
      }
      if (localIp && localIp !== u.local_ip) changed = true;
      if (u.deleted_at != null) changed = true;

      if (changed) {
        db.prepare(
          `UPDATE units SET local_ip = COALESCE(NULLIF(?, ''), local_ip), category_uuid = ?, deleted_at = NULL, last_client_seen_at = ?, updated_at = ?
           WHERE uuid = ?`
        ).run(localIp, catUuid, now, now, u.uuid);
        u = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ?').get(u.uuid)!;
      }
    }
    return u;
  }

  function priceFor(categoryUuid: string | null, minutes: number): number {
    if (categoryUuid) {
      const pkg = db
        .prepare<{ price: number }>(
          'SELECT price FROM packages WHERE category_uuid = ? AND minutes = ? AND deleted_at IS NULL'
        )
        .get(categoryUuid, minutes);
      if (pkg) return pkg.price;
    }
    const rate = parseInt(getSetting('base_rate_hour') || '5000', 10);
    return Math.ceil((rate * minutes) / 60 / 500) * 500;
  }

  function bonusFor(categoryUuid: string | null, minutes: number): number {
    const r = db
      .prepare<{ b: number | null }>(
        `SELECT MAX(bonus_minutes) AS b FROM promos
         WHERE min_minutes <= ? AND (category_uuid IS NULL OR category_uuid = ?) AND deleted_at IS NULL`
      )
      .get(minutes, categoryUuid || '');
    return (r && r.b) || 0;
  }

  function activeSession(unitUuid: string): BridgeSessionRow | undefined {
    return db
      .prepare<BridgeSessionRow>("SELECT * FROM sessions WHERE unit_uuid = ? AND status = 'active'")
      .get(unitUuid);
  }

  function remainingMs(s: BridgeSessionRow, now = Date.now()): number {
    if (s.paused) return Math.max(0, s.remaining_ms || 0);
    return Math.max(0, s.end_ts - now);
  }

  function view(s: BridgeSessionRow, now = Date.now()) {
    const u = db.prepare<{ id: number; name: string }>('SELECT id, name FROM units WHERE uuid = ?').get(s.unit_uuid);
    return {
      id: s.id,
      sessionUuid: s.uuid,
      unitId: u?.id || 0,
      unitUuid: s.unit_uuid,
      unitName: u?.name || '',
      start: s.start_ts,
      end: s.end_ts,
      paused: Boolean(s.paused),
      remainingMs: remainingMs(s, now),
      totalMinutes: s.total_minutes,
      rental: s.rental_cost,
      fnb: s.fnb_cost,
      total: s.rental_cost + s.fnb_cost,
      payMethod: s.pay_method,
      origin: s.origin,
      version: s.version,
    };
  }

  function startSession(
    unitUuid: string,
    minutesInput: number,
    opts: {
      memberUuid?: string | null;
      payMethod?: string;
      cashier?: string;
      costOverride?: number | null;
      origin?: 'cloud' | 'lan' | 'voucher';
      commandId?: string | null;
    } = {}
  ) {
    const unit = db
      .prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ? AND deleted_at IS NULL')
      .get(unitUuid);
    if (!unit) throw new Error('Unit tidak ditemukan');
    if (activeSession(unitUuid)) throw new Error('Unit sedang dipakai');

    const minutes = parseInt(String(minutesInput), 10);
    if (!(minutes > 0)) throw new Error('Durasi tidak valid');

    const costOverride = opts.costOverride ?? null;
    const payMethod = opts.payMethod || 'TUNAI';
    const cost = costOverride !== null ? costOverride : priceFor(unit.category_uuid, minutes);
    const bonus = costOverride !== null ? 0 : bonusFor(unit.category_uuid, minutes);
    const totalMinutes = minutes + bonus;
    const now = Date.now();
    const endTs = now + totalMinutes * MIN;
    const sessionUuid = crypto.randomUUID();
    const origin = opts.origin || 'lan';

    const tx = db.transaction(() => {
      if (payMethod === 'MEMBER') {
        const m = opts.memberUuid
          ? db
              .prepare<{ uuid: string; balance: number }>(
                'SELECT uuid, balance FROM members WHERE uuid = ? AND deleted_at IS NULL'
              )
              .get(opts.memberUuid)
          : undefined;
        if (!m) throw new Error('Member tidak ditemukan');
        if (m.balance < cost) throw new Error('Saldo member kurang');
        db.prepare('UPDATE members SET balance = balance - ?, updated_at = ? WHERE uuid = ?').run(
          cost,
          now,
          m.uuid
        );
        db.prepare(
          'INSERT INTO member_log (uuid, ts, member_uuid, type, amount, note) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(crypto.randomUUID(), now, m.uuid, 'PAKAI', cost, `Rental ${unit.name}`);
      }

      db.prepare(
        `INSERT INTO sessions (
           uuid, unit_uuid, member_uuid, start_ts, end_ts, remaining_ms, paused,
           total_minutes, rental_cost, fnb_cost, status, pay_method, cashier, origin, version, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'active', ?, ?, ?, 1, ?)`
      ).run(
        sessionUuid,
        unitUuid,
        opts.memberUuid || null,
        now,
        endTs,
        totalMinutes * MIN,
        totalMinutes,
        cost,
        payMethod,
        opts.cashier || '',
        origin,
        now
      );

      db.prepare('UPDATE units SET is_locked = 0, updated_at = ? WHERE uuid = ?').run(now, unitUuid);

      enqueueOutbox(
        'session',
        'SESSION_STARTED',
        {
          sessionUuid,
          unitUuid,
          unitName: unit.name,
          memberUuid: opts.memberUuid || null,
          startTs: now,
          endTs,
          remainingMs: totalMinutes * MIN,
          totalMinutes,
          rentalCost: cost,
          payMethod,
          cashier: opts.cashier || '',
          origin,
          note: `Rental ${unit.name}`,
        },
        opts.commandId || null,
        now
      );
    });

    tx();
    return view(db.prepare<BridgeSessionRow>('SELECT * FROM sessions WHERE uuid = ?').get(sessionUuid)!);
  }

  function extend(
    unitUuid: string,
    minutesInput: number,
    opts: { costOverride?: number | null; commandId?: string | null } = {}
  ) {
    const s = activeSession(unitUuid);
    if (!s) throw new Error('Tidak ada sesi aktif');
    const unit = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ?').get(unitUuid)!;
    const minutes = parseInt(String(minutesInput), 10);
    if (!(minutes > 0)) throw new Error('Durasi tidak valid');

    const cost = opts.costOverride != null ? opts.costOverride : priceFor(unit.category_uuid, minutes);
    const now = Date.now();
    const newTotalMinutes = s.total_minutes + minutes;
    const newRentalCost = s.rental_cost + cost;
    const newRem = s.paused ? (s.remaining_ms || 0) + minutes * MIN : Math.max(s.end_ts, now) + minutes * MIN - now;
    const newEndTs = s.paused ? s.end_ts : Math.max(s.end_ts, now) + minutes * MIN;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE sessions SET
           end_ts = ?, remaining_ms = ?, total_minutes = ?, rental_cost = ?, version = version + 1, updated_at = ?
         WHERE uuid = ?`
      ).run(newEndTs, newRem, newTotalMinutes, newRentalCost, now, s.uuid);

      enqueueOutbox(
        'session',
        'SESSION_EXTENDED',
        {
          sessionUuid: s.uuid,
          unitUuid,
          endTs: newEndTs,
          remainingMs: newRem,
          totalMinutes: newTotalMinutes,
          rentalCost: newRentalCost,
        },
        opts.commandId || null,
        now
      );
    });

    tx();
    return view(db.prepare<BridgeSessionRow>('SELECT * FROM sessions WHERE uuid = ?').get(s.uuid)!);
  }

  function pause(unitUuid: string, commandId: string | null = null) {
    const s = activeSession(unitUuid);
    if (!s || s.paused) throw new Error('Tidak bisa pause');
    const now = Date.now();
    const rem = remainingMs(s, now);

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE sessions SET paused = 1, remaining_ms = ?, version = version + 1, updated_at = ? WHERE uuid = ?'
      ).run(rem, now, s.uuid);

      enqueueOutbox(
        'session',
        'SESSION_PAUSED',
        { sessionUuid: s.uuid, unitUuid, remainingMs: rem, endTs: s.end_ts },
        commandId,
        now
      );
    });
    tx();
  }

  function resume(unitUuid: string, commandId: string | null = null) {
    const s = activeSession(unitUuid);
    if (!s || !s.paused) throw new Error('Tidak bisa lanjut');
    const now = Date.now();
    const rem = Math.max(0, s.remaining_ms || 0);
    const newEnd = now + rem;

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE sessions SET paused = 0, end_ts = ?, version = version + 1, updated_at = ? WHERE uuid = ?'
      ).run(newEnd, now, s.uuid);

      enqueueOutbox(
        'session',
        'SESSION_RESUMED',
        { sessionUuid: s.uuid, unitUuid, remainingMs: rem, endTs: newEnd },
        commandId,
        now
      );
    });
    tx();
  }

  function addItem(unitUuid: string, itemUuid: string, qtyInput = 1, commandId: string | null = null) {
    const s = activeSession(unitUuid);
    if (!s) throw new Error('Tidak ada sesi aktif');
    const it = db
      .prepare<{ uuid: string; name: string; price: number; cost: number; stock: number }>(
        'SELECT uuid, name, price, cost, stock FROM fnb_items WHERE uuid = ? AND deleted_at IS NULL'
      )
      .get(itemUuid);
    if (!it) throw new Error('Menu tidak ditemukan');

    const qty = parseInt(String(qtyInput), 10) || 1;
    if (qty <= 0) throw new Error('Jumlah tidak valid');
    if (it.stock < qty) throw new Error('Stok tidak cukup');

    const now = Date.now();
    const sessionItemUuid = crypto.randomUUID();
    const tx = db.transaction(() => {
      db.prepare('UPDATE fnb_items SET stock = stock - ?, updated_at = ? WHERE uuid = ?').run(qty, now, itemUuid);
      db.prepare(
        'INSERT INTO session_items (uuid, session_uuid, item_uuid, name, qty, price, cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(sessionItemUuid, s.uuid, itemUuid, it.name, qty, it.price, it.cost, now);
      db.prepare('UPDATE sessions SET fnb_cost = fnb_cost + ?, version = version + 1, updated_at = ? WHERE uuid = ?').run(
        it.price * qty,
        now,
        s.uuid
      );

      enqueueOutbox(
        'session',
        'SESSION_ITEM_ADDED',
        {
          sessionItemUuid,
          sessionUuid: s.uuid,
          unitUuid,
          itemUuid,
          name: it.name,
          qty,
          price: it.price,
          cost: it.cost,
        },
        commandId,
        now
      );
    });
    tx();
  }

  function stop(unitUuid: string, opts: { payMethod?: string; commandId?: string | null } = {}) {
    const s = activeSession(unitUuid);
    if (!s) throw new Error('Tidak ada sesi aktif');
    const unit = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ?').get(unitUuid)!;
    const now = Date.now();
    const finalPayMethod = opts.payMethod || s.pay_method || 'TUNAI';

    const tx = db.transaction(() => {
      db.prepare(
        "UPDATE sessions SET status = 'closed', closed_ts = ?, pay_method = ?, version = version + 1, updated_at = ? WHERE uuid = ?"
      ).run(now, finalPayMethod, now, s.uuid);
      db.prepare('UPDATE units SET is_locked = 1, updated_at = ? WHERE uuid = ?').run(now, unitUuid);

      enqueueOutbox(
        'transaction',
        'SESSION_STOPPED',
        {
          sessionUuid: s.uuid,
          unitUuid,
          unitName: unit.name,
          closedTs: now,
          payMethod: finalPayMethod,
          rentalCost: s.rental_cost,
          fnbCost: s.fnb_cost,
          totalMinutes: s.total_minutes,
          total: s.rental_cost + s.fnb_cost,
        },
        opts.commandId || null,
        now
      );
    });
    tx();
    return {
      sessionUuid: s.uuid,
      unitName: unit.name,
      total: s.rental_cost + s.fnb_cost,
      payMethod: finalPayMethod,
    };
  }

  function lockUnit(unitUuid: string, commandId: string | null = null) {
    const s = activeSession(unitUuid);
    if (s) {
      pause(unitUuid, commandId);
      db.prepare('UPDATE units SET is_locked = 1, updated_at = ? WHERE uuid = ?').run(Date.now(), unitUuid);
      return;
    }
    const now = Date.now();
    db.prepare('UPDATE units SET is_locked = 1, updated_at = ? WHERE uuid = ?').run(now, unitUuid);
    enqueueOutbox('unit_state', 'UNIT_STATE', { unitUuid, locked: true }, commandId, now);
  }

  function unlockUnit(unitUuid: string, minutes = 15, commandId: string | null = null) {
    if (activeSession(unitUuid)) {
      resume(unitUuid, commandId);
      return;
    }
    startSession(unitUuid, minutes, {
      payMethod: 'TUNAI',
      costOverride: 0,
      cashier: 'Admin Override',
      origin: 'cloud',
      commandId,
    });
  }

  function closeExpiredVouchers() {
    const now = Date.now();
    const expired = db
      .prepare<BridgeSessionRow>(
        "SELECT * FROM sessions WHERE status = 'active' AND paused = 0 AND end_ts < ? AND pay_method = 'VOUCHER' AND fnb_cost = 0"
      )
      .all(now);
    const closedUnits: string[] = [];
    for (const sess of expired) {
      stop(sess.unit_uuid, { payMethod: 'VOUCHER' });
      closedUnits.push(sess.unit_uuid);
    }
    return closedUnits;
  }

  return {
    enqueueOutbox,
    ensureUnit,
    priceFor,
    bonusFor,
    activeSession,
    remainingMs,
    view,
    startSession,
    extend,
    pause,
    resume,
    addItem,
    stop,
    lockUnit,
    unlockUnit,
    closeExpiredVouchers,
  };
}

export type BridgeBilling = ReturnType<typeof createBridgeBilling>;
