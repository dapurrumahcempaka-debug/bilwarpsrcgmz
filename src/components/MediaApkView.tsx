import { useEffect, useState } from 'react';
import { Image, Smartphone, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../api.ts';
import { ClientInstallGuide } from './ClientInstallGuide.tsx';

interface MediaApkViewProps {
  token: string;
  storeId: number;
  storeUuid: string;
  onToast: (msg: string) => void;
}

interface ApkMeta {
  package: string;
  versionCode: number;
  versionName: string;
  size: number;
  sha256: string;
  file: string;
  uploadedTs: number;
}

const THEMES = [
  { id: 'biru', label: 'Biru Cyan' },
  { id: 'merah', label: 'Merah Crimson' },
  { id: 'hijau', label: 'Hijau Emerald' },
  { id: 'ungu', label: 'Ungu Violet' },
  { id: 'emas', label: 'Emas Amber' },
];

export function MediaApkView({ token, storeId, storeUuid, onToast }: MediaApkViewProps) {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [apkState, setApkState] = useState<{
    apk: ApkMeta | null;
    rollout: boolean;
    tvOnline: number;
    tvTotal: number;
  }>({ apk: null, rollout: false, tvOnline: 0, tvTotal: 0 });
  const [uploadingSlot, setUploadingSlot] = useState<string>('');
  const [uploadingApk, setUploadingApk] = useState(false);

  async function load() {
    try {
      const [setRes, apkRes] = await Promise.all([
        apiFetch<Record<string, string>>(`/stores/${storeUuid}/settings`, token),
        apiFetch<{ apk: ApkMeta | null; rollout: boolean; tvOnline: number; tvTotal: number }>(
          `/stores/${storeUuid}/apk`,
          token
        ),
      ]);
      setSettings(setRes);
      setApkState(apkRes);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat media & APK');
    }
  }

  useEffect(() => {
    void load();
  }, [storeUuid, token]);

  async function uploadMedia(slot: 'lock' | 'start' | 'end', file: File) {
    setUploadingSlot(slot);
    try {
      await apiFetch(`/stores/${storeUuid}/media/${slot}`, token, {
        method: 'POST',
        rawBody: file,
        headers: { 'x-filename': encodeURIComponent(file.name) },
      });
      onToast(`Media ${slot} diunggah & disinkronkan ke Bridge`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunggah media');
    } finally {
      setUploadingSlot('');
    }
  }

  async function deleteMedia(slot: 'lock' | 'start' | 'end') {
    try {
      await apiFetch(`/stores/${storeUuid}/media/${slot}`, token, { method: 'DELETE' });
      onToast(`Media ${slot} dihapus`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus media');
    }
  }

  async function saveLayoutAndTheme(e: React.FormEvent) {
    e.preventDefault();
    const payload: Record<string, string> = {
      client_theme: settings.client_theme || 'biru',
      lay_title: settings.lay_title || '100',
      lay_text: settings.lay_text || '100',
      lay_vfont: settings.lay_vfont || '100',
      lay_vwidth: settings.lay_vwidth || '100',
      lay_vbtn: settings.lay_vbtn || '100',
      lay_tx: settings.lay_tx || '50',
      lay_ty: settings.lay_ty || '36',
      lay_vx: settings.lay_vx || '50',
      lay_vy: settings.lay_vy || '66',
    };
    try {
      await apiFetch(`/stores/${storeUuid}/settings`, token, {
        method: 'POST',
        body: payload,
      });
      onToast('Tampilan & layout layar kunci disimpan');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan tampilan');
    }
  }

  async function uploadApk(file: File, rollout: boolean) {
    setUploadingApk(true);
    try {
      const res = await apiFetch<{ versionName: string; versionCode: number; warning?: string }>(
        `/stores/${storeUuid}/apk`,
        token,
        {
          method: 'POST',
          rawBody: file,
          headers: { 'x-rollout': rollout ? '1' : '0' },
        }
      );
      onToast(
        `APK v${res.versionName} (${res.versionCode}) diunggah${res.warning ? ` — ${res.warning}` : ''}`
      );
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Upload APK gagal');
    } finally {
      setUploadingApk(false);
    }
  }

  async function toggleRollout(on: boolean) {
    try {
      await apiFetch(`/stores/${storeUuid}/apk/rollout`, token, {
        method: 'POST',
        body: { on },
      });
      onToast(on ? 'Rollout OTA TV Client diaktifkan' : 'Rollout OTA dijeda');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah status rollout');
    }
  }

  async function deleteApk() {
    try {
      await apiFetch(`/stores/${storeUuid}/apk`, token, { method: 'DELETE' });
      onToast('APK dihapus');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus APK');
    }
  }

  const lockFile = settings.media_lock || '';
  const tx = Number(settings.lay_tx || 50);
  const ty = Number(settings.lay_ty || 36);
  const vx = Number(settings.lay_vx || 50);
  const vy = Number(settings.lay_vy || 66);

  return (
    <div className="space-y-6">
      {/* Media Slots */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Image className="w-4 h-4 text-blue-400" />
          <h2 className="text-sm font-semibold text-white">Media Layar Kunci & Video Sesi Klien</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {([
            { slot: 'lock' as const, label: 'Wallpaper Layar Kunci', accept: '.png,.jpg,.jpeg,.webp' },
            { slot: 'start' as const, label: 'Video Intro Mulai Sesi', accept: '.mp4,.webm,.ogv' },
            { slot: 'end' as const, label: 'Video Sesi Selesai', accept: '.mp4,.webm,.ogv' },
          ]).map((item) => {
            const current = settings[`media_${item.slot}`] || '';
            return (
              <div key={item.slot} className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-white">{item.label}</span>
                  {current && (
                    <button
                      type="button"
                      onClick={() => void deleteMedia(item.slot)}
                      className="text-slate-400 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="text-xs font-mono-tabular text-slate-400 truncate">
                  {current || 'Belum ada file'}
                </div>
                {current && item.slot === 'lock' && (
                  <img
                    src={`/media/${storeId}/${current}`}
                    alt="Preview Lock Screen"
                    className="w-full h-24 object-cover rounded border border-slate-800"
                  />
                )}
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-white cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingSlot === item.slot ? 'Mengunggah...' : 'Pilih & Upload'}
                  <input
                    type="file"
                    accept={item.accept}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadMedia(item.slot, file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            );
          })}
        </div>
      </div>

      {/* Layout Sliders & Theme Preview */}
      <form onSubmit={saveLayoutAndTheme} className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Tema & Tata Letak Layar Kunci (PC & TV)</h2>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer"
          >
            Simpan Tampilan
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Tema Warna Overlay Klien</label>
              <select
                value={settings.client_theme || 'biru'}
                onChange={(e) => setSettings((s) => ({ ...s, client_theme: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                {THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {([
                { key: 'lay_title', label: 'Skala Judul (%)', min: 50, max: 250, def: 100 },
                { key: 'lay_text', label: 'Skala Teks (%)', min: 50, max: 250, def: 100 },
                { key: 'lay_vfont', label: 'Font Voucher (%)', min: 50, max: 250, def: 100 },
                { key: 'lay_vwidth', label: 'Lebar Input Voucher (%)', min: 50, max: 250, def: 100 },
                { key: 'lay_tx', label: 'Posisi Teks X (%)', min: 10, max: 90, def: 50 },
                { key: 'lay_ty', label: 'Posisi Teks Y (%)', min: 10, max: 90, def: 36 },
                { key: 'lay_vx', label: 'Posisi Voucher X (%)', min: 10, max: 90, def: 50 },
                { key: 'lay_vy', label: 'Posisi Voucher Y (%)', min: 10, max: 90, def: 66 },
              ]).map((sl) => {
                const val = Number(settings[sl.key] || sl.def);
                return (
                  <div key={sl.key}>
                    <div className="flex justify-between text-xs text-slate-400 mb-1">
                      <span>{sl.label}</span>
                      <span className="font-mono-tabular text-slate-200">{val}%</span>
                    </div>
                    <input
                      type="range"
                      min={sl.min}
                      max={sl.max}
                      value={val}
                      onChange={(e) => setSettings((s) => ({ ...s, [sl.key]: e.target.value }))}
                      className="w-full accent-blue-500"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* 16:9 Live Preview */}
          <div className="lg:col-span-6">
            <div className="text-xs text-slate-400 mb-1.5">Pratinjau 16:9 Layar Kunci</div>
            <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-slate-800 bg-[#05080f]">
              {lockFile && (
                <img
                  src={`/media/${storeId}/${lockFile}`}
                  alt="Preview"
                  className="absolute inset-0 w-full h-full object-cover opacity-50"
                />
              )}
              <div
                style={{ left: `${tx}%`, top: `${ty}%`, transform: 'translate(-50%, -50%)' }}
                className="absolute text-center pointer-events-none"
              >
                <div className="text-base font-bold text-white tracking-tight">
                  {settings.rental_name || 'RC Game Zone'}
                </div>
                <div className="text-[11px] text-slate-300">Unit Terkunci — Hubungi Kasir atau Masukkan Voucher</div>
              </div>
              <div
                style={{ left: `${vx}%`, top: `${vy}%`, transform: 'translate(-50%, -50%)' }}
                className="absolute bg-[#0b1120]/90 border border-slate-700 rounded-md px-3 py-1.5 flex items-center gap-2 pointer-events-none"
              >
                <span className="text-[10px] font-mono-tabular text-slate-400">XXXX-XXXX</span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-blue-600 text-white font-medium">PAKAI</span>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* Android TV APK OTA Rollout */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Update OTA APK TV Client (Android)</h2>
          </div>
          <span className="text-xs font-mono-tabular text-slate-400">
            TV Online via LAN: {apkState.tvOnline} / {apkState.tvTotal}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 bg-[#0b1120] border border-slate-800 rounded-lg p-4">
          <div className="space-y-1">
            {apkState.apk ? (
              <>
                <div className="text-sm font-medium text-white font-mono-tabular">
                  v{apkState.apk.versionName} (code {apkState.apk.versionCode}) ·{' '}
                  {(apkState.apk.size / 1024 / 1024).toFixed(2)} MB
                </div>
                <div className="text-xs text-slate-400 font-mono-tabular truncate max-w-md">
                  SHA256: {apkState.apk.sha256}
                </div>
              </>
            ) : (
              <div className="text-sm text-slate-400">Belum ada file APK TV Client diunggah.</div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploadingApk ? 'Memverifikasi APK...' : 'Upload APK (.apk)'}
              <input
                type="file"
                accept=".apk"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadApk(file, true);
                  e.target.value = '';
                }}
              />
            </label>

            {apkState.apk && (
              <>
                <button
                  type="button"
                  onClick={() => void toggleRollout(!apkState.rollout)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                    apkState.rollout
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  {apkState.rollout ? 'Rollout OTA: AKTIF' : 'Aktifkan Rollout OTA'}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteApk()}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-red-900/60 text-slate-300 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <ClientInstallGuide defaultTab="tv" />
    </div>
  );
}
