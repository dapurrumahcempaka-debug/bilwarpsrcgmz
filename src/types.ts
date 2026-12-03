export type UnitKind = 'TV' | 'PC';

export type PermissionKey =
  | 'rental'
  | 'units_manage'
  | 'active'
  | 'fnb'
  | 'member'
  | 'tariff'
  | 'voucher'
  | 'media'
  | 'report'
  | 'settings'
  | 'employees'
  | 'drive';

export interface AuthUser {
  role: 'owner' | 'employee';
  employeeUuid?: string;
  username: string;
  displayName: string;
  roleLabel: string;
  permissions: PermissionKey[];
}

export interface EmployeeAccount {
  uuid: string;
  username: string;
  displayName: string;
  roleLabel: string;
  permissions: PermissionKey[];
  isActive: boolean;
  lastLoginAt: number | null;
  createdAt: number;
}

export interface ActiveSessionView {
  sessionUuid: string;
  unitUuid: string;
  unitName: string;
  memberUuid: string | null;
  start: number;
  end: number;
  paused: boolean;
  remainingMs: number;
  totalMinutes: number;
  rental: number;
  fnb: number;
  total: number;
  payMethod: string;
  origin: 'cloud' | 'lan' | 'voucher';
  version: number;
}

export interface UnitView {
  uuid: string;
  name: string;
  kind: UnitKind;
  localIp: string;
  categoryUuid: string | null;
  category: string;
  onlineLan: boolean;
  locked: boolean;
  appVersion: { code: number; name: string } | null;
  updateStatus: string;
  lastSeenAt: number | null;
  session: ActiveSessionView | null;
}

export interface BridgeSummary {
  bridgeOnline: boolean;
  pendingCommands: number;
  bridges: Array<{
    bridge_uuid: string;
    name: string;
    localIps: string[];
    local_port: number;
    app_version: string;
    status: 'online' | 'offline';
    last_heartbeat_at: number;
    last_sync_at: number;
  }>;
}

export interface StoreProfile {
  id: number;
  uuid: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  bridgeTokenPrefix: string;
  logoUrl?: string;
}

export interface CategoryRow {
  uuid: string;
  name: string;
  paket: number;
}

export interface PackageRow {
  uuid: string;
  category_uuid: string;
  minutes: number;
  price: number;
}

export interface PromoRow {
  uuid: string;
  min_minutes: number;
  bonus_minutes: number;
  category_uuid: string | null;
  category: string | null;
}

export interface FnbItemRow {
  uuid: string;
  name: string;
  category: string;
  cost: number;
  price: number;
  stock: number;
}

export interface MemberRow {
  uuid: string;
  name: string;
  phone: string;
  balance: number;
}

export interface MemberLogRow {
  uuid: string;
  ts: number;
  name: string;
  type: string;
  amount: number;
  note: string;
}

export interface VoucherRow {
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
  status: 'aktif' | 'terpakai' | 'kadaluarsa';
  note: string;
}

export interface CommandLogRow {
  command_id: string;
  unit_uuid: string | null;
  unit_name: string | null;
  action: string;
  payload: string;
  status: 'pending' | 'dispatched' | 'acked' | 'rejected' | 'expired';
  error_message: string;
  created_at: number;
  acked_at: number | null;
}

export interface ReportResponse {
  rows: Array<{
    uuid: string;
    unit: string;
    total_minutes: number;
    rental_cost: number;
    fnb_cost: number;
    pay_method: string;
    closed_ts: number;
    origin: string;
  }>;
  rental: number;
  fnb: number;
  total: number;
  count: number;
}
