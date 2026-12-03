import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiFetch, formatDuration, formatRp } from '../api.ts';
import type { CommandLogRow, UnitView } from '../types.ts';

interface ActiveAndQueueViewProps {
  token: string;
  storeUuid: string;
  units: UnitView[];
}

export function ActiveAndQueueView({ token, storeUuid, units }: ActiveAndQueueViewProps) {
  const [commands, setCommands] = useState<CommandLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const activeUnits = units.filter((u) => Boolean(u.session));

  async function loadCommands() {
    try {
      const list = await apiFetch<CommandLogRow[]>(`/stores/${storeUuid}/commands`, token);
      setCommands(list);
    } catch {
      // handled by global unauthorized handler or next poll
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCommands();
    const id = setInterval(() => void loadCommands(), 5000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(id);
      clearInterval(tick);
    };
  }, [storeUuid, token]);

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Sesi Sedang Berjalan</h2>
          <span className="text-xs text-slate-400 font-mono-tabular">{activeUnits.length} aktif</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Unit</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Asal</th>
                <th className="px-5 py-3 font-medium">Mulai</th>
                <th className="px-5 py-3 font-medium text-right">Sisa Waktu</th>
                <th className="px-5 py-3 font-medium text-right">Rental</th>
                <th className="px-5 py-3 font-medium text-right">FnB</th>
                <th className="px-5 py-3 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {activeUnits.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-slate-500">
                    Tidak ada sesi aktif saat ini.
                  </td>
                </tr>
              ) : (
                activeUnits.map((u) => {
                  const s = u.session!;
                  const rem = s.paused ? s.remainingMs : Math.max(0, s.end - now);
                  return (
                    <tr key={u.uuid} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3 font-medium text-white">{u.name}</td>
                      <td className="px-5 py-3 text-slate-300">{s.paused ? 'Pause' : 'Berjalan'}</td>
                      <td className="px-5 py-3 text-slate-400 uppercase text-xs">{s.origin}</td>
                      <td className="px-5 py-3 text-slate-400 font-mono-tabular">
                        {new Date(s.start).toLocaleTimeString('id-ID')}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular text-blue-300 font-semibold">
                        {formatDuration(rem)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular">{formatRp(s.rental)}</td>
                      <td className="px-5 py-3 text-right font-mono-tabular">{formatRp(s.fnb)}</td>
                      <td className="px-5 py-3 text-right font-mono-tabular font-semibold text-white">
                        {formatRp(s.total)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Antrean Perintah ke Local Bridge</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Audit pengiriman perintah jarak jauh beserta status konfirmasi idempoten dari toko.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadCommands()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Waktu</th>
                <th className="px-5 py-3 font-medium">Unit</th>
                <th className="px-5 py-3 font-medium">Aksi</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-slate-500">
                    Memuat antrean perintah...
                  </td>
                </tr>
              ) : commands.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    Belum ada perintah tercatat.
                  </td>
                </tr>
              ) : (
                commands.map((c) => {
                  const statusTone =
                    c.status === 'acked'
                      ? 'text-emerald-400'
                      : c.status === 'rejected' || c.status === 'expired'
                        ? 'text-red-400'
                        : 'text-amber-400';
                  return (
                    <tr key={c.command_id} className="hover:bg-slate-800/30">
                      <td className="px-5 py-2.5 text-xs text-slate-400 font-mono-tabular">
                        {new Date(c.created_at).toLocaleString('id-ID')}
                      </td>
                      <td className="px-5 py-2.5 text-slate-200">{c.unit_name || '-'}</td>
                      <td className="px-5 py-2.5 font-mono-tabular text-xs text-slate-300">{c.action}</td>
                      <td className={`px-5 py-2.5 text-xs font-semibold uppercase ${statusTone}`}>
                        {c.status}
                      </td>
                      <td className="px-5 py-2.5 text-xs text-slate-400">
                        {c.error_message || (c.acked_at ? `Selesai ${new Date(c.acked_at).toLocaleTimeString('id-ID')}` : 'Menunggu')}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
