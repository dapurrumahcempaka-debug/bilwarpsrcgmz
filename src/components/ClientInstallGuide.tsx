import { useState } from 'react';
import { BookOpen, Check, Copy, Monitor, Terminal, Tv } from 'lucide-react';

interface ClientInstallGuideProps {
  defaultTab?: 'pc' | 'tv';
  bridgeIps?: string[];
  localPort?: number;
  storeCode?: string;
}

function CopySnippet({ label, code }: { label?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="bg-[#070b14] border border-slate-800 rounded-lg p-3 space-y-1.5">
      {label && <div className="text-[11px] text-slate-400">{label}</div>}
      <div className="flex items-start justify-between gap-3">
        <pre className="text-xs font-mono-tabular text-sky-300 overflow-x-auto leading-relaxed whitespace-pre-wrap break-all">
          {code}
        </pre>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Disalin' : 'Salin'}
        </button>
      </div>
    </div>
  );
}

export function ClientInstallGuide({
  defaultTab = 'pc',
  bridgeIps = [],
  localPort = 3000,
  storeCode,
}: ClientInstallGuideProps) {
  const [tab, setTab] = useState<'pc' | 'tv'>(defaultTab);
  const sampleIp = bridgeIps[0] || '192.168.1.10';
  const onlineUrl = typeof window !== 'undefined' ? window.location.origin : 'https://server-anda.com';

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2.5">
          <BookOpen className="w-4 h-4 text-blue-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">
              Panduan Lengkap Instalasi Klien PC & Klien TV
            </h2>
            <p className="text-xs text-slate-400">
              Catatan langkah demi langkah pemasangan, koneksi ke Local Bridge, izin perangkat, hingga shortcut admin.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 bg-[#0b1120] border border-slate-800 rounded-lg p-1">
          <button
            type="button"
            onClick={() => setTab('pc')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'pc' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Klien PC (Windows)
          </button>
          <button
            type="button"
            onClick={() => setTab('tv')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'tv' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            Klien TV (Android / Google TV)
          </button>
        </div>
      </div>

      {/* Prerequisite Banner */}
      <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-3.5 text-xs text-slate-300 space-y-1">
        <div className="font-semibold text-white">Syarat Utama Sebelum Pasang Klien:</div>
        <p>
          1. Pastikan <strong className="text-white">Local Bridge</strong> sudah berjalan di PC Kasir pada jaringan Wi-Fi / LAN yang sama dengan semua PC dan TV
          {storeCode ? ` (Toko: ${storeCode})` : ''}.
        </p>
        <p>
          2. Pastikan Windows Firewall di PC Kasir mengizinkan{' '}
          <code className="font-mono-tabular text-sky-300">TCP Port {localPort}</code> dan{' '}
          <code className="font-mono-tabular text-sky-300">UDP Port 41234</code> agar klien bisa menemukan Bridge secara otomatis.
        </p>
      </div>

      {tab === 'pc' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Step 1 PC */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="text-xs font-semibold text-white">1. Pilih Sumber Aplikasi Klien PC</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                • <strong className="text-white">Opsi A (Pakai File Lama v3.4.0):</strong> Jika sudah punya{' '}
                <code className="font-mono-tabular text-slate-200">RC-Game-Zone-Client.exe</code> versi v3.4.0, langsung jalankan saja. Protokol LAN Local Bridge sudah 100% kompatibel.
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                • <strong className="text-white">Opsi B (Build Versi Terbaru):</strong> Ambil folder{' '}
                <code className="font-mono-tabular text-sky-300">clients/pc-client</code>, pastikan Node.js 18+ terpasang di Windows, lalu jalankan atau build menjadi{' '}
                <code className="font-mono-tabular text-slate-200">.exe</code> portable:
              </p>
              <CopySnippet
                label="Perintah di folder clients/pc-client (CMD / PowerShell)"
                code={`npm install\nnpm start\n# atau buat file installer portable (.exe):\nnpm run build`}
              />
              <p className="text-[11px] text-slate-400">
                Hasil build tersimpan di <code className="font-mono-tabular text-slate-300">clients/pc-client/dist/RC-Game-Zone-Client.exe</code>. File ini dapat disalin ke tiap PC pelanggan.
              </p>
            </div>

            {/* Step 2 PC */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="text-xs font-semibold text-white">2. Konfigurasi Awal (config.json atau Layar Kunci)</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Anda bisa mengisi file <code className="font-mono-tabular text-sky-300">config.json</code> sebelum menjalankan, atau langsung atur lewat layar kunci saat aplikasi terbuka.
              </p>
              <CopySnippet
                label="Contoh clients/pc-client/config.json"
                code={`{\n  "unitName": "PC-01",\n  "serverHost": "${sampleIp}",\n  "serverPort": ${localPort},\n  "onlineServerUrl": "${onlineUrl}",\n  "clientToken": "",\n  "adminPin": "1234",\n  "warnMinutes": 5\n}`}
              />
              <p className="text-[11px] text-slate-400">
                Kosongkan <code className="font-mono-tabular text-slate-300">serverHost</code> jika ingin aplikasi mencari Local Bridge secara otomatis lewat UDP broadcast port 41234.
              </p>
            </div>

            {/* Step 3 PC */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-semibold text-white">3. Hubungkan & Kunci PC Pelanggan</div>
              <ul className="text-xs text-slate-300 space-y-1.5 list-disc list-inside leading-relaxed">
                <li>
                  Jalankan <code className="font-mono-tabular text-slate-200">RC-Game-Zone-Client.exe</code> di tiap PC pelanggan. Aplikasi otomatis terdaftar di startup Windows saat login.
                </li>
                <li>
                  Di layar kunci, klik ikon <strong className="text-white">gerigi (pojok kanan atas)</strong> atau tekan{' '}
                  <code className="font-mono-tabular text-amber-300">Ctrl + Shift + F12</code>, lalu masukkan PIN Admin (bawaan: <code className="font-mono-tabular text-white">1234</code>).
                </li>
                <li>
                  Isi <strong className="text-white">Nama Unit</strong> yang unik per meja (misal <code className="font-mono-tabular text-slate-200">PC-01</code>, <code className="font-mono-tabular text-slate-200">PC-02</code>), lalu klik <strong className="text-white">Tes koneksi LAN</strong> hingga status tersambung.
                </li>
                <li>
                  <em>Tips cepat:</em> Aktifkan <strong className="text-white">Mode Install 15 Menit</strong> di panel Pengaturan di atas, lalu klik <strong className="text-white">Ambil pengaturan dari Local Bridge</strong> di PC klien untuk menarik PIN & nama rental otomatis.
                </li>
              </ul>
            </div>

            {/* Step 4 PC */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-semibold text-white">4. Fitur Keamanan & Shortcut Penting PC Klien</div>
              <ul className="text-xs text-slate-300 space-y-1.5 list-disc list-inside leading-relaxed">
                <li>
                  Saat terkunci, aplikasi memblokir <code className="font-mono-tabular text-slate-200">Alt+F4</code>,{' '}
                  <code className="font-mono-tabular text-slate-200">Alt+Tab</code>,{' '}
                  <code className="font-mono-tabular text-slate-200">Ctrl+W</code>,{' '}
                  <code className="font-mono-tabular text-slate-200">F11</code>, dan{' '}
                  <code className="font-mono-tabular text-slate-200">Ctrl+Shift+I</code>.
                </li>
                <li>
                  Jika ingin maintenance / keluar sementara: tekan <code className="font-mono-tabular text-amber-300">Ctrl + Shift + F12</code> → masukkan PIN Admin → pilih <strong className="text-white">Buka Desktop (Maintenance)</strong> atau <strong className="text-white">Matikan Klien</strong>.
                </li>
                <li>
                  Jika internet toko putus, klien PC tetap jalan normal menggunakan <strong className="text-white">Local Bridge LAN</strong>, dan saat internet nyala lagi transaksi otomatis tersinkron ke Server Online.
                </li>
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Step 1 TV */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="text-xs font-semibold text-white">1. Siapkan File APK Klien TV</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                • <strong className="text-white">Opsi A (APK v3.4.0):</strong> Jika sudah punya APK v3.4.0, bisa langsung dipasang ke Google TV / Android TV dan langsung terhubung ke Local Bridge.
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                • <strong className="text-white">Opsi B (Compile Versi Terbaru):</strong> Buka project{' '}
                <code className="font-mono-tabular text-sky-300">clients/tv-client</code> di <strong className="text-white">Android Studio</strong> (atau build via GitHub Actions), pilih{' '}
                <strong className="text-white">Build &gt; Build Bundle(s) / APK(s) &gt; Build APK(s)</strong> dengan package ID{' '}
                <code className="font-mono-tabular text-slate-200">com.rcgamezone.tvclient</code>.
              </p>
              <p className="text-[11px] text-slate-400">
                Catatan OTA: Jika nanti ingin update lewat menu <strong>Tampilan &amp; TV APK</strong>, pastikan semua TV memakai APK dengan package ID &amp; signing key yang sama serta <code className="font-mono-tabular text-slate-300">versionCode</code> yang lebih tinggi.
              </p>
            </div>

            {/* Step 2 TV */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="text-xs font-semibold text-white">2. Instal APK ke Android TV / Google TV</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Aktifkan mode developer di TV: <strong className="text-white">Setelan &gt; Sistem &gt; Tentang &gt; Klik Build 7 kali</strong>, lalu aktifkan{' '}
                <strong className="text-white">USB / Network Debugging</strong> di Opsi Developer. Pasang dari PC lewat ADB (atau copy APK lewat flashdisk):
              </p>
              <CopySnippet
                label="Perintah ADB dari PC / Laptop satu Wi-Fi dengan TV"
                code={`adb connect IP_TV_ANDA:5555\nadb install -r RC-Game-Zone-TV.apk`}
              />
            </div>

            {/* Step 3 TV */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="text-xs font-semibold text-white">3. Berikan 3 Izin Wajib Android TV</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Buka aplikasi <strong className="text-white">RC Game Zone Biling</strong> di TV, lalu tekan tombol izin yang tersedia. Jika menu TV disembunyikan oleh vendor (mis. Xiaomi/TCL/Coocaa), jalankan perintah ADB ini dari PC:
              </p>
              <CopySnippet
                label="Perintah ADB cadangan untuk izin Overlay, OTA Update & Hemat Baterai"
                code={`adb shell appops set com.rcgamezone.tvclient SYSTEM_ALERT_WINDOW allow\nadb shell appops set com.rcgamezone.tvclient REQUEST_INSTALL_PACKAGES allow\nadb shell dumpsys deviceidle whitelist +com.rcgamezone.tvclient`}
              />
              <p className="text-[11px] text-slate-400">
                Untuk blokir Settings TV saat kiosk aktif: tekan tombol <strong className="text-white">Aktifkan blokir: buka Aksesibilitas Android</strong> di aplikasi TV dan nyalakan layanan <strong className="text-white">RC Game Zone Biling</strong>.
              </p>
            </div>

            {/* Step 4 TV */}
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-2">
              <div className="text-xs font-semibold text-white">4. Isi Data Unit & Shortcut Remote TV</div>
              <ul className="text-xs text-slate-300 space-y-1.5 list-disc list-inside leading-relaxed">
                <li>
                  <strong className="text-white">Nama unit:</strong> Isi unik tiap TV, contoh <code className="font-mono-tabular text-slate-200">PS4-01</code> atau <code className="font-mono-tabular text-slate-200">PS5-01</code>.
                </li>
                <li>
                  <strong className="text-white">IP Local Bridge:</strong> Kosongkan untuk auto-detect UDP 41234, atau isi IP PC Kasir (<code className="font-mono-tabular text-sky-300">{sampleIp}</code>) dan port <code className="font-mono-tabular text-slate-200">{localPort}</code>.
                </li>
                <li>
                  <strong className="text-white">Input HDMI &amp; Jenis Konsol:</strong> Pilih port HDMI tempat PlayStation dicolok &amp; jenis perangkat (<code className="font-mono-tabular text-slate-200">PS3/PS4/PS5</code>) agar pindah otomatis saat sesi dimulai.
                </li>
                <li>
                  <strong className="text-white">Cara buka pengaturan dari layar terkunci:</strong> Klik ikon roda di kanan atas, atau tekan tombol remote TV:{' '}
                  <code className="font-mono-tabular text-amber-300">Atas, Atas, Bawah, Bawah, Kiri, Kanan</code> lalu masukkan PIN Admin (bawaan <code className="font-mono-tabular text-white">1234</code>).
                </li>
              </ul>
            </div>
          </div>

          <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-slate-300">
            <Terminal className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-white">Update OTA Massal (Tanpa ADB Ulang):</strong> Setelah terpasang pertama kali, upload APK versi baru di menu{' '}
              <strong className="text-white">Tampilan &amp; TV APK</strong> dan aktifkan <strong className="text-white">Rollout OTA</strong>. Local Bridge otomatis mengunduh, memverifikasi SHA-256, dan mengirim pembaruan ke seluruh TV saat sedang terkunci.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
