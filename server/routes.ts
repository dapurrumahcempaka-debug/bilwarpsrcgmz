import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { inspectApk } from './apk.ts';
import {
  type AuthedRequest,
  generateBridgeToken,
  generateClientToken,
  hasAnyPermission,
  hashSecret,
  parseStoredPermissions,
  requireAdminAuth,
  requireAnyPermission,
  requireBridgeAuth,
  sanitizePermissions,
  signSessionToken,
  verifySecret,
  verifyStoreAdminPasscode,
} from './auth.ts';
import {
  CLOUD_APK_DIR,
  CLOUD_MEDIA_DIR,
  db,
  getAllStoreSettings,
  getStoreSetting,
  seedDefaultStoreData,
  setStoreSetting,
} from './db.ts';
import {
  ackCommand,
  createCommand,
  getMasterDelta,
  getPendingCommands,
  getStoreBridgeSummary,
  listStoreUnitsWithState,
  processBridgeEvents,
  reconcileSnapshot,
  upsertBridgePresence,
} from './syncService.ts';
import {
  ALL_PERMISSIONS,
  type BridgeSnapshotUnit,
  type BridgeSyncEvent,
  type CommandAction,
  type EmployeeRow,
  type StoreRow,
  type UnitRow,
} from './types.ts';
import {
  broadcastAdminTick,
  dispatchCommandToBridge,
  pushMasterDeltaToBridge,
} from './wsHub.ts';

const TV_PACKAGE = 'com.rcgamezone.tvclient';
const VOUCHER_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MEDIA_EXT: Record<string, string[]> = {
  logo: ['.png', '.jpg', '.jpeg', '.webp'],
  lock: ['.png', '.jpg', '.jpeg', '.webp'],
  start: ['.mp4', '.webm', '.ogv'],
  end: ['.mp4', '.webm', '.ogv'],
};

function getStoreLogoUrl(storeId: number): string {
  const file = getStoreSetting(storeId, 'media_logo');
  return file ? `/media/${storeId}/${encodeURIComponent(path.basename(file))}` : '';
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
  const range = LAYOUT_RANGES[k];
  if (!range) return 100;
  const [lo, hi, def] = range;
  const n = parseInt(String(v), 10);
  return Math.min(hi, Math.max(lo, Number.isNaN(n) ? def : n));
}

function safeResolveInside(baseDir: string, ...segments: string[]): string {
  const baseResolved = path.resolve(baseDir);
  const target = path.resolve(baseResolved, ...segments);
  if (!target.startsWith(baseResolved + path.sep)) {
    throw new Error('Path tidak valid');
  }
  return target;
}

function randomVoucherCode(): string {
  const b = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += VOUCHER_ALPHA[b[i] % VOUCHER_ALPHA.length];
  return s;
}

