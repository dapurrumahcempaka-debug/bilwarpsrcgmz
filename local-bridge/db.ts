import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BridgeDbContext {
  dataDir: string;
  mediaDir: string;
  apkDir: string;
  db: {
    exec: (sql: string) => void;
    prepare: <T = Record<string, unknown>>(sql: string) => {
      get: (...args: SQLInputValue[]) => T | undefined;
      all: (...args: SQLInputValue[]) => T[];
      run: (...args: SQLInputValue[]) => { changes: number; lastInsertRowid: number };
    };
    transaction: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R;
  };
  getMeta: (key: string) => string;
  setMeta: (key: string, value: string) => void;
  getBridgeUuid: () => string;
  getSetting: (key: string) => string;
  setSetting: (key: string, value: string | number | boolean) => void;
  getAllSettings: () => Record<string, string>;
}

const DEFAULT_BRIDGE_SETTINGS: Record<string, string> = {
  rental_name: 'RC Game Zone',
  base_rate_hour: '5000',
  client_warn_minutes: '5',
  client_power_needs_pin: '1',
  client_admin_pin: '1234',
  client_install_until: '0',
  lay_title: '100',
  lay_text: '100',
  lay_vfont: '100',
  lay_vwidth: '100',
  lay_vbtn: '100',
  lay_tx: '50',
  lay_ty: '50',
  lay_vx: '50',
  lay_vy: '50',
  theme: 'biru',
  media_lock: '',
  media_start: '',
  media_end: '',
  apk_meta: '',
  apk_rollout: '',
};

