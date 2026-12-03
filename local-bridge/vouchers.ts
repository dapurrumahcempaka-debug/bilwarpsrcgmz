import type { BridgeBilling, BridgeUnitRow } from './billing.ts';
import type { BridgeDbContext } from './db.ts';

interface VoucherRow {
  uuid: string;
  code: string;
  minutes: number;
  price: number;
  category_uuid: string | null;
  expires_ts: number | null;
  used_ts: number | null;
}

const normalize = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function createBridgeVouchers(ctx: BridgeDbContext, billing: BridgeBilling) {
  const { db } = ctx;

  function redeem(unitUuid: string, rawCode: string, commandId: string | null = null) {
    const code = normalize(rawCode);
    if (code.length !== 8) throw new Error('Kode voucher tidak valid');

    const v = db
      .prepare<VoucherRow>('SELECT * FROM vouchers WHERE code = ? AND deleted_at IS NULL')
      .get(code);
    if (!v) throw new Error('Kode voucher tidak ditemukan');
    if (v.used_ts) throw new Error('Voucher sudah dipakai');
    if (v.expires_ts && v.expires_ts < Date.now()) throw new Error('Voucher sudah kadaluarsa');

    const unit = db.prepare<BridgeUnitRow>('SELECT * FROM units WHERE uuid = ?').get(unitUuid);
    if (!unit) throw new Error('Unit tidak dikenal');
    if (v.category_uuid && v.category_uuid !== unit.category_uuid) {
      throw new Error('Voucher tidak berlaku untuk unit ini');
    }

    const now = Date.now();
    const tx = db.transaction(() => {
      if (billing.activeSession(unitUuid)) {
        billing.extend(unitUuid, v.minutes, { costOverride: v.price, commandId });
      } else {
        billing.startSession(unitUuid, v.minutes, {
          payMethod: 'VOUCHER',
          costOverride: v.price,
          origin: 'voucher',
          commandId,
        });
      }

      const res = db
        .prepare('UPDATE vouchers SET used_ts = ?, used_unit_uuid = ?, used_unit_name = ?, updated_at = ? WHERE uuid = ? AND used_ts IS NULL')
        .run(now, unit.uuid, unit.name, now, v.uuid);
      if (res.changes !== 1) throw new Error('Voucher sudah dipakai');

      billing.enqueueOutbox(
        'voucher',
        'VOUCHER_REDEEMED',
        {
          voucherUuid: v.uuid,
          code,
          minutes: v.minutes,
          price: v.price,
          usedTs: now,
          unitUuid: unit.uuid,
          unitName: unit.name,
        },
        commandId,
        now
      );
    });

    tx();
    return { minutes: v.minutes };
  }

  return { redeem };
}
