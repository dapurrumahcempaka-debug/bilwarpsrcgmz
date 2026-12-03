import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { CLOUD_DATA_DIR, db } from './db.ts';
import {
  ALL_PERMISSIONS,
  type AuthRole,
  type EmployeeRow,
  type PermissionKey,
  type StoreRow,
} from './types.ts';

function loadOrCreateFallbackKey(): Buffer {
  const secretPath = path.join(CLOUD_DATA_DIR, '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const hex = fs.readFileSync(secretPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // ignore read error and generate new key
  }
  const key = crypto.randomBytes(32);
  try {
    fs.writeFileSync(secretPath, key.toString('hex'), { mode: 0o600 });
  } catch {
    // ignore if filesystem is read-only
  }
  return key;
}

const FALLBACK_SIGNING_KEY = loadOrCreateFallbackKey();

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET;
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return FALLBACK_SIGNING_KEY;
}

export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, stored: string): boolean {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(String(plain), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function hashApiToken(token: string): string {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function generateBridgeToken(): { token: string; hash: string; prefix: string } {
  const raw = crypto.randomBytes(24).toString('base64url');
  const token = `brg_${raw}`;
  return {
    token,
    hash: hashApiToken(token),
    prefix: token.slice(0, 10),
  };
}

export function generateClientToken(): { token: string; hash: string } {
  const raw = crypto.randomBytes(20).toString('base64url');
  const token = `unit_${raw}`;
  return {
    token,
    hash: hashApiToken(token),
  };
}

export interface AdminTokenPayload {
  sub: 'admin';
  role: AuthRole;
  employeeUuid?: string;
  username: string;
  displayName: string;
  roleLabel: string;
  permissions: PermissionKey[];
  storeId: number;
  storeUuid: string;
  storeCode: string;
  exp: number;
}

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);

export function sanitizePermissions(raw: unknown): PermissionKey[] {
  if (!Array.isArray(raw)) return [];
  const out: PermissionKey[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const k = String(item || '').trim();
    if (PERMISSION_SET.has(k) && !seen.has(k)) {
      seen.add(k);
      out.push(k as PermissionKey);
    }
  }
  return out;
}

export function parseStoredPermissions(jsonText: string): PermissionKey[] {
  try {
    return sanitizePermissions(JSON.parse(jsonText));
  } catch {
    return [];
  }
}

export function signSessionToken(
  payload: Omit<AdminTokenPayload, 'exp' | 'role' | 'username' | 'displayName' | 'roleLabel' | 'permissions'> & {
    role?: AuthRole;
    employeeUuid?: string;
    username?: string;
    displayName?: string;
    roleLabel?: string;
    permissions?: PermissionKey[];
  },
  ttlMs = 12 * 3600 * 1000
): string {
  const role: AuthRole = payload.role === 'employee' ? 'employee' : 'owner';
  const full: AdminTokenPayload = {
    sub: 'admin',
    role,
    employeeUuid: payload.employeeUuid,
    username: payload.username || (role === 'owner' ? 'owner' : ''),
    displayName: payload.displayName || (role === 'owner' ? 'Owner / Admin' : 'Pegawai'),
    roleLabel: payload.roleLabel || (role === 'owner' ? 'Pemilik' : 'Kasir'),
    permissions: role === 'owner' ? [...ALL_PERMISSIONS] : sanitizePermissions(payload.permissions),
    storeId: payload.storeId,
    storeUuid: payload.storeUuid,
    storeCode: payload.storeCode,
    exp: Date.now() + ttlMs,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string): AdminTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningKey()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AdminTokenPayload;
    if (!decoded || decoded.sub !== 'admin' || !decoded.storeId || Date.now() > decoded.exp) {
      return null;
    }
    const role: AuthRole = decoded.role === 'employee' ? 'employee' : 'owner';
    return {
      ...decoded,
      role,
      username: decoded.username || (role === 'owner' ? 'owner' : ''),
      displayName: decoded.displayName || (role === 'owner' ? 'Owner / Admin' : 'Pegawai'),
      roleLabel: decoded.roleLabel || (role === 'owner' ? 'Pemilik' : 'Kasir'),
      permissions: role === 'owner' ? [...ALL_PERMISSIONS] : sanitizePermissions(decoded.permissions),
    };
  } catch {
    return null;
  }
}

export function resolveLiveAdminSession(token: string): AdminTokenPayload | null {
  const payload = verifySessionToken(token);
  if (!payload) return null;

  const storeExists = db
    .prepare<{ id: number }>('SELECT id FROM stores WHERE id = ? AND is_active = 1')
    .get(payload.storeId);
  if (!storeExists) return null;

  if (payload.role === 'employee') {
    if (!payload.employeeUuid) return null;
    const emp = db
      .prepare<EmployeeRow>(
        'SELECT * FROM employees WHERE uuid = ? AND store_id = ? AND deleted_at IS NULL AND is_active = 1'
      )
      .get(payload.employeeUuid, payload.storeId);
    if (!emp) return null;
    return {
      ...payload,
      username: emp.username,
      displayName: emp.display_name,
      roleLabel: emp.role_label || 'Kasir',
      permissions: parseStoredPermissions(emp.permissions),
    };
  }

  return payload;
}

export function extractBearer(authHeader: string | undefined): string {
  if (!authHeader) return '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export function authenticateBridgeCredentials(storeIdentifier: string, token: string): StoreRow | null {
  if (!storeIdentifier || !token) return null;
  const store = db
    .prepare<StoreRow>('SELECT * FROM stores WHERE (uuid = ? OR code = ?) AND is_active = 1')
    .get(storeIdentifier.trim(), storeIdentifier.trim());
  if (!store || !store.bridge_token_hash) return null;
  const candidateHash = Buffer.from(hashApiToken(token), 'hex');
  const storedHash = Buffer.from(store.bridge_token_hash, 'hex');
  if (candidateHash.length !== storedHash.length) return null;
  if (!crypto.timingSafeEqual(candidateHash, storedHash)) return null;
  return store;
}

export interface AuthedRequest extends Request {
  admin?: AdminTokenPayload;
  bridgeStore?: StoreRow;
}

export function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearer(req.get('authorization'));
  const payload = resolveLiveAdminSession(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi login tidak valid atau kedaluwarsa' });
    return;
  }
  const paramStoreId = req.params.storeId;
  if (paramStoreId && paramStoreId !== payload.storeUuid && paramStoreId !== String(payload.storeId)) {
    res.status(403).json({ error: 'Akses ke toko ini ditolak' });
    return;
  }
  req.admin = payload;
  next();
}

export function hasAnyPermission(admin: AdminTokenPayload | undefined, perms: PermissionKey[]): boolean {
  if (!admin) return false;
  if (admin.role === 'owner') return true;
  return perms.some((p) => admin.permissions.includes(p));
}

export function requireAnyPermission(...perms: PermissionKey[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!hasAnyPermission(req.admin, perms)) {
      res.status(403).json({ error: 'Akun Anda tidak memiliki izin untuk mengakses fitur ini' });
      return;
    }
    next();
  };
}

export function requireBridgeAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const storeIdentifier = req.get('x-store-id') || '';
  const token = extractBearer(req.get('authorization'));
  const store = authenticateBridgeCredentials(storeIdentifier, token);
  if (!store) {
    res.status(401).json({ error: 'Token atau Store ID Local Bridge tidak valid' });
    return;
  }
  req.bridgeStore = store;
  next();
}

export function verifyStoreAdminPasscode(store: StoreRow, passcode: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE;
  if (envPass && envPass.length > 0) {
    const a = Buffer.from(String(passcode));
    const b = Buffer.from(envPass);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return verifySecret(passcode, store.admin_pin_hash);
}