export function createBridgeDb(dataDir: string): BridgeDbContext {
  fs.mkdirSync(dataDir, { recursive: true });
  const mediaDir = path.join(dataDir, 'media');
  const apkDir = path.join(dataDir, 'apk');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(apkDir, { recursive: true });

  const raw = new DatabaseSync(path.join(dataDir, 'bridge-local.db'));
  raw.exec('PRAGMA journal_mode = WAL');

  const db: BridgeDbContext['db'] = {
    exec: (sql) => raw.exec(sql),
    prepare: <T = Record<string, unknown>>(sql: string) => {
      const st = raw.prepare(sql);
      return {
        get: (...args: SQLInputValue[]): T | undefined => st.get(...args) as T | undefined,
        all: (...args: SQLInputValue[]): T[] => st.all(...args) as T[],
        run: (...args: SQLInputValue[]) => {
          const r = st.run(...args);
          return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
        },
      };
    },
    transaction:
      <A extends unknown[], R>(fn: (...args: A) => R) =>
      (...args: A): R => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const r = fn(...args);
          raw.exec('COMMIT');
          return r;
        } catch (err) {
          try {
            raw.exec('ROLLBACK');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      },
  };

  db.exec(`
  CREATE TABLE IF NOT EXISTS bridge_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS categories (
    uuid TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS packages (
    uuid TEXT PRIMARY KEY,
    category_uuid TEXT NOT NULL,
    minutes INTEGER NOT NULL,
    price INTEGER NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS promos (
    uuid TEXT PRIMARY KEY,
    min_minutes INTEGER NOT NULL,
    bonus_minutes INTEGER NOT NULL,
    category_uuid TEXT,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT UNIQUE NOT NULL,
    name TEXT UNIQUE NOT NULL,
    kind TEXT NOT NULL DEFAULT 'TV',
    local_ip TEXT NOT NULL DEFAULT '',
    category_uuid TEXT,
    is_locked INTEGER NOT NULL DEFAULT 1,
    client_reported_locked INTEGER,
    client_reported_view TEXT DEFAULT '',
    last_client_seen_at INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT UNIQUE NOT NULL,
    unit_uuid TEXT NOT NULL,
    member_uuid TEXT,
    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    remaining_ms INTEGER,
    paused INTEGER NOT NULL DEFAULT 0,
    total_minutes INTEGER NOT NULL,
    rental_cost INTEGER NOT NULL DEFAULT 0,
    fnb_cost INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    pay_method TEXT DEFAULT 'TUNAI',
    closed_ts INTEGER,
    cashier TEXT DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'lan',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS session_items (
    uuid TEXT PRIMARY KEY,
    session_uuid TEXT NOT NULL,
    item_uuid TEXT NOT NULL,
    name TEXT NOT NULL,
    qty INTEGER NOT NULL,
    price INTEGER NOT NULL,
    cost INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fnb_items (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Makanan',
    cost INTEGER NOT NULL DEFAULT 0,
    price INTEGER NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS members (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    balance INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS member_log (
    uuid TEXT PRIMARY KEY,
    ts INTEGER NOT NULL,
    member_uuid TEXT NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS vouchers (
    uuid TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    minutes INTEGER NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    category_uuid TEXT,
    created_ts INTEGER NOT NULL,
    expires_ts INTEGER,
    used_ts INTEGER,
    used_unit_uuid TEXT,
    used_unit_name TEXT,
    note TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0,
    deleted_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS local_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_uuid TEXT UNIQUE NOT NULL,
    command_id TEXT,
    entity_type TEXT NOT NULL,
    action TEXT NOT NULL,
    payload TEXT NOT NULL,
    occurred_at INTEGER NOT NULL,
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT DEFAULT '',
    synced_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS applied_commands (
    command_id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT DEFAULT '',
    applied_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bridge_sessions_status ON sessions(status, unit_uuid);
  CREATE INDEX IF NOT EXISTS idx_bridge_queue_unsynced ON local_sync_queue(synced_at, id);
  `);

  const setDef = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_BRIDGE_SETTINGS)) {
    setDef.run(k, v);
  }

  // Seed minimal categories/packages when brand-new offline before first cloud sync
  const catCount = db.prepare<{ c: number }>('SELECT COUNT(*) AS c FROM categories').get()?.c ?? 0;
  if (catCount === 0) {
    const now = Date.now();
    const insCat = db.prepare('INSERT INTO categories (uuid, name, updated_at) VALUES (?, ?, ?)');
    const insPkg = db.prepare(
      'INSERT INTO packages (uuid, category_uuid, minutes, price, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const name of ['PS3', 'PS4', 'PS5', 'PC']) {
      const cu = crypto.randomUUID();
      insCat.run(cu, name, now);
      insPkg.run(crypto.randomUUID(), cu, 30, 3000, now);
      insPkg.run(crypto.randomUUID(), cu, 60, 5000, now);
      insPkg.run(crypto.randomUUID(), cu, 120, 9000, now);
    }
  }

  const getMeta = (key: string): string => {
    const row = db.prepare<{ value: string }>('SELECT value FROM bridge_meta WHERE key = ?').get(key);
    return row ? row.value : '';
  };

  const setMeta = (key: string, value: string) => {
    db.prepare(
      'INSERT INTO bridge_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, String(value));
  };

  const getBridgeUuid = (): string => {
    let existing = getMeta('bridge_uuid');
    if (!existing) {
      existing = crypto.randomUUID();
      setMeta('bridge_uuid', existing);
    }
    return existing;
  };

  const getSetting = (key: string): string => {
    const row = db.prepare<{ value: string }>('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : (DEFAULT_BRIDGE_SETTINGS[key] ?? '');
  };

  const setSetting = (key: string, value: string | number | boolean) => {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, String(value));
  };

  const getAllSettings = (): Record<string, string> => {
    const out: Record<string, string> = { ...DEFAULT_BRIDGE_SETTINGS };
    const rows = db.prepare<{ key: string; value: string }>('SELECT key, value FROM settings').all();
    for (const r of rows) out[r.key] = r.value;
    return out;
  };

  return {
    dataDir,
    mediaDir,
    apkDir,
    db,
    getMeta,
    setMeta,
    getBridgeUuid,
    getSetting,
    setSetting,
    getAllSettings,
  };
}
