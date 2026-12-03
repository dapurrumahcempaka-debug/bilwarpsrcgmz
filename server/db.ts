import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.env.CLOUD_DATA_DIR || path.join(process.cwd(), 'data', 'cloud'));
fs.mkdirSync(dataDir, { recursive: true });

export const CLOUD_DATA_DIR = dataDir;
export const CLOUD_MEDIA_DIR = path.join(dataDir, 'media');
export const CLOUD_APK_DIR = path.join(dataDir, 'apk');
fs.mkdirSync(CLOUD_MEDIA_DIR, { recursive: true });
fs.mkdirSync(CLOUD_APK_DIR, { recursive: true });

const raw = new DatabaseSync(path.join(dataDir, 'cloud-billing.db'));
raw.exec('PRAGMA journal_mode = WAL');
raw.exec('PRAGMA foreign_keys = ON');

export const db = {
  exec(sql: string) {
    raw.exec(sql);
  },
  prepare<T = Record<string, unknown>>(sql: string) {
    const st = raw.prepare(sql);
    return {
      get: (...args: SQLInputValue[]): T | undefined => st.get(...args) as T | undefined,
      all: (...args: SQLInputValue[]): T[] => st.all(...args) as T[],
      run: (...args: SQLInputValue[]) => {
        const res = st.run(...args);
        return {
          changes: Number(res.changes),
          lastInsertRowid: Number(res.lastInsertRowid),
        };
      },
    };
  },
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return (...args: A) => {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = fn(...args);
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          raw.exec('ROLLBACK');
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
    };
  },
};

db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  admin_pin_hash TEXT NOT NULL,
  bridge_token_hash TEXT NOT NULL,
  bridge_token_prefix TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bridges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  bridge_uuid TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL DEFAULT 'Main Bridge',
  local_ips TEXT NOT NULL DEFAULT '[]',
  local_port INTEGER NOT NULL DEFAULT 3000,
  app_version TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'offline',
  last_heartbeat_at INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (store_id, name),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  category_uuid TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  price INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  min_minutes INTEGER NOT NULL,
  bonus_minutes INTEGER NOT NULL,
  category_uuid TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'TV',
  local_ip TEXT NOT NULL DEFAULT '',
  category_uuid TEXT,
  client_token_hash TEXT,
  online_lan INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 1,
  app_version_code INTEGER,
  app_version_name TEXT,
  update_status TEXT DEFAULT '',
  last_client_seen_at INTEGER,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (store_id, name),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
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
  pay_method TEXT,
  closed_ts INTEGER,
  cashier TEXT DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'cloud',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS session_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  session_uuid TEXT NOT NULL,
  item_uuid TEXT NOT NULL,
  name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price INTEGER NOT NULL,
  cost INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fnb_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Makanan',
  cost INTEGER NOT NULL DEFAULT 0,
  price INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  balance INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS member_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  member_uuid TEXT NOT NULL,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  event_uuid TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  category_uuid TEXT,
  created_ts INTEGER NOT NULL,
  expires_ts INTEGER,
  used_ts INTEGER,
  used_unit_uuid TEXT,
  used_unit_name TEXT,
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (store_id, code),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  store_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, key),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS command_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  unit_uuid TEXT,
  action TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  acked_at INTEGER,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS processed_events (
  event_uuid TEXT PRIMARY KEY,
  store_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  store_id INTEGER NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT 'Kasir',
  password_hash TEXT NOT NULL,
  permissions TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (store_id, username),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_store_status ON sessions(store_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_unit_status ON sessions(unit_uuid, status);
CREATE INDEX IF NOT EXISTS idx_cmd_store_status ON command_queue(store_id, status);
CREATE INDEX IF NOT EXISTS idx_units_store ON units(store_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_employees_store ON employees(store_id, deleted_at, is_active);
`);

export const DEFAULT_SETTINGS: Record<string, string> = {
  rental_name: 'RC Game Zone',
  address: '',
  phone: '',
  base_rate_hour: '5000',
  sheets_url: '',
  sheets_secret: '',
  client_warn_minutes: '5',
  client_power_needs_pin: '1',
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
  media_logo: '',
  media_lock: '',
  media_start: '',
  media_end: '',
  apk_meta: '',
  apk_rollout: '',
};

export function getStoreSetting(storeId: number, key: string): string {
  const row = db
    .prepare<{ value: string }>('SELECT value FROM settings WHERE store_id = ? AND key = ?')
    .get(storeId, key);
  return row ? row.value : (DEFAULT_SETTINGS[key] ?? '');
}

export function setStoreSetting(storeId: number, key: string, value: string | number | boolean) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO settings (store_id, key, value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(store_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(storeId, key, String(value), now);
}

export function getAllStoreSettings(storeId: number): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULT_SETTINGS };
  const rows = db
    .prepare<{ key: string; value: string }>('SELECT key, value FROM settings WHERE store_id = ?')
    .all(storeId);
  for (const r of rows) {
    out[r.key] = r.value;
  }
  return out;
}

export function seedDefaultStoreData(storeId: number, storeName: string) {
  const now = Date.now();
  const insSetting = db.prepare(
    `INSERT OR IGNORE INTO settings (store_id, key, value, updated_at) VALUES (?, ?, ?, ?)`
  );
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insSetting.run(storeId, k, k === 'rental_name' ? storeName : v, now);
  }

  const existingCat = db
    .prepare<{ c: number }>('SELECT COUNT(*) AS c FROM categories WHERE store_id = ?')
    .get(storeId);
  if (existingCat && existingCat.c > 0) return;

  const insCat = db.prepare(
    'INSERT INTO categories (uuid, store_id, name, updated_at) VALUES (?, ?, ?, ?)'
  );
  const insPkg = db.prepare(
    'INSERT INTO packages (uuid, store_id, category_uuid, minutes, price, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  );

  for (const catName of ['PS3', 'PS4', 'PS5', 'PC']) {
    const catUuid = crypto.randomUUID();
    insCat.run(catUuid, storeId, catName, now);
    insPkg.run(crypto.randomUUID(), storeId, catUuid, 30, 3000, now);
    insPkg.run(crypto.randomUUID(), storeId, catUuid, 60, 5000, now);
    insPkg.run(crypto.randomUUID(), storeId, catUuid, 120, 9000, now);
  }
}
