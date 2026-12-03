import { useEffect, useState } from 'react';
import { Plus, UserPlus } from 'lucide-react';
import { apiFetch, formatRp } from '../api.ts';
import type { MemberLogRow, MemberRow } from '../types.ts';

interface MemberViewProps {
  token: string;
  storeUuid: string;
  onToast: (msg: string) => void;
}

export function MemberView({ token, storeUuid, onToast }: MemberViewProps) {
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [logs, setLogs] = useState<MemberLogRow[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [topupInputs, setTopupInputs] = useState<Record<string, string>>({});

  async function load() {
    try {
      const [m, l] = await Promise.all([
        apiFetch<MemberRow[]>(`/stores/${storeUuid}/members`, token),
        apiFetch<MemberLogRow[]>(`/stores/${storeUuid}/member-log`, token),
      ]);
      setMembers(m);
      setLogs(l);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat data member');
    }
  }

  useEffect(() => {
    void load();
  }, [storeUuid, token]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/stores/${storeUuid}/members`, token, {
        method: 'POST',
        body: { name, phone },
      });
      setName('');
      setPhone('');
      onToast('Member ditambahkan & disinkronkan ke Bridge');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah member');
    }
  }

  async function handleTopup(memberUuid: string) {
    const amount = parseInt(topupInputs[memberUuid] || '20000', 10);
    if (!(amount > 0)) {
      onToast('Nominal top up harus lebih dari 0');
      return;
    }
    try {
      await apiFetch(`/stores/${storeUuid}/members/${memberUuid}/topup`, token, {
        method: 'POST',
        body: { amount },
      });
      setTopupInputs((prev) => ({ ...prev, [memberUuid]: '' }));
      onToast(`Top up ${formatRp(amount)} berhasil`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Top up gagal');
    }
  }

  const totalBalance = members.reduce((sum, m) => sum + (m.balance || 0), 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Member Aktif</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">{members.length}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Saldo Deposit</div>
          <div className="text-2xl font-semibold font-mono-tabular text-emerald-400 mt-1">{formatRp(totalBalance)}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Riwayat Transaksi Terakhir</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">{logs.length}</div>
        </div>
      </div>

      <form onSubmit={handleCreate} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <UserPlus className="w-4 h-4 text-blue-400" />
          <h2 className="text-sm font-semibold text-white">Daftarkan Member Baru</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nama Member</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama pelanggan"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">No. HP / WhatsApp</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Tambah Member
            </button>
          </div>
        </div>
      </form>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-white">Daftar Member & Top Up Saldo</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Nama</th>
                <th className="px-5 py-3 font-medium">No. HP</th>
                <th className="px-5 py-3 font-medium text-right">Saldo Deposit</th>
                <th className="px-5 py-3 font-medium text-right">Top Up Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {members.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                    Belum ada member terdaftar.
                  </td>
                </tr>
              ) : (
                members.map((m) => (
                  <tr key={m.uuid} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-medium text-white">{m.name}</td>
                    <td className="px-5 py-3 font-mono-tabular text-slate-400">{m.phone || '-'}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-emerald-400 font-semibold">
                      {formatRp(m.balance)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <input
                          type="number"
                          value={topupInputs[m.uuid] ?? ''}
                          onChange={(e) => setTopupInputs((prev) => ({ ...prev, [m.uuid]: e.target.value }))}
                          placeholder="20000"
                          className="w-28 px-2.5 py-1.5 rounded bg-[#0b1120] border border-slate-700 text-xs font-mono-tabular text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleTopup(m.uuid)}
                          className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                        >
                          + Top Up
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-white">Log Mutasi Saldo Member</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Waktu</th>
                <th className="px-5 py-3 font-medium">Member</th>
                <th className="px-5 py-3 font-medium">Tipe</th>
                <th className="px-5 py-3 font-medium text-right">Nominal</th>
                <th className="px-5 py-3 font-medium">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    Belum ada riwayat mutasi saldo.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.uuid} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-mono-tabular text-xs text-slate-400">
                      {new Date(l.ts).toLocaleString('id-ID')}
                    </td>
                    <td className="px-5 py-3 text-white">{l.name}</td>
                    <td className="px-5 py-3 font-mono-tabular text-xs text-slate-300">{l.type}</td>
                    <td
                      className={`px-5 py-3 text-right font-mono-tabular ${
                        l.amount >= 0 ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {l.amount >= 0 ? `+${formatRp(l.amount)}` : formatRp(l.amount)}
                    </td>
                    <td className="px-5 py-3 text-slate-400 text-xs">{l.note || '-'}</td>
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
