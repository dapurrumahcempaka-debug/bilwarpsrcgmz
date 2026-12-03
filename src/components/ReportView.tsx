import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { apiFetch, formatRp } from '../api.ts';
import type { ReportResponse } from '../types.ts';

interface ReportViewProps {
  token: string;
  storeUuid: string;
  onToast: (msg: string) => void;
}

function toInputDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function ReportView({ token, storeUuid, onToast }: ReportViewProps) {
  const [fromDate, setFromDate] = useState(() => toInputDate(Date.now()));
  const [toDate, setToDate] = useState(() => toInputDate(Date.now()));
  const [report, setReport] = useState<ReportResponse>({
    rows: [],
    rental: 0,
    fnb: 0,
    total: 0,
    count: 0,
  });

  async function loadReport() {
    try {
      const fromTs = new Date(`${fromDate}T00:00:00`).toISOString();
      const toTs = new Date(`${toDate}T23:59:59`).toISOString();
      const data = await apiFetch<ReportResponse>(
        `/stores/${storeUuid}/report?from=${encodeURIComponent(fromTs)}&to=${encodeURIComponent(toTs)}`,
        token
      );
      setReport(data);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat laporan');
    }
  }

  useEffect(() => {
    void loadReport();
  }, [storeUuid, token]);

  function exportCsv() {
    const header = ['Waktu Selesai', 'Unit', 'Durasi (Menit)', 'Rental', 'FnB', 'Total', 'Metode', 'Origin'];
    const lines = report.rows.map((r) => [
      new Date(r.closed_ts).toLocaleString('id-ID'),
      r.unit,
      String(r.total_minutes),
      String(r.rental_cost),
      String(r.fnb_cost),
      String((r.rental_cost || 0) + (r.fnb_cost || 0)),
      r.pay_method,
      r.origin,
    ]);
    const csv = [header, ...lines].map((cols) => cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-billing-${fromDate}-sd-${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Dari Tanggal</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Sampai Tanggal</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadReport()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white cursor-pointer"
          >
            Tampilkan
          </button>
        </div>

        <button
          type="button"
          onClick={exportCsv}
          disabled={report.rows.length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-sm text-white whitespace-nowrap cursor-pointer"
        >
          <Download className="w-4 h-4" /> Export CSV
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Transaksi Selesai</div>
          <div className="text-2xl font-semibold font-mono-tabular text-white mt-1">{report.count}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Pendapatan Rental</div>
          <div className="text-2xl font-semibold font-mono-tabular text-sky-400 mt-1">{formatRp(report.rental)}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Pendapatan FnB</div>
          <div className="text-2xl font-semibold font-mono-tabular text-amber-400 mt-1">{formatRp(report.fnb)}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Omzet</div>
          <div className="text-2xl font-semibold font-mono-tabular text-emerald-400 mt-1">{formatRp(report.total)}</div>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-slate-400" />
          <h3 className="text-sm font-semibold text-white">Rincian Sesi Selesai</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Waktu Selesai</th>
                <th className="px-5 py-3 font-medium">Unit</th>
                <th className="px-5 py-3 font-medium text-right">Durasi</th>
                <th className="px-5 py-3 font-medium text-right">Rental</th>
                <th className="px-5 py-3 font-medium text-right">FnB</th>
                <th className="px-5 py-3 font-medium text-right">Total</th>
                <th className="px-5 py-3 font-medium">Metode</th>
                <th className="px-5 py-3 font-medium">Sumber</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-slate-500">
                    Tidak ada transaksi pada rentang tanggal tersebut.
                  </td>
                </tr>
              ) : (
                report.rows.map((r) => (
                  <tr key={r.uuid} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-mono-tabular text-xs text-slate-400">
                      {new Date(r.closed_ts).toLocaleString('id-ID')}
                    </td>
                    <td className="px-5 py-3 font-medium text-white">{r.unit}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-slate-300">{r.total_minutes} mnt</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-slate-300">{formatRp(r.rental_cost)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-slate-300">{formatRp(r.fnb_cost)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-emerald-400 font-semibold">
                      {formatRp((r.rental_cost || 0) + (r.fnb_cost || 0))}
                    </td>
                    <td className="px-5 py-3 font-mono-tabular text-xs text-slate-300">{r.pay_method}</td>
                    <td className="px-5 py-3 font-mono-tabular text-xs text-slate-400 uppercase">{r.origin}</td>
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
