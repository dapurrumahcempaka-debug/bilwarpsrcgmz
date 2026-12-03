# Panduan Lengkap Instalasi Klien TV (Android TV / Google TV)

Aplikasi Android (`com.rcgamezone.tvclient`) berfungsi sebagai layar kunci overlay penuh di Google TV / Android TV, memblokir tombol Home & Pengaturan TV saat unit belum disewa, otomatis berpindah ke input HDMI PlayStation saat sesi mulai, dan menerima pembaruan OTA dari Local Bridge.

---

## Prasyarat

1. **Local Bridge** sudah aktif di PC Kasir dalam jaringan Wi-Fi / LAN yang sama dengan semua TV.
2. Pastikan Windows Firewall di PC Kasir mengizinkan:
   - `TCP Port 3000` (API, WebSocket, media layar kunci, dan OTA APK)
   - `UDP Port 41234` (auto-discovery `ALF_DISCOVER`)

---

## Langkah 1 — Siapkan File APK

> **Catatan:** Jika Anda sudah memiliki APK klien TV versi v3.4.0, Anda dapat langsung menginstalnya — Local Bridge tetap kompatibel penuh dengan APK lama.

Untuk membangun APK dari source code di folder `clients/tv-client`:
- **Menggunakan Android Studio:**
  1. Buka folder `clients/tv-client` sebagai project Gradle Android (`File > Open`).
  2. Pilih menu **Build > Build Bundle(s) / APK(s) > Build APK(s)** (atau **Generate Signed Bundle / APK** untuk versi rilis).
  3. Ambil file `.apk` hasil build (pastikan memakai signing key yang sama di setiap update jika ingin memakai OTA otomatis).

---

## Langkah 2 — Instal APK ke Android TV / Google TV

### Cara A — Via ADB (Disarankan, Paling Cepat)
1. Di TV, buka **Setelan (Settings) > Sistem > Tentang (About)**.
2. Klik **Android TV OS Build** sebanyak **7 kali** hingga muncul status *"Anda sekarang adalah developer"*.
3. Masuk ke **Setelan > Sistem > Opsi Developer**, lalu aktifkan **USB Debugging** / **Network Debugging**.
4. Cek IP TV di menu Wi-Fi / Jaringan TV, lalu dari PC/Laptop jalankan:
   ```bash
   adb connect IP_TV_ANDA:5555
   adb install -r RC-Game-Zone-TV.apk
   ```

### Cara B — Via Flashdisk
1. Salin file `.apk` ke flashdisk lalu colok ke port USB TV.
2. Buka aplikasi File Manager / Explorer di TV, pilih file `.apk`, izinkan instalasi dari sumber tidak dikenal jika diminta, lalu pasang.

---

## Langkah 3 — Berikan 3 Izin Wajib & Whitelist Baterai

Buka aplikasi **RC Game Zone Biling** di TV, lalu aktifkan 3 izin berikut (bisa lewat tombol di layar pengaturan aplikasi, atau lewat perintah ADB di bawah jika menu sistem TV disembunyikan):

1. **Izin Tampil di Atas Aplikasi Lain (`SYSTEM_ALERT_WINDOW`)**  
   Tekan tombol *"Izinkan tampil di atas aplikasi lain"* di aplikasi TV, atau via ADB:
   ```bash
   adb shell appops set com.rcgamezone.tvclient SYSTEM_ALERT_WINDOW allow
   ```
2. **Izin Update APK Otomatis (`REQUEST_INSTALL_PACKAGES`)**  
   Tekan tombol *"Izinkan update otomatis dari Local Bridge"*, atau via ADB:
   ```bash
   adb shell appops set com.rcgamezone.tvclient REQUEST_INSTALL_PACKAGES allow
   ```
3. **Izin Aksesibilitas Kiosk Guard (`KioskGuardService`)**  
   Centang *"Blokir akses Pengaturan TV Android saat kiosk aktif"*, lalu tekan tombol *"Aktifkan blokir: buka Aksesibilitas Android"* dan aktifkan layanan **RC Game Zone Biling**.
4. **Whitelist Hemat Baterai (Direkomendasikan agar layanan tidak dimatikan sistem):**
   ```bash
   adb shell dumpsys deviceidle whitelist +com.rcgamezone.tvclient
   ```

---

## Langkah 4 — Isi Pengaturan Klien TV

Pada layar pengaturan **RC Game Zone Biling - Klien TV**, isi kolom berikut:
1. **Nama unit:** Harus unik setiap TV (contoh: `PS4-01`, `PS4-02`, `PS5-01`).
2. **IP Local Bridge di LAN:** Isi IP PC Kasir (contoh `192.168.1.10`) atau **kosongkan** agar aplikasi mencari otomatis via UDP port `41234`.
3. **Port Local Bridge:** Bawaan `3000`.
4. **URL Server Online & Token Perangkat:** Opsional (referensi server cloud).
5. **Input HDMI PlayStation:** Pilih port HDMI tempat konsol PS dicolok (dibuka otomatis saat sesi dimulai).
6. **Pilihan perangkat:** Pilih `PS3`, `PS4`, atau `PS5` agar tarif & paket sesuai unit.
7. **PIN admin klien:** Bawaan `1234`.
8. Tekan **Simpan & Jalankan Layanan**. Layar kunci akan aktif otomatis setiap kali TV dinyalakan (`BOOT_COMPLETED`).

---

## Cara Membuka Pengaturan Saat TV Terkunci

Jika layar sedang terkunci oleh overlay kiosk:
1. Arahkan kursor / tekan OK pada **ikon roda di pojok kanan atas**, **atau**
2. Tekan urutan tombol remote TV: **`Atas, Atas, Bawah, Bawah, Kiri, Kanan`**.
3. Masukkan **PIN Admin** (bawaan `1234`). Jendela admin akan terbuka selama 10 menit untuk mengubah pengaturan atau maintenance TV.

---

## Update APK Massal (OTA Rollout)

Setelah TV terpasang pertama kali:
1. Buka Dashboard Web → menu **Tampilan & TV APK**.
2. Unggah file `.apk` versi baru (harus memiliki `package` `com.rcgamezone.tvclient`, `versionCode` lebih tinggi, dan signing certificate yang sama).
3. Pastikan tombol **Rollout OTA: AKTIF** menyala.
4. Local Bridge otomatis mengunduh file APK, memverifikasi SHA-256, lalu mengirimkannya ke setiap Klien TV saat TV dalam kondisi terkunci.
