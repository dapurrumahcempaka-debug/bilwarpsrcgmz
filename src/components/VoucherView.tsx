import { useEffect, useState } from 'react';
import { Check, Copy, Ticket, Trash2 } from 'lucide-react';
import { apiFetch, formatRp } from '../api.ts';
import type { CategoryRow, VoucherRow } from '../types.ts';

interface VoucherViewProps {
  token: string;
  storeUuid: string;
  onToast: (msg: string) => void;
}

export function VoucherView({ token, storeUuid, onToast }: VoucherViewProps) {
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [minutes, setMinutes] = useState('60');
  const [count, setCount] = useState('5');
  const [price, setPrice] = useState('10000');
  const [expiresDays, setExpiresDays] = useState('7');
  const [categoryUuid, setCategoryUuid] = useState('');
  const [note, setNote] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'aktif' | 'terpakai' | 'kadaluarsa'>('all');
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [copiedAll, setCopiedAll] = useState(false);

  async function load() {
    try {
      const [vs, cats] = await Promise.all([
        apiFetch<VoucherRow[]>(`/stores/${storeUuid}/vouchers`, token),
        apiFetch<CategoryRow[]>(`/stores/${storeUuid}/categories`, token),
      ]);
      setVouchers(vs);
      setCategories(cats);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat voucher');
    }
  }

  useEffect(() => {
    void load();
  }, [storeUuid, token]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ codes: string[] }>(`/stores/${storeUuid}/vouchers`, token, {
        method: 'POST',
        body: {
          minutes: Number(minutes),
          count: Number(count),
          price: Number(price) || 0,
          expiresDays: Number(expiresDays) || 0,
          category_uuid: categoryUuid || null,
          note,
        },
      });
      setGeneratedCodes(res.codes);
      onToast(`${res.codes.length} voucher dibuat & dikirim ke Local Bridge`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat voucher');
    }
  }

  async function handleDelete(voucherUuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/vouchers/${voucherUuid}`, token, { method: 'DELETE' });
      onToast('Voucher dihapus');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus voucher');
    }
  }

  const visible = vouchers.filter((v) => (filterStatus === 'all' ? true : v.status === filterStatus));
  const activeCount = vouchers.filter((v) => v.status === 'aktif').length;
  const usedCount = vouchers.filter((v) => v.status === 'terpakai').length;

  return (
    <div className="space-y-6">
      <form onSubmit={handleGenerate} className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Ticket className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-white">Generate Batch Voucher (Redeem via Klien LAN)</h2>
          </div>
          <span className="text-xs text-slate-400 font-mono-tabular">
            Aktif: {activeCount} · Terpakai: {usedCount}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Durasi (Menit)</label>
            <input
              type="number"
              required
              min={1}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Jumlah Kode</label>
            <input
              type="number"
              required
              min={1}
              max={200}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nilai Jual (Rp)</label>
            <input
              type="number"
              min={0}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Kadaluarsa (Hari, 0=Bebas)</label>
            <input
              type="number"
              min={0}
              value={expiresDays}
              onChange={(e) => setExpiresDays(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Kategori Unit</label>
            <select
              value={categoryUuid}
              onChange={(e) => setCategoryUuid(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            >
              <option value="">Semua Unit</option>
              {categories.map((c) => (
                <option key={c.uuid} value={c.uuid}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Catatan</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Promo weekend"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
          >
            Buat Voucher
          </button>
        </div>

        {generatedCodes.length > 0 && (
          <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-emerald-400">
                Kode Voucher Baru ({generatedCodes.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(generatedCodes.join('\n'));
                  setCopiedAll(true);
                  setTimeout(() => setCopiedAll(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedAll ? 'Disalin' : 'Salin Semua'}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 font-mono-tabular text-xs text-white">
              {generatedCodes.map((c) => (
                <div key={c} className="px-2.5 py-1.5 rounded bg-[#111827] border border-slate-800 text-center">
                  {c}
                </div>
              ))}
            </div>
          </div>
        )}
      </form>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">Daftar Voucher</h3>
          <div className="flex items-center gap-1.5 text-xs">
            {(['all', 'aktif', 'terpakai', 'kadaluarsa'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`px-3 py-1.5 rounded-md capitalize whitespace-nowrap cursor-pointer ${
                  filterStatus === st
                    ? 'bg-blue-600 text-white'
                    : 'bg-[#0b1120] text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {st === 'all' ? 'Semua' : st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Kode</th>
                <th className="px-5 py-3 font-medium">Durasi</th>
                <th className="px-5 py-3 font-medium text-right">Harga</th>
                <th className="px-5 py-3 font-medium">Kategori</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Dipakai Unit</th>
                <th className="px-5 py-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    Tidak ada voucher pada filter ini.
                  </td>
                </tr>
              ) : (
                visible.map((v) => (
                  <tr key={v.uuid} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-mono-tabular font-semibold text-white">{v.code}</td>
                    <td className="px-5 py-3 font-mono-tabular text-slate-300">{v.minutes} menit</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-slate-300">{formatRp(v.price)}</td>
                    <td className="px-5 py-3 text-slate-400">{v.category || 'Semua'}</td>
                    <td className="px-5 py-3 font-mono-tabular text-xs">
                      <span
                        className={
                          v.status === 'aktif'
                            ? 'text-emerald-400'
                            : v.status === 'terpakai'
                            ? 'text-slate-400'
                            : 'text-amber-400'
                        }
                      >
                        {v.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-400 text-xs">
                      {v.used_unit_name
                        ? `${v.used_unit_name} (${v.used_ts ? new Date(v.used_ts).toLocaleString('id-ID') : ''})`
                        : v.expires_ts
                        ? `Exp ${new Date(v.expires_ts).toLocaleDateString('id-ID')}`
                        : 'Tanpa batas'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDelete(v.uuid)}
                        className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