function prettyVoucher(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function wrap(fn: (req: AuthedRequest, res: Response) => unknown) {
  return (req: AuthedRequest, res: Response) => {
    try {
      const result = fn(req, res);
      if (!res.headersSent) {
        res.json(result ?? { ok: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan';
      if (!res.headersSent) {
        res.status(400).json({ error: msg });
      }
    }
  };
}

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'rc-game-zone-online-server', time: Date.now() });
  });

  // ==================== AUTH & STORE ONBOARDING ====================
  router.get(
    '/auth/status',
    wrap(() => {
      const stores = db
        .prepare<{ id: number; uuid: string; code: string; name: string }>(
          'SELECT id, uuid, code, name FROM stores WHERE is_active = 1 ORDER BY id ASC'
        )
        .all()
        .map((s) => ({
          uuid: s.uuid,
          code: s.code,
          name: s.name,
          logoUrl: getStoreLogoUrl(s.id),
        }));
      return {
        initialized: stores.length > 0,
        envPasscodeConfigured: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.length > 0),
        stores,
      };
    })
  );

  router.post(
    '/auth/setup',
    wrap((req) => {
      const count = db.prepare<{ c: number }>('SELECT COUNT(*) AS c FROM stores').get()?.c ?? 0;
      const envPass = process.env.ADMIN_PASSCODE || '';
      if (count > 0) {
        throw new Error('Server sudah memiliki toko terdaftar. Silakan login atau rotasi token dari dashboard.');
      }

      const storeName = String(req.body?.storeName || 'RC Game Zone').trim();
      const rawCode = String(req.body?.storeCode || 'RC-MAIN').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const adminPasscode = String(req.body?.adminPasscode || envPass || '').trim();
      const address = String(req.body?.address || '').trim();
      const phone = String(req.body?.phone || '').trim();

      if (!storeName) throw new Error('Nama toko wajib diisi');
      if (!rawCode) throw new Error('Kode toko wajib diisi');
      if (adminPasscode.length < 4 || adminPasscode.length > 32) {
        throw new Error('PIN/Password admin minimal 4 karakter (maks 32)');
      }

      const now = Date.now();
      const storeUuid = crypto.randomUUID();
      const pinHash = hashSecret(adminPasscode);
      const bridge = generateBridgeToken();

      const info = db
        .prepare(
          `INSERT INTO stores (uuid, code, name, address, phone, admin_pin_hash, bridge_token_hash, bridge_token_prefix, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(storeUuid, rawCode, storeName, address, phone, pinHash, bridge.hash, bridge.prefix, now, now);

      const storeId = info.lastInsertRowid;
      seedDefaultStoreData(storeId, storeName);

      const token = signSessionToken({
        sub: 'admin',
        role: 'owner',
        username: 'owner',
        displayName: 'Owner / Admin',
        roleLabel: 'Pemilik',
        permissions: ALL_PERMISSIONS,
        storeId,
        storeUuid,
        storeCode: rawCode,
      });

      return {
        token,
        bridgeTokenOnce: bridge.token,
        user: {
          role: 'owner',
          username: 'owner',
          displayName: 'Owner / Admin',
          roleLabel: 'Pemilik',
          permissions: ALL_PERMISSIONS,
        },
        store: {
          id: storeId,
          uuid: storeUuid,
          code: rawCode,
          name: storeName,
          address,
          phone,
          bridgeTokenPrefix: bridge.prefix,
          logoUrl: '',
        },
      };
    })
  );

  router.post(
    '/auth/login',
    wrap((req) => {
      const storeCode = String(req.body?.storeCode || '').trim().toUpperCase();
      const passcode = String(req.body?.passcode || '');
      const username = String(req.body?.username || '').trim();
      const mode = req.body?.mode === 'employee' || username.length > 0 ? 'employee' : 'owner';

      if (!passcode) throw new Error('PIN/Password wajib diisi');

      const store = storeCode
        ? db.prepare<StoreRow>('SELECT * FROM stores WHERE code = ? AND is_active = 1').get(storeCode)
        : db.prepare<StoreRow>('SELECT * FROM stores WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get();

      if (!store) throw new Error('Toko tidak ditemukan');

      if (mode === 'employee') {
        if (!username) throw new Error('Username pegawai wajib diisi');
        const emp = db
          .prepare<EmployeeRow>(
            'SELECT * FROM employees WHERE store_id = ? AND LOWER(username) = LOWER(?) AND deleted_at IS NULL'
          )
          .get(store.id, username);
        if (!emp || !verifySecret(passcode, emp.password_hash)) {
          throw new Error('Username atau password pegawai salah');
        }
        if (emp.is_active !== 1) {
          throw new Error('Akun pegawai sedang dinonaktifkan oleh Owner');
        }

        const now = Date.now();
        db.prepare('UPDATE employees SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, emp.id);
        const permissions = parseStoredPermissions(emp.permissions);

        const token = signSessionToken({
          sub: 'admin',
          role: 'employee',
          employeeUuid: emp.uuid,
          username: emp.username,
          displayName: emp.display_name,
          roleLabel: emp.role_label || 'Kasir',
          permissions,
          storeId: store.id,
          storeUuid: store.uuid,
          storeCode: store.code,
        });

        return {
          token,
          user: {
            role: 'employee',
            employeeUuid: emp.uuid,
            username: emp.username,
            displayName: emp.display_name,
            roleLabel: emp.role_label || 'Kasir',
            permissions,
          },
          store: {
            id: store.id,
            uuid: store.uuid,
            code: store.code,
            name: store.name,
            address: store.address,
            phone: store.phone,
            bridgeTokenPrefix: store.bridge_token_prefix,
            logoUrl: getStoreLogoUrl(store.id),
          },
        };
      }

      if (!verifyStoreAdminPasscode(store, passcode)) {
        throw new Error('PIN/Password salah');
      }

      const token = signSessionToken({
        sub: 'admin',
        role: 'owner',
        username: 'owner',
        displayName: 'Owner / Admin',
        roleLabel: 'Pemilik',
        permissions: ALL_PERMISSIONS,
        storeId: store.id,
        storeUuid: store.uuid,
        storeCode: store.code,
      });

      return {
        token,
        user: {
          role: 'owner',
          username: 'owner',
          displayName: 'Owner / Admin',
          roleLabel: 'Pemilik',
          permissions: ALL_PERMISSIONS,
        },
        store: {
          id: store.id,
          uuid: store.uuid,
          code: store.code,
          name: store.name,
          address: store.address,
          phone: store.phone,
          bridgeTokenPrefix: store.bridge_token_prefix,
          logoUrl: getStoreLogoUrl(store.id),
        },
      };
    })
  );

  // ==================== BRIDGE SYNC ENDPOINTS ====================
  router.post(
    '/bridge/sync',
    requireBridgeAuth,
    wrap((req) => {
      const store = req.bridgeStore!;
      const bridgeUuid = String(req.body?.bridgeUuid || `bridge-${store.id}`);
      const localIps = Array.isArray(req.body?.localIps) ? req.body.localIps.map(String) : [];
      const localPort = Number(req.body?.localPort || 3000);
      const appVersion = String(req.body?.appVersion || '4.0.0');
      const lastMasterSyncAt = Number(req.body?.lastMasterSyncAt || 0);

      upsertBridgePresence(store.id, bridgeUuid, {
        name: String(req.body?.name || 'Local Bridge'),
        localIps,
        localPort,
        appVersion,
        status: 'online',
      });

      const events = Array.isArray(req.body?.events) ? (req.body.events as BridgeSyncEvent[]) : [];
      const ackedEventUuids = processBridgeEvents(store.id, events);

      const snapshotUnits = Array.isArray(req.body?.snapshot?.units)
        ? (req.body.snapshot.units as BridgeSnapshotUnit[])
        : [];
      if (snapshotUnits.length > 0) {
        reconcileSnapshot(
          store.id,
          bridgeUuid,
          snapshotUnits,
          Number(req.body?.snapshot?.sentAt || Date.now())
        );
      }

      const pendingCommands = getPendingCommands(store.id).map((c) => ({
        command_id: c.command_id,
        unitUuid: c.unit_uuid,
        action: c.action,
        payload: (() => {
          try {
            return JSON.parse(c.payload);
          } catch {
            return {};
          }
        })(),
        createdAt: c.created_at,
        expiresAt: c.expires_at,
      }));

      const masterDelta = getMasterDelta(store.id, lastMasterSyncAt);
      broadcastAdminTick(store.id);

      return {
        ok: true,
        serverTime: Date.now(),
        ackedEventUuids,
        pendingCommands,
        masterDelta,
      };
    })
  );

  router.get(
    '/bridge/master-delta',
    requireBridgeAuth,
    wrap((req) => {
      const store = req.bridgeStore!;
      const since = Number(req.query.since || 0);
      return getMasterDelta(store.id, Number.isNaN(since) ? 0 : since);
    })
  );

  router.post(
    '/bridge/ack-command',
    requireBridgeAuth,
    wrap((req) => {
      const store = req.bridgeStore!;
      const commandId = String(req.body?.command_id || '');
      if (!commandId) throw new Error('command_id wajib');
      const status = req.body?.status === 'rejected' ? 'rejected' : 'acked';
      const reason = String(req.body?.reason || '');
      const unitState = req.body?.unitState as BridgeSnapshotUnit | undefined;
      ackCommand(store.id, commandId, status, reason, unitState);
      broadcastAdminTick(store.id);
      return { ok: true };
    })
  );

  router.get('/bridge/media/:storeId/:filename', requireBridgeAuth, (req: AuthedRequest, res: Response) => {
    const store = req.bridgeStore!;
    if (String(store.id) !== req.params.storeId && store.uuid !== req.params.storeId) {
      res.status(403).json({ error: 'Akses ditolak' });
      return;
    }
    try {
      const safeName = path.basename(req.params.filename);
      const storeDir = safeResolveInside(CLOUD_MEDIA_DIR, String(store.id));
      const filePath = safeResolveInside(storeDir, safeName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Media tidak ditemukan' });
        return;
      }
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ error: 'Path media tidak valid' });
    }
  });

  router.get('/bridge/apk/:storeId/:filename', requireBridgeAuth, (req: AuthedRequest, res: Response) => {
    const store = req.bridgeStore!;
    if (String(store.id) !== req.params.storeId && store.uuid !== req.params.storeId) {
      res.status(403).json({ error: 'Akses ditolak' });
      return;
    }
    try {
      const safeName = path.basename(req.params.filename);
      const storeDir = safeResolveInside(CLOUD_APK_DIR, String(store.id));
      const filePath = safeResolveInside(storeDir, safeName);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'APK tidak ditemukan' });
        return;
      }
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ error: 'Path APK tidak valid' });
    }
  });

  // ==================== ADMIN / STORE MANAGEMENT ====================
  router.get(
    '/stores/current',
    requireAdminAuth,
    wrap((req) => {
      const store = db.prepare<StoreRow>('SELECT * FROM stores WHERE id = ?').get(req.admin!.storeId);
      if (!store) throw new Error('Toko tidak ditemukan');
      return {
        user: {
          role: req.admin!.role,
          employeeUuid: req.admin!.employeeUuid,
          username: req.admin!.username,
          displayName: req.admin!.displayName,
          roleLabel: req.admin!.roleLabel,
          permissions: req.admin!.permissions,
        },
        store: {
          id: store.id,
          uuid: store.uuid,
          code: store.code,
          name: store.name,
          address: store.address,
          phone: store.phone,
          bridgeTokenPrefix: store.bridge_token_prefix,
          logoUrl: getStoreLogoUrl(store.id),
        },
        bridge: getStoreBridgeSummary(store.id),
      };
    })
  );

  router.post(
    '/stores/:storeId/bridge-token/rotate',
    requireAdminAuth,
    requireAnyPermission('settings'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const bridge = generateBridgeToken();
      db.prepare('UPDATE stores SET bridge_token_hash = ?, bridge_token_prefix = ?, updated_at = ? WHERE id = ?').run(
        bridge.hash,
        bridge.prefix,
        Date.now(),
        storeId
      );
      return {
        bridgeToken: bridge.token,
        prefix: bridge.prefix,
      };
    })
  );

  // ==================== EMPLOYEES & CUSTOM PERMISSIONS ====================
  router.get(
    '/stores/:storeId/employees',
    requireAdminAuth,
    requireAnyPermission('employees'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const rows = db
        .prepare<EmployeeRow>(
          'SELECT * FROM employees WHERE store_id = ? AND deleted_at IS NULL ORDER BY created_at DESC'
        )
        .all(storeId);
      return rows.map((e) => ({
        uuid: e.uuid,
        username: e.username,
        displayName: e.display_name,
        roleLabel: e.role_label,
        permissions: parseStoredPermissions(e.permissions),
        isActive: e.is_active === 1,
        lastLoginAt: e.last_login_at,
        createdAt: e.created_at,
      }));
    })
  );

  router.post(
    '/stores/:storeId/employees',
    requireAdminAuth,
    requireAnyPermission('employees'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const username = String(req.body?.username || '').trim().toLowerCase();
      const displayName = String(req.body?.displayName || '').trim();
      const roleLabel = String(req.body?.roleLabel || 'Kasir').trim() || 'Kasir';
      const password = String(req.body?.password || '');
      const permissions = sanitizePermissions(req.body?.permissions);
      const isActive = req.body?.isActive === false ? 0 : 1;

      if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
        throw new Error('Username harus 3-32 karakter (huruf kecil, angka, titik, _ atau -)');
      }
      if (!displayName || displayName.length > 60) {
        throw new Error('Nama lengkap pegawai wajib diisi (maks 60 karakter)');
      }
      if (password.length < 4 || password.length > 64) {
        throw new Error('Password/PIN pegawai minimal 4 karakter');
      }

      const dup = db
        .prepare<{ uuid: string }>(
          'SELECT uuid FROM employees WHERE store_id = ? AND LOWER(username) = LOWER(?) AND deleted_at IS NULL'
        )
        .get(storeId, username);
      if (dup) throw new Error('Username pegawai sudah dipakai');

      // Also clean up soft-deleted conflict if username was previously deleted
      db.prepare('DELETE FROM employees WHERE store_id = ? AND LOWER(username) = LOWER(?) AND deleted_at IS NOT NULL').run(
        storeId,
        username
      );

      const now = Date.now();
      const uuid = crypto.randomUUID();
      const passwordHash = hashSecret(password);

      db.prepare(
        `INSERT INTO employees (uuid, store_id, username, display_name, role_label, password_hash, permissions, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        uuid,
        storeId,
        username,
        displayName,
        roleLabel.slice(0, 40),
        passwordHash,
        JSON.stringify(permissions),
        isActive,
        now,
        now
      );

      return { ok: true, uuid };
    })
  );

  router.patch(
    '/stores/:storeId/employees/:empUuid',
    requireAdminAuth,
    requireAnyPermission('employees'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const empUuid = req.params.empUuid;
      const existing = db
        .prepare<EmployeeRow>('SELECT * FROM employees WHERE uuid = ? AND store_id = ? AND deleted_at IS NULL')
        .get(empUuid, storeId);
      if (!existing) throw new Error('Pegawai tidak ditemukan');

      const displayName =
        req.body?.displayName !== undefined ? String(req.body.displayName).trim() : existing.display_name;
      const roleLabel =
        req.body?.roleLabel !== undefined ? String(req.body.roleLabel).trim() || 'Kasir' : existing.role_label;
      const permissions =
        req.body?.permissions !== undefined
          ? sanitizePermissions(req.body.permissions)
          : parseStoredPermissions(existing.permissions);
      const isActive =
        req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : existing.is_active;

      if (!displayName || displayName.length > 60) {
        throw new Error('Nama lengkap pegawai wajib diisi');
      }
      if (req.admin?.employeeUuid === empUuid && isActive === 0) {
        throw new Error('Tidak dapat menonaktifkan akun yang sedang Anda gunakan');
      }

      db.prepare(
        `UPDATE employees
         SET display_name = ?, role_label = ?, permissions = ?, is_active = ?, updated_at = ?
         WHERE uuid = ? AND store_id = ?`
      ).run(displayName, roleLabel.slice(0, 40), JSON.stringify(permissions), isActive, Date.now(), empUuid, storeId);

      return { ok: true };
    })
  );

  router.post(
    '/stores/:storeId/employees/:empUuid/reset-password',
    requireAdminAuth,
    requireAnyPermission('employees'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const empUuid = req.params.empUuid;
      const password = String(req.body?.password || '');
      if (password.length < 4 || password.length > 64) {
        throw new Error('Password baru minimal 4 karakter');
      }
      const res = db
        .prepare(
          'UPDATE employees SET password_hash = ?, updated_at = ? WHERE uuid = ? AND store_id = ? AND deleted_at IS NULL'
        )
        .run(hashSecret(password), Date.now(), empUuid, storeId);
      if (res.changes === 0) throw new Error('Pegawai tidak ditemukan');
      return { ok: true };
    })
  );

  router.delete(
    '/stores/:storeId/employees/:empUuid',
    requireAdminAuth,
    requireAnyPermission('employees'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const empUuid = req.params.empUuid;
      if (req.admin?.employeeUuid === empUuid) {
        throw new Error('Tidak dapat menghapus akun yang sedang aktif login');
      }
      const now = Date.now();
      db.prepare(
        'UPDATE employees SET deleted_at = ?, is_active = 0, updated_at = ? WHERE uuid = ? AND store_id = ?'
      ).run(now, now, empUuid, storeId);
      return { ok: true };
    })
  );

  // ==================== UNITS & REMOTE COMMANDS ====================
  router.get(
    '/stores/:storeId/units',
    requireAdminAuth,
    requireAnyPermission('rental', 'active', 'media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return {
        units: listStoreUnitsWithState(storeId),
        bridge: getStoreBridgeSummary(storeId),
      };
    })
  );

  router.post(
    '/stores/:storeId/units',
    requireAdminAuth,
    requireAnyPermission('units_manage'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const name = String(req.body?.name || '').trim();
      const kind = req.body?.kind === 'PC' ? 'PC' : 'TV';
      const localIp = String(req.body?.localIp || '').trim();
      const categoryUuid = req.body?.categoryUuid ? String(req.body.categoryUuid) : null;
      if (!name) throw new Error('Nama unit wajib diisi');

      const now = Date.now();
      const uuid = crypto.randomUUID();
      const clientCred = generateClientToken();

      db.prepare(
        `INSERT INTO units (uuid, store_id, name, kind, local_ip, category_uuid, client_token_hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(uuid, storeId, name, kind, localIp, categoryUuid, clientCred.hash, now);

      pushMasterDeltaToBridge(storeId, now - 1);
      broadcastAdminTick(storeId);
      return { ok: true, uuid, clientTokenOnce: clientCred.token };
    })
  );

  router.delete(
    '/stores/:storeId/units/:unitUuid',
    requireAdminAuth,
    requireAnyPermission('units_manage'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const unitUuid = req.params.unitUuid;
      const active = db
        .prepare("SELECT uuid FROM sessions WHERE store_id = ? AND unit_uuid = ? AND status = 'active'")
        .get(storeId, unitUuid);
      if (active) throw new Error('Unit sedang memiliki sesi aktif');

      const now = Date.now();
      db.prepare('UPDATE units SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        unitUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      broadcastAdminTick(storeId);
      return { ok: true };
    })
  );

  const unitCommandRoute = (routeAction: string, action: CommandAction) => {
    router.post(
      `/stores/:storeId/units/:unitUuid/${routeAction}`,
      requireAdminAuth,
      requireAnyPermission('rental'),
      wrap((req) => {
        const storeId = req.admin!.storeId;
        const unitUuid = req.params.unitUuid;
        const unit = db
          .prepare<UnitRow>('SELECT * FROM units WHERE uuid = ? AND store_id = ? AND deleted_at IS NULL')
          .get(unitUuid, storeId);
        if (!unit) throw new Error('Unit tidak ditemukan');

        const cmdPayload = {
          ...((req.body || {}) as Record<string, unknown>),
          cashier: req.admin!.displayName,
        };
        const cmd = createCommand(storeId, unit.uuid, action, cmdPayload, req.admin!.displayName);
        const dispatched = dispatchCommandToBridge(storeId, cmd);
        broadcastAdminTick(storeId);
        return {
          ok: true,
          command_id: cmd.command_id,
          dispatched,
          status: dispatched ? 'dispatched' : 'pending',
        };
      })
    );
  };

  unitCommandRoute('start', 'START_SESSION');
  unitCommandRoute('extend', 'EXTEND_SESSION');
  unitCommandRoute('pause', 'PAUSE_SESSION');
  unitCommandRoute('resume', 'RESUME_SESSION');
  unitCommandRoute('item', 'ADD_ITEM');
  unitCommandRoute('stop', 'STOP_SESSION');
  unitCommandRoute('lock', 'LOCK_UNIT');
  unitCommandRoute('unlock', 'UNLOCK_UNIT');

  router.get(
    '/stores/:storeId/commands',
    requireAdminAuth,
    requireAnyPermission('active'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return db
        .prepare(
          `SELECT c.*, u.name AS unit_name
           FROM command_queue c
           LEFT JOIN units u ON u.uuid = c.unit_uuid
           WHERE c.store_id = ?
           ORDER BY c.id DESC LIMIT 60`
        )
        .all(storeId);
    })
  );

  // ==================== CATEGORIES & PACKAGES ====================
  router.get(
    '/stores/:storeId/categories',
    requireAdminAuth,
    requireAnyPermission('rental', 'tariff', 'voucher'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return db
        .prepare(
          `SELECT c.*, (SELECT COUNT(*) FROM packages p WHERE p.category_uuid = c.uuid AND p.deleted_at IS NULL) AS paket
           FROM categories c
           WHERE c.store_id = ? AND c.deleted_at IS NULL
           ORDER BY c.name ASC`
        )
        .all(storeId);
    })
  );

  router.post(
    '/stores/:storeId/categories',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const name = String(req.body?.name || '').trim();
      if (!name) throw new Error('Nama kategori wajib diisi');
      const now = Date.now();
      const uuid = crypto.randomUUID();
      db.prepare('INSERT INTO categories (uuid, store_id, name, updated_at) VALUES (?, ?, ?, ?)').run(
        uuid,
        storeId,
        name,
        now
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true, uuid };
    })
  );

  router.delete(
    '/stores/:storeId/categories/:catUuid',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const catUuid = req.params.catUuid;
      const now = Date.now();
      db.prepare('UPDATE packages SET deleted_at = ?, updated_at = ? WHERE category_uuid = ? AND store_id = ?').run(
        now,
        now,
        catUuid,
        storeId
      );
      db.prepare('UPDATE categories SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        catUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  router.get(
    '/stores/:storeId/packages/:catUuid',
    requireAdminAuth,
    requireAnyPermission('rental', 'tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return db
        .prepare(
          'SELECT * FROM packages WHERE store_id = ? AND category_uuid = ? AND deleted_at IS NULL ORDER BY minutes ASC'
        )
        .all(storeId, req.params.catUuid);
    })
  );

  router.post(
    '/stores/:storeId/packages',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const categoryUuid = String(req.body?.categoryUuid || '');
      const minutes = parseInt(String(req.body?.minutes || 0), 10);
      const price = parseInt(String(req.body?.price || 0), 10);
      if (!categoryUuid || !(minutes > 0) || price < 0) throw new Error('Data paket tidak valid');
      const now = Date.now();
      const uuid = crypto.randomUUID();
      db.prepare(
        'INSERT INTO packages (uuid, store_id, category_uuid, minutes, price, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(uuid, storeId, categoryUuid, minutes, price, now);
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true, uuid };
    })
  );

  router.delete(
    '/stores/:storeId/packages/:pkgUuid',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const now = Date.now();
      db.prepare('UPDATE packages SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        req.params.pkgUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  // ==================== PROMOS ====================
  router.get(
    '/stores/:storeId/promos',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return db
        .prepare(
          `SELECT p.*, c.name AS category
           FROM promos p
           LEFT JOIN categories c ON c.uuid = p.category_uuid AND c.deleted_at IS NULL
           WHERE p.store_id = ? AND p.deleted_at IS NULL
           ORDER BY p.min_minutes ASC`
        )
        .all(storeId);
    })
  );

  router.post(
    '/stores/:storeId/promos',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const minMinutes = parseInt(String(req.body?.min_minutes || 0), 10);
      const bonusMinutes = parseInt(String(req.body?.bonus_minutes || 0), 10);
      const categoryUuid = req.body?.category_uuid ? String(req.body.category_uuid) : null;
      if (!(minMinutes > 0) || !(bonusMinutes > 0)) throw new Error('Durasi promo tidak valid');
      const now = Date.now();
      const uuid = crypto.randomUUID();
      db.prepare(
        'INSERT INTO promos (uuid, store_id, min_minutes, bonus_minutes, category_uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(uuid, storeId, minMinutes, bonusMinutes, categoryUuid, now);
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true, uuid };
    })
  );

  router.delete(
    '/stores/:storeId/promos/:promoUuid',
    requireAdminAuth,
    requireAnyPermission('tariff'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const now = Date.now();
      db.prepare('UPDATE promos SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        req.params.promoUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  // ==================== FNB ====================
  router.get(
    '/stores/:storeId/fnb',
    requireAdminAuth,
    requireAnyPermission('rental', 'fnb'),
    wrap((req) => {
      return db
        .prepare(
          'SELECT * FROM fnb_items WHERE store_id = ? AND deleted_at IS NULL ORDER BY category ASC, name ASC'
        )
        .all(req.admin!.storeId);
    })
  );

  router.post(
    '/stores/:storeId/fnb',
    requireAdminAuth,
    requireAnyPermission('fnb'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const name = String(req.body?.name || '').trim();
      if (!name) throw new Error('Nama menu wajib diisi');
      const category = String(req.body?.category || 'Makanan');
      const cost = parseInt(String(req.body?.cost || 0), 10) || 0;
      const price = parseInt(String(req.body?.price || 0), 10) || 0;
      const stock = parseInt(String(req.body?.stock || 0), 10) || 0;
      const now = Date.now();
      const uuid = crypto.randomUUID();
      db.prepare(
        'INSERT INTO fnb_items (uuid, store_id, name, category, cost, price, stock, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(uuid, storeId, name, category, cost, price, stock, now);
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true, uuid };
    })
  );

  router.post(
    '/stores/:storeId/fnb/:itemUuid/stock',
    requireAdminAuth,
    requireAnyPermission('fnb'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const add = parseInt(String(req.body?.add || 0), 10);
      if (Number.isNaN(add)) throw new Error('Jumlah stok tidak valid');
      const now = Date.now();
      db.prepare(
        'UPDATE fnb_items SET stock = MAX(0, stock + ?), updated_at = ? WHERE uuid = ? AND store_id = ?'
      ).run(add, now, req.params.itemUuid, storeId);
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  router.delete(
    '/stores/:storeId/fnb/:itemUuid',
    requireAdminAuth,
    requireAnyPermission('fnb'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const now = Date.now();
      db.prepare('UPDATE fnb_items SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        req.params.itemUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  // ==================== MEMBERS ====================
  router.get(
    '/stores/:storeId/members',
    requireAdminAuth,
    requireAnyPermission('rental', 'member'),
    wrap((req) => {
      return db
        .prepare('SELECT * FROM members WHERE store_id = ? AND deleted_at IS NULL ORDER BY name ASC')
        .all(req.admin!.storeId);
    })
  );

  router.post(
    '/stores/:storeId/members',
    requireAdminAuth,
    requireAnyPermission('member'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const name = String(req.body?.name || '').trim();
      const phone = String(req.body?.phone || '').trim();
      if (!name) throw new Error('Nama member wajib diisi');
      const now = Date.now();
      const uuid = crypto.randomUUID();
      db.prepare('INSERT INTO members (uuid, store_id, name, phone, balance, updated_at) VALUES (?, ?, ?, ?, 0, ?)').run(
        uuid,
        storeId,
        name,
        phone,
        now
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true, uuid };
    })
  );

  router.post(
    '/stores/:storeId/members/:memberUuid/topup',
    requireAdminAuth,
    requireAnyPermission('member'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const amount = parseInt(String(req.body?.amount || 0), 10);
      if (!(amount > 0)) throw new Error('Nominal top up tidak valid');
      const now = Date.now();
      const tx = db.transaction(() => {
        const res = db
          .prepare('UPDATE members SET balance = balance + ?, updated_at = ? WHERE uuid = ? AND store_id = ?')
          .run(amount, now, req.params.memberUuid, storeId);
        if (res.changes === 0) throw new Error('Member tidak ditemukan');
        db.prepare(
          'INSERT INTO member_log (uuid, store_id, ts, member_uuid, type, amount, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          crypto.randomUUID(),
          storeId,
          now,
          req.params.memberUuid,
          'TOPUP',
          amount,
          `Topup (${req.admin!.displayName})`
        );
      });
      tx();
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  router.get(
    '/stores/:storeId/member-log',
    requireAdminAuth,
    requireAnyPermission('member'),
    wrap((req) => {
      return db
        .prepare(
          `SELECT l.*, m.name
           FROM member_log l
           JOIN members m ON m.uuid = l.member_uuid
           WHERE l.store_id = ?
           ORDER BY l.id DESC LIMIT 100`
        )
        .all(req.admin!.storeId);
    })
  );

  // ==================== VOUCHERS ====================
  router.get(
    '/stores/:storeId/vouchers',
    requireAdminAuth,
    requireAnyPermission('voucher'),
    wrap((req) => {
      const now = Date.now();
      const rows = db
        .prepare<{
          uuid: string;
          code: string;
          minutes: number;
          price: number;
          category_uuid: string | null;
          category: string | null;
          created_ts: number;
          expires_ts: number | null;
          used_ts: number | null;
          used_unit_name: string | null;
          note: string;
        }>(
          `SELECT v.*, c.name AS category
           FROM vouchers v
           LEFT JOIN categories c ON c.uuid = v.category_uuid AND c.deleted_at IS NULL
           WHERE v.store_id = ? AND v.deleted_at IS NULL
           ORDER BY v.id DESC LIMIT 500`
        )
        .all(req.admin!.storeId);
      return rows.map((v) => ({
        ...v,
        code: prettyVoucher(v.code),
        status: v.used_ts ? 'terpakai' : v.expires_ts && v.expires_ts < now ? 'kadaluarsa' : 'aktif',
      }));
    })
  );

  router.post(
    '/stores/:storeId/vouchers',
    requireAdminAuth,
    requireAnyPermission('voucher'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const minutes = parseInt(String(req.body?.minutes || 0), 10);
      const count = Math.min(Math.max(parseInt(String(req.body?.count || 1), 10) || 1, 1), 200);
      const price = parseInt(String(req.body?.price || 0), 10) || 0;
      const expiresDays = parseFloat(String(req.body?.expiresDays || 0)) || 0;
      const categoryUuid = req.body?.category_uuid ? String(req.body.category_uuid) : null;
      const note = String(req.body?.note || '');
      if (!(minutes > 0)) throw new Error('Durasi voucher tidak valid');

      const now = Date.now();
      const expiresTs = expiresDays > 0 ? now + expiresDays * 86400000 : null;
      const ins = db.prepare(
        `INSERT INTO vouchers (uuid, store_id, code, minutes, price, category_uuid, created_ts, expires_ts, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const codes: string[] = [];

      const tx = db.transaction(() => {
        while (codes.length < count) {
          const code = randomVoucherCode();
          try {
            ins.run(crypto.randomUUID(), storeId, code, minutes, price, categoryUuid, now, expiresTs, note, now);
            codes.push(prettyVoucher(code));
          } catch (e) {
            if (!(e instanceof Error) || !/UNIQUE/i.test(e.message)) throw e;
          }
        }
      });
      tx();
      pushMasterDeltaToBridge(storeId, now - 1);
      return { codes };
    })
  );

  router.delete(
    '/stores/:storeId/vouchers/:voucherUuid',
    requireAdminAuth,
    requireAnyPermission('voucher'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const now = Date.now();
      db.prepare('UPDATE vouchers SET deleted_at = ?, updated_at = ? WHERE uuid = ? AND store_id = ?').run(
        now,
        now,
        req.params.voucherUuid,
        storeId
      );
      pushMasterDeltaToBridge(storeId, now - 1);
      return { ok: true };
    })
  );

  // ==================== REPORT ====================
  router.get(
    '/stores/:storeId/report',
    requireAdminAuth,
    requireAnyPermission('report'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const from = req.query.from ? new Date(String(req.query.from)).getTime() : new Date().setHours(0, 0, 0, 0);
      const to = req.query.to ? new Date(String(req.query.to)).getTime() : Date.now() + 1;
      const rows = db
        .prepare<{
          uuid: string;
          unit: string;
          total_minutes: number;
          rental_cost: number;
          fnb_cost: number;
          pay_method: string;
          closed_ts: number;
          origin: string;
        }>(
          `SELECT s.uuid, u.name AS unit, s.total_minutes, s.rental_cost, s.fnb_cost, s.pay_method, s.closed_ts, s.origin
           FROM sessions s
           JOIN units u ON u.uuid = s.unit_uuid
           WHERE s.store_id = ? AND s.status = 'closed' AND s.closed_ts BETWEEN ? AND ?
           ORDER BY s.closed_ts DESC`
        )
        .all(storeId, from, to);

      const rental = rows.reduce((acc, r) => acc + (r.rental_cost || 0), 0);
      const fnb = rows.reduce((acc, r) => acc + (r.fnb_cost || 0), 0);
      return {
        rows,
        rental,
        fnb,
        total: rental + fnb,
        count: rows.length,
      };
    })
  );

  // ==================== SETTINGS, MEDIA & APK ====================
  router.get(
    '/stores/:storeId/settings',
    requireAdminAuth,
    requireAnyPermission('settings', 'media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      return {
        ...getAllStoreSettings(storeId),
        bridge: getStoreBridgeSummary(storeId),
      };
    })
  );

  router.post(
    '/stores/:storeId/settings',
    requireAdminAuth,
    requireAnyPermission('settings', 'media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const body = (req.body || {}) as Record<string, unknown>;
      const keys = Object.keys(body);
      const isMediaOnly = keys.every(
        (k) => k === 'client_theme' || k === 'theme' || k.startsWith('lay_')
      );
      if (!isMediaOnly && !hasAnyPermission(req.admin, ['settings'])) {
        throw new Error('Akun Anda tidak memiliki izin untuk mengubah pengaturan toko');
      }
      for (const [k, v] of Object.entries(body)) {
        if (k === 'admin_pin') continue; // PIN updates go through explicit auth/pin route
        if (k.startsWith('lay_')) {
          const lk = k.slice(4);
          if (!LAYOUT_RANGES[lk]) continue;
          setStoreSetting(storeId, k, clampLay(lk, v));
        } else {
          setStoreSetting(storeId, k, String(v ?? ''));
        }
      }
      pushMasterDeltaToBridge(storeId, 0);
      return { ok: true };
    })
  );

  router.post(
    '/stores/:storeId/client-install-mode',
    requireAdminAuth,
    requireAnyPermission('settings'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const until = req.body?.on ? Date.now() + 15 * 60000 : 0;
      setStoreSetting(storeId, 'client_install_until', until);
      pushMasterDeltaToBridge(storeId, 0);
      return { until };
    })
  );

  router.post(
    '/stores/:storeId/media/:slot',
    requireAdminAuth,
    requireAnyPermission('media', 'settings'),
    express.raw({ type: () => true, limit: '150mb' }),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const slot = req.params.slot;
      if (!MEDIA_EXT[slot]) throw new Error('Slot media tidak dikenal');
      if (slot !== 'logo' && !hasAnyPermission(req.admin, ['media'])) {
        throw new Error('Akun Anda tidak memiliki izin mengelola media klien');
      }
      if (slot === 'logo' && Buffer.isBuffer(req.body) && req.body.length > 10 * 1024 * 1024) {
        throw new Error('Ukuran logo maksimal 10 MB');
      }
      let fname = String(req.get('x-filename') || '');
      try {
        fname = decodeURIComponent(fname);
      } catch {
        // ignore malformed encoding
      }
      const ext = path.extname(fname).toLowerCase();
      if (!MEDIA_EXT[slot].includes(ext)) {
        throw new Error(`Format harus: ${MEDIA_EXT[slot].join(', ')}`);
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new Error('File kosong');
      }

      const storeDir = safeResolveInside(CLOUD_MEDIA_DIR, String(storeId));
      fs.mkdirSync(storeDir, { recursive: true });

      const old = getStoreSetting(storeId, `media_${slot}`);
      if (old) {
        try {
          fs.unlinkSync(safeResolveInside(storeDir, path.basename(old)));
        } catch {
          // ignore
        }
      }

      const fileName = `${slot}-${Date.now()}${ext}`;
      fs.writeFileSync(safeResolveInside(storeDir, fileName), req.body);
      setStoreSetting(storeId, `media_${slot}`, fileName);
      pushMasterDeltaToBridge(storeId, 0);
      return {
        ok: true,
        file: fileName,
        logoUrl: slot === 'logo' ? `/media/${storeId}/${encodeURIComponent(fileName)}` : undefined,
      };
    })
  );

  router.delete(
    '/stores/:storeId/media/:slot',
    requireAdminAuth,
    requireAnyPermission('media', 'settings'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const slot = req.params.slot;
      if (!MEDIA_EXT[slot]) throw new Error('Slot media tidak dikenal');
      if (slot !== 'logo' && !hasAnyPermission(req.admin, ['media'])) {
        throw new Error('Akun Anda tidak memiliki izin mengelola media klien');
      }
      const storeDir = safeResolveInside(CLOUD_MEDIA_DIR, String(storeId));
      const old = getStoreSetting(storeId, `media_${slot}`);
      if (old) {
        try {
          fs.unlinkSync(safeResolveInside(storeDir, path.basename(old)));
        } catch {
          // ignore
        }
      }
      setStoreSetting(storeId, `media_${slot}`, '');
      pushMasterDeltaToBridge(storeId, 0);
      return { ok: true, logoUrl: '' };
    })
  );

  router.get(
    '/stores/:storeId/apk',
    requireAdminAuth,
    requireAnyPermission('media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      let apk: Record<string, unknown> | null = null;
      try {
        const raw = getStoreSetting(storeId, 'apk_meta');
        apk = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      } catch {
        apk = null;
      }
      const rollout = Boolean(apk && getStoreSetting(storeId, 'apk_rollout') === String(apk.versionCode));
      const tvs = listStoreUnitsWithState(storeId).filter((u) => u.kind !== 'PC');
      return {
        apk,
        rollout,
        tvOnline: tvs.filter((u) => u.onlineLan).length,
        tvTotal: tvs.length,
      };
    })
  );

  router.post(
    '/stores/:storeId/apk',
    requireAdminAuth,
    requireAnyPermission('media'),
    express.raw({ type: () => true, limit: '200mb' }),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new Error('File kosong');
      const info = inspectApk(req.body);
      if (info.package !== TV_PACKAGE) {
        throw new Error(`Bukan APK klien TV (${info.package}, seharusnya ${TV_PACKAGE})`);
      }

      const storeDir = safeResolveInside(CLOUD_APK_DIR, String(storeId));
      fs.mkdirSync(storeDir, { recursive: true });

      let prev: { file?: string; versionCode?: number } | null = null;
      try {
        const raw = getStoreSetting(storeId, 'apk_meta');
        prev = raw ? (JSON.parse(raw) as { file?: string; versionCode?: number }) : null;
      } catch {
        prev = null;
      }

      const file = `tv-client-v${info.versionCode}.apk`;
      const tmp = safeResolveInside(storeDir, `${file}.tmp`);
      const target = safeResolveInside(storeDir, file);
      fs.writeFileSync(tmp, req.body);
      fs.renameSync(tmp, target);

      if (prev?.file && prev.file !== file) {
        try {
          fs.unlinkSync(safeResolveInside(storeDir, path.basename(prev.file)));
        } catch {
          // ignore
        }
      }

      setStoreSetting(storeId, 'apk_meta', JSON.stringify({ ...info, file, uploadedTs: Date.now() }));
      const rollout = req.get('x-rollout') === '1';
      setStoreSetting(storeId, 'apk_rollout', rollout ? String(info.versionCode) : '');
      pushMasterDeltaToBridge(storeId, 0);

      return {
        ok: true,
        ...info,
        rollout,
        warning:
          prev?.versionCode && info.versionCode <= prev.versionCode
            ? 'versionCode tidak lebih besar dari APK sebelumnya'
            : '',
      };
    })
  );

  router.post(
    '/stores/:storeId/apk/rollout',
    requireAdminAuth,
    requireAnyPermission('media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const raw = getStoreSetting(storeId, 'apk_meta');
      const meta = raw ? (JSON.parse(raw) as { versionCode?: number }) : null;
      if (!meta?.versionCode) throw new Error('Belum ada APK diunggah');
      setStoreSetting(storeId, 'apk_rollout', req.body?.on ? String(meta.versionCode) : '');
      pushMasterDeltaToBridge(storeId, 0);
      return { ok: true, rollout: Boolean(req.body?.on) };
    })
  );

  router.delete(
    '/stores/:storeId/apk',
    requireAdminAuth,
    requireAnyPermission('media'),
    wrap((req) => {
      const storeId = req.admin!.storeId;
      const storeDir = safeResolveInside(CLOUD_APK_DIR, String(storeId));
      try {
        const raw = getStoreSetting(storeId, 'apk_meta');
        const meta = raw ? (JSON.parse(raw) as { file?: string }) : null;
        if (meta?.file) fs.unlinkSync(safeResolveInside(storeDir, path.basename(meta.file)));
      } catch {
        // ignore
      }
      setStoreSetting(storeId, 'apk_meta', '');
      setStoreSetting(storeId, 'apk_rollout', '');
      pushMasterDeltaToBridge(storeId, 0);
      return { ok: true };
    })
  );

  return router;
}
