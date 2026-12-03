export type UnitKind = 'TV' | 'PC';
export type PayMethod = 'TUNAI' | 'QRIS' | 'MEMBER' | 'VOUCHER';
export type CommandAction =
  | 'START_SESSION'
  | 'EXTEND_SESSION'
  | 'PAUSE_SESSION'
  | 'RESUME_SESSION'
  | 'ADD_ITEM'
  | 'STOP_SESSION'
  | 'LOCK_UNIT'
  | 'UNLOCK_UNIT'
  | 'REDEEM_VOUCHER'
  | 'PUSH_SETTINGS'
  | 'PUSH_MEDIA'
  | 'PUSH_APK';

export type CommandStatus = 'pending' | 'dispatched' | 'acked' | 'rejected' | 'expired';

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

export const ALL_PERMISSIONS: PermissionKey[] = [
  'rental',
  'units_manage',
  'active',
  'fnb',
  'member',
  'tariff',
  'voucher',
  'media',
  'report',
  'settings',
  'employees',
  'drive',
];

export type AuthRole = 'owner' | 'employee';

export interface EmployeeRow {
  id: number;
  uuid: string;
  store_id: number;
  username: string;
  display_name: string;
  role_label: string;
  password_hash: string;
  permissions: string;
  is_active: number;
  last_login_at: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface StoreRow {
  id: number;
  uuid: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  admin_pin_hash: string;
  bridge_token_hash: string;
  bridge_token_prefix: string;
  is_active: number;
  created_at: number;
  updated_at: number;
}

export interface UnitRow {
  id: number;
  uuid: string;
  store_id: number;
  name: string;
  kind: UnitKind;
  local_ip: string;
  category_uuid: string | null;
  category_name?: string | null;
  client_token_hash: string | null;
  online_lan: number;
  is_locked: number;
  app_version_code: number | null;
  app_version_name: string | null;
  update_status: string | null;
  last_client_seen_at: number | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface SessionRow {
  id: number;
  uuid: string;
  store_id: number;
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
  pay_method: string | null;
  closed_ts: number | null;
  cashier: string | null;
  origin: 'cloud' | 'lan' | 'voucher';
  version: number;
  updated_at: number;
}

export interface BridgeSnapshotUnit {
  unitUuid?: string;
  name: string;
  kind: UnitKind;
  localIp?: string;
  categoryUuid?: string | null;
  categoryName?: string | null;
  onlineLan: boolean;
  locked: boolean;
  appVersion?: { code: number; name: string } | null;
  updateStatus?: string;
  lastSeenAt?: number;
  session: {
    sessionUuid: string;
    memberUuid?: string | null;
    startTs: number;
    endTs: number;
    remainingMs: number;
    paused: boolean;
    totalMinutes: number;
    rentalCost: number;
    fnbCost: number;
    payMethod?: string | null;
    cashier?: string | null;
    origin?: 'cloud' | 'lan' | 'voucher';
    version?: number;
  } | null;
}

export interface BridgeSyncEvent {
  event_uuid: string;
  command_id?: string | null;
  entity_type: string;
  action: string;
  occurred_at: number;
  payload: Record<string, unknown>;
}

export interface CommandRow {
  id: number;
  command_id: string;
  store_id: number;
  unit_uuid: string | null;
  action: CommandAction;
  payload: string;
  status: CommandStatus;
  error_message: string | null;
  created_by: string | null;
  created_at: number;
  expires_at: number;
  acked_at: number | null;
}
