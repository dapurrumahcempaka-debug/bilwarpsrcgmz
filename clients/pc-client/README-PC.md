# Panduan Lengkap Instalasi Klien PC (Windows / Electron)

Klien PC berfungsi mengunci desktop PC pelanggan saat unit belum disewa, menampilkan input voucher, sisa waktu sesi (timer lokal + sinkronisasi LAN), serta peringatan sebelum waktu habis.

---

## Prasyarat

1. **Local Bridge** sudah berjalan di PC Kasir pada jaringan LAN / Wi-Fi yang sama dengan seluruh PC pelanggan.
2. Windows Firewall di PC Kasir mengizinkan:
   - `TCP Port 3000` (HTTP & WebSocket LAN klien)
   - `UDP Port 41234` (auto-discovery `ALF_DISCOVER`)
3. Jika akan mem-build dari source code, pasang **Node.js 18+** di komputer build.

---

## Langkah 1 — Jalankan atau Build File `.exe`

> **Catatan:** Jika Anda sudah memiliki `RC-Game-Zone-Client.exe` versi v3.4.0, Anda dapat langsung menjalankannya — Local Bridge tetap kompatibel penuh dengan klien lama.

Untuk membangun atau menjalankan versi terbaru dari folder `clients/pc-client`:

```bash
cd clients/pc-client
npm install
```

- **Uji coba langsung:**
  ```bash
  npm start
  ```
- **Build menjadi file `.exe` portable (untuk disalin ke semua PC pelanggan):**
  ```bash
  npm run build
  ```
  Hasil build tersedia di:
  `clients/pc-client/dist/RC-Game-Zone-Client.exe`

---

## Langkah 2 — Konfigurasi `config.json` (Opsional Sebelum Jalan)

Anda dapat mengisi `config.json` di folder aplikasi, atau mengaturnya langsung lewat layar kunci aplikasi.

```json
{
  "unitName": "PC-01",
  "serverHost": "",
  "serverPort": 3000,
  "onlineServerUrl": "",
  "clientToken": "",
  "adminPin": "1234",
  "warnMinutes": 5
}
```

Penjelasan field:
- `unitName`: Nama unit unik tiap PC (contoh: `PC-01`, `PC-02`, `VIP-01`).
- `serverHost`: IP LAN PC Kasir tempat Local Bridge berjalan (contoh: `192.168.1.10`). **Kosongkan** agar klien mencari Local Bridge otomatis lewat UDP port `41234`.
- `serverPort`: Port Local Bridge (bawaan `3000`).
- `onlineServerUrl` & `clientToken`: Opsional, diisi jika ingin menyimpan referensi Server Online dan token perangkat.
- `adminPin`: PIN admin lokal untuk membuka menu pengaturan di klien (bawaan `1234`).
- `warnMinutes`: Waktu peringatan sebelum sesi berakhir dalam menit (bawaan `5`).

---

## Langkah 3 — Pemasangan & Pengaturan di PC Pelanggan

1. Salin `RC-Game-Zone-Client.exe` ke folder permanen di PC pelanggan (misal `C:\RCGameZone\RC-Game-Zone-Client.exe`).
2. Jalankan aplikasi. Saat pertama berjalan, aplikasi otomatis terdaftar pada **Windows Startup (`openAtLogin`)** sehingga otomatis aktif tiap PC dinyalakan.
3. Pada layar kunci:
   - Klik ikon **gerigi (pojok kanan atas)**, **atau**
   - Tekan shortcut keyboard **`Ctrl + Shift + F12`**.
4. Masukkan **PIN Admin** (bawaan `1234`).
5. Isi **Nama Unit** unik untuk PC tersebut, lalu klik **Tes koneksi LAN** untuk memastikan PC terhubung ke Local Bridge.
6. *(Opsional)* Jika di Dashboard Web Anda menyalakan **Mode Install 15 Menit** (`Pengaturan & Bridge`), klik **Ambil pengaturan dari Local Bridge** di PC klien agar PIN Admin, nama rental, dan parameter peringatan ditarik otomatis.
7. Klik **Simpan & Kunci Layar**.

---

## Shortcut & Keamanan Operasional

- Saat aktif/terkunci, klien memblokir shortcut keluar paksa seperti `Alt+F4`, `Alt+Tab`, `Ctrl+W`, `F11`, dan `Ctrl+Shift+I`.
- Untuk membuka akses Windows sementara (instal game / maintenance):
  1. Tekan `Ctrl + Shift + F12` (atau klik ikon gerigi).
  2. Masukkan PIN Admin.
  3. Pilih **Buka Desktop (Maintenance)** atau **Matikan Klien**.
- Jika internet toko terputus, Klien PC tetap berjalan penuh melalui **Local Bridge di LAN**; data transaksi otomatis dikirim ke Server Online begitu internet kembali normal.
