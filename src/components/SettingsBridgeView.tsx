import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Network, RefreshCw, Shield, Sparkles, Trash2, Upload, Wrench } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { BridgeSummary, StoreProfile } from '../types.ts';
import { ClientInstallGuide } from './ClientInstallGuide.tsx';
import { StoreLogo } from './StoreLogo.tsx';

interface SettingsBridgeViewProps {
  token: string;
  store: StoreProfile;
  bridge: BridgeSummary;
  onStoreUpdated: (patch: Partial<StoreProfile>) => void;
  onToast: (msg: string) => void;
}

export function SettingsBridgeView({
  token,
  store,
  bridge,
  onStoreUpdated,
  onToast,
}: SettingsBridgeViewProps) {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [rotatedToken, setRotatedToken] = useState<string>('');
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  async function load() {
    try {
      const res = await apiFetch<Record<string, string> & { bridge?: BridgeSummary }>(
        `/stores/${store.uuid}/settings`,
        token
      );
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(res)) {
        if (typeof v === 'string') clean[k] = v;
      }
      setSettings(clean);
    } catch (err) {
      if (!(err instanceof Error && /Sesi login/.test(err.message))) {
        onToast(err instanceof Error ? err.message : 'Gagal memuat pengaturan');
      }
    }
  }

  useEffect(() => {
    void load();
  }, [store.uuid, token]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/stores/${store.uuid}/settings`, token, {
        method: 'POST',
        body: {
          rental_name: settings.rental_name || store.name,
          base_rate_hour: settings.base_rate_hour || '10000',
          client_warn_minutes: settings.client_warn_minutes || '5',
          client_power_needs_pin: settings.client_power_needs_pin || '0',
          client_admin_pin: settings.client_admin_pin || '1234',
        },
      });
      onToast('Pengaturan disimpan & dikirim ke Local Bridge');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan');
    }
  }

  async function toggleInstallMode(on: boolean) {
    try {
      const res = await apiFetch<{ until: number }>(`/stores/${store.uuid}/client-install-mode`, token, {
        method: 'POST',
        body: { on },
      });
      setSettings((s) => ({ ...s, client_install_until: String(res.until || 0) }));
      onToast(on ? 'Mode install klien aktif selama 15 menit' : 'Mode install dimatikan');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah mode install');
    }
  }

  async function rotateBridgeToken() {
    try {
      const res = await apiFetch<{ bridgeToken: string; prefix: string }>(
        `/stores/${store.uuid}/bridge-token/rotate`,
        token,
        { method: 'POST' }
      );
      setRotatedToken(res.bridgeToken);
      onToast('Token Local Bridge baru dibuat. Perbarui bridge-config.json di PC kasir.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal merotasi token Bridge');
    }
  }

  async function uploadLogo(file: File) {
    setUploadingLogo(true);
    try {
      const res = await apiFetch<{ ok: boolean; file: string; logoUrl?: string }>(
        `/stores/${store.uuid}/media/logo`,
        token,
        {
          method: 'POST',
          rawBody: file,
          headers: { 'x-filename': encodeURIComponent(file.name) },
        }
      );
      onStoreUpdated({ logoUrl: res.logoUrl || '' });
      setSettings((s) => ({ ...s, media_logo: res.file || '' }));
      onToast('Logo Rental PS diunggah — semua logo otomatis diperbarui dengan efek berkilau');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunggah logo');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function resetLogo() {
    try {
      await apiFetch(`/stores/${store.uuid}/media/logo`, token, { method: 'DELETE' });
      onStoreUpdated({ logoUrl: '' });
      setSettings((s) => ({ ...s, media_logo: '' }));
      onToast('Logo dikembalikan ke bawaan default');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus logo');
    }
  }

  const installUntil = Number(settings.client_install_until || 0);
  const installActive = installUntil > Date.now();

  const bridgeConfigTemplate = JSON.stringify(
    {
      onlineServerUrl: window.location.origin,
      storeId: store.code,
      bridgeToken: rotatedToken || `<MASUKKAN_TOKEN_PREFIX_${store.bridgeTokenPrefix}>`,
      bridgeName: `${store.name} Local Bridge`,
      localPort: 3000,
      discoveryPort: 41234,
      localAdminPin: '1234',
    },
    null,
    2
  );

  return (
    <div className="space-y-6">
      {/* Bridge Connection Status & Credentials */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-white">Local Bridge / Relay Agent di LAN Toko</h2>
          </div>
          <span
            className={`text-xs font-mono-tabular font-medium ${
              bridge.bridgeOnline ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {bridge.bridgeOnline ? 'BRIDGE TERHUBUNG' : 'BRIDGE OFFLINE'} · Antrean Perintah: {bridge.pendingCommands}
          </span>
        </div>

        {bridge.bridges.length === 0 ? (
          <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 text-xs text-slate-400">
            Belum ada Local Bridge yang tersambung untuk toko <strong className="text-white">{store.code}</strong>.
            Jalankan Local Bridge di PC kasir menggunakan konfigurasi di bawah.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {bridge.bridges.map((b) => (
              <div key={b.bridge_uuid} className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white">{b.name}</span>
                  <span
                    className={`text-xs font-mono-tabular ${
                      b.status === 'online' ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    {b.status.toUpperCase()} · v{b.app_version}
                  </span>
                </div>
                <div className="text-xs font-mono-tabular text-sky-300">
                  IP LAN: {b.localIps.length > 0 ? b.localIps.map((ip) => `${ip}:${b.local_port}`).join(', ') : '-'}
                </div>
                <div className="text-xs text-slate-400 font-mono-tabular">
                  Heartbeat terakhir: {b.last_heartbeat_at ? new Date(b.last_heartbeat_at).toLocaleString('id-ID') : '-'}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-slate-800 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span>
                Prefix Token Bridge aktif:{' '}
                <code className="font-mono-tabular text-white">{store.bridgeTokenPrefix}...</code>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void rotateBridgeToken()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Rotasi Token Bridge
            </button>
          </div>

          {rotatedToken && (
            <div className="bg-emerald-950/30 border border-emerald-800/60 rounded-lg p-3 text-xs text-emerald-300">
              Token Bridge baru (hanya ditampilkan sekali):{' '}
              <code className="font-mono-tabular text-white break-all">{rotatedToken}</code>
            </div>
          )}

          <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-slate-400">Template local-bridge/bridge-config.json</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(bridgeConfigTemplate);
                  setCopiedConfig(true);
                  setTimeout(() => setCopiedConfig(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              >
                {copiedConfig ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedConfig ? 'Disalin' : 'Salin JSON'}
              </button>
            </div>
            <pre className="text-xs font-mono-tabular text-slate-300 overflow-x-auto">{bridgeConfigTemplate}</pre>
          </div>
        </div>
      </div>

      {/* Store Logo Upload with Automatic Shimmer Effect */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Logo Rental PS (Efek Berkilau Otomatis)</h2>
          </div>
          <span className="text-xs text-slate-400">
            {store.logoUrl ? 'Logo kustom aktif · Mengganti semua logo' : 'Menggunakan logo default'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-5 bg-[#0b1120] border border-slate-800 rounded-xl p-4">
          <StoreLogo logoUrl={store.logoUrl} alt={store.name} size="xl" />

          <div className="flex-1 min-w-[220px] space-y-2.5">
            <p className="text-xs text-slate-300 leading-relaxed">
              Unggah logo toko / rental PS Anda (<code className="font-mono-tabular text-sky-300">.png</code>,{' '}
              <code className="font-mono-tabular text-sky-300">.jpg</code>,{' '}
              <code className="font-mono-tabular text-sky-300">.webp</code>). Setelah diunggah, seluruh logo di sidebar, footer, dan halaman login otomatis terganti serta menampilkan efek kilau cahaya animasi.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg rc-btn-primary text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploadingLogo ? 'Mengunggah Logo...' : store.logoUrl ? 'Ganti Logo Rental' : 'Upload Logo Rental'}
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadLogo(file);
                    e.target.value = '';
                  }}
                />
              </label>

              {store.logoUrl && (
                <button
                  type="button"
                  onClick={() => void resetLogo()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-red-950/70 border border-slate-700 hover:border-red-700/60 text-xs font-medium text-slate-200 hover:text-red-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus &amp; Pakai Default
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Store & Client Operational Settings */}
      <form onSubmit={saveSettings} className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-blue-400" />
          <h2 className="text-sm font-semibold text-white">Pengaturan Toko & Keamanan Klien (PC & TV)</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nama Rental / Toko</label>
            <input
              type="text"
              value={settings.rental_name || ''}
              onChange={(e) => setSettings((s) => ({ ...s, rental_name: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Tarif Dasar / Jam (Rp)</label>
            <input
              type="number"
              value={settings.base_rate_hour || '10000'}
              onChange={(e) => setSettings((s) => ({ ...s, base_rate_hour: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Peringatan Sisa Waktu Klien (Menit)</label>
            <input
              type="number"
              min={1}
              max={60}
              value={settings.client_warn_minutes || '5'}
              onChange={(e) => setSettings((s) => ({ ...s, client_warn_minutes: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">PIN Unlock Admin di PC/TV Klien</label>
            <input
              type="text"
              value={settings.client_admin_pin || ''}
              onChange={(e) => setSettings((s) => ({ ...s, client_admin_pin: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Shutdown / Restart PC Klien Butuh PIN</label>
            <select
              value={settings.client_power_needs_pin || '0'}
              onChange={(e) => setSettings((s) => ({ ...s, client_power_needs_pin: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            >
              <option value="0">Bebas saat terkunci</option>
              <option value="1">Wajib masukkan PIN Admin</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
          <div className="flex items-center gap-3">
            <Wrench className="w-4 h-4 text-slate-400" />
            <span className="text-xs text-slate-300">
              Mode Install / Maintenance Kiosk (15 menit):{' '}
              <strong className={installActive ? 'text-amber-400' : 'text-slate-400'}>
                {installActive ? `Aktif s/d ${new Date(installUntil).toLocaleTimeString('id-ID')}` : 'Nonaktif'}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => void toggleInstallMode(!installActive)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white cursor-pointer"
            >
              {installActive ? 'Matikan Mode Install' : 'Aktifkan 15 Menit'}
            </button>
          </div>

          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white cursor-pointer"
          >
            Simpan Pengaturan
          </button>
        </div>
      </form>

      <ClientInstallGuide
        defaultTab="pc"
        bridgeIps={bridge.bridges[0]?.localIps || []}
        localPort={bridge.bridges[0]?.local_port || 3000}
        storeCode={store.code}
      />
    </div>
  );
}
