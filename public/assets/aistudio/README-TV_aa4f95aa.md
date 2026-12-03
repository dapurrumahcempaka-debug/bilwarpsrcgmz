# RC Game Zone Biling - Klien TV (Google TV / Android TV)

Aplikasi ini berjalan di TV Google TV, terhubung ke server billing lewat jaringan lokal (WiFi/LAN yang sama), tanpa internet.

## Fungsi
- **Layar terkunci**: menutupi layar TV (gambar dari server), ada kolom **kode voucher**.
- **Voucher / sesi dari kasir**: layar terbuka, TV berpindah ke input HDMI PlayStation (jika dipilih di pengaturan).
- **Video pembuka** saat mulai, **video penutup** saat waktu habis (diupload dari dashboard server).
- **Sisa 5 menit**: kotak merah berkedip di **kiri atas**.
- Berjalan otomatis saat TV menyala. Mencari server otomatis; jika IP server berubah, dicari ulang.

## 1. Membuat file APK (pilih salah satu)

**A. GitHub (tanpa memasang apa pun di PC) - paling mudah**
1. Buat repository baru di github.com, upload **seluruh isi folder `tv-client`** (bukan foldernya) sebagai isi utama repository.
2. Buka tab **Actions** > *Build APK* > **Run workflow**. Tunggu sekitar 5 menit.
3. Buka hasil run tersebut > **Artifacts** > unduh `RC-Game-Zone-TV-apk` (isinya `app-debug.apk`).

**B. Di Windows dengan Android Studio**
1. Pasang Android Studio, buka sekali sampai setup awal selesai (otomatis mengunduh SDK).
2. Klik dua kali `build-apk.bat`. Hasil: `RC-Game-Zone-TV.apk` di folder yang sama.
   (Atau di Android Studio: *File > Open* folder `tv-client` > tunggu sync > *Build > Build APK(s)*.)

## 2. Memasang ke Google TV
1. TV: *Pengaturan > Sistem > Tentang* > klik **Build** 7 kali (mengaktifkan opsi pengembang). Lalu *Opsi pengembang* > aktifkan **USB debugging / Network debugging**.
2. Dari PC (ADB): `adb connect IP_TV` lalu `adb install -r RC-Game-Zone-TV.apk`.
   Alternatif tanpa PC: salin APK ke flashdisk, buka dengan aplikasi file manager di TV, atau pakai aplikasi *Downloader*; izinkan "Install unknown apps".

## 3. Pengaturan pertama (di TV)
1. Buka aplikasi **RC Game Zone Biling**.
2. Isi **Nama unit** (harus beda untuk tiap TV, mis. `PS4-01`). IP server boleh kosong (dicari otomatis).
3. Pilih **Input HDMI PlayStation** (jika ada di daftar).
3b. Pilih **Pilihan perangkat** (PS3 / PS4 / PS5) sesuai konsol yang dipasang di unit ini — dikirim ke server supaya kategori/paket harga unit otomatis sesuai.
4. Tekan **Izinkan tampil di atas aplikasi lain** dan aktifkan untuk aplikasi ini.
   Jika menu itu tidak ada di TV Anda, jalankan dari PC:
   `adb shell appops set com.rcgamezone.tvclient SYSTEM_ALERT_WINDOW allow`
5. Tekan **Simpan & Jalankan Layanan**. TV langsung terkunci dan unit muncul otomatis di dashboard server (menu Rental).
6. Disarankan: `adb shell dumpsys deviceidle whitelist +com.rcgamezone.tvclient` agar tidak dimatikan sistem hemat daya.

## 4. Membuka pengaturan dari layar terkunci
Ada dua cara (sama-sama minta PIN admin, bawaan `1234`, ubah di pengaturan):
- Klik/tekan OK pada **ikon roda** di pojok kanan atas layar terkunci (bisa dengan mouse/touch atau dinavigasi dengan remote).
- Atau di remote tekan berurutan: **Atas, Atas, Bawah, Bawah, Kiri, Kanan**.

Setelah PIN benar, layar **Pengaturan** (Nama unit, IP server, Input HDMI, **Pilihan perangkat PS3/PS4/PS5**, PIN admin) terbuka selama 10 menit lalu terkunci kembali, atau tekan *Kunci kembali sekarang*.

## 5. Blokir akses Pengaturan TV Android (opsional, disarankan)
Supaya pelanggan tidak bisa membuka **Pengaturan TV Android** (utak-atik jaringan, HDMI-CEC, factory reset, dll) selama kiosk billing berjalan:
1. Di layar **Pengaturan** aplikasi ini, centang **"Blokir akses Pengaturan TV Android saat kiosk aktif"** (sudah dicentang bawaan), lalu tekan **Simpan & Jalankan Layanan**.
2. Tekan tombol **"Aktifkan blokir: buka Aksesibilitas Android"**, cari **RC Game Zone Biling** di daftar, lalu aktifkan (Android akan minta konfirmasi sekali).
3. Selesai — begitu TV kembali terkunci/menjalankan billing, aplikasi Pengaturan Android/TV akan otomatis ditutup dan layar kiosk muncul lagi jika ada yang mencoba membukanya.
- Admin tetap bisa masuk ke Pengaturan TV asli: buka menu roda (PIN admin) di layar klien seperti biasa — selama jendela admin terbuka (10 menit), blokir ini otomatis nonaktif sementara.
- Bisa dimatikan kapan saja lewat kotak centang di atas bila mengganggu (mis. merek TV tertentu).

## Tema layar
Tema warna layar terkunci/peringatan (Biru, Merah, Hijau, Ungu, Emas) diatur dari **dashboard server** (menu *Tampilan Klien* > *Tema Layar Klien PC/TV*), bukan dari aplikasi TV ini — begitu dipilih di dashboard, semua TV dan PC yang terhubung langsung berganti tema.

## Batasan penting
- **PlayStation harus tersambung ke HDMI TV yang menjalankan aplikasi ini** (TV dengan Google TV bawaan). Jika memakai dongle Google TV (Chromecast) dan PS terhubung langsung ke HDMI TV, aplikasi tidak dapat menutup/memindah input TV itu. Beri tahu saya jika ini kasus Anda; perlu pendekatan lain (mis. colokan pintar atau HDMI-CEC).
- Saat terkunci, aplikasi membuka layar aplikasinya sendiri supaya suara PlayStation ikut terputus. Perilaku ini bergantung merek TV.
- Pindah otomatis ke HDMI memakai fitur bawaan Android TV dan tidak didukung semua merek. Jika gagal, pindah input manual dengan remote.
- Kontrol ADB/remote TV dan colokan pintar dari aplikasi lama belum ada di versi ini.

## Update otomatis dari server (v3.4.0)
Setelah APK v3.4.0 terpasang sekali secara manual, versi berikutnya cukup diunggah kasir di dashboard (menu **Update TV**); semua TV memperbarui diri saat layar terkunci. Syarat: izin *Pasang aplikasi tidak dikenal* untuk aplikasi ini (tombol di layar Pengaturan), layanan Aksesibilitas aktif, `versionCode` lebih besar, dan tanda tangan APK sama dengan versi terpasang. Android 12+ biasanya memasang tanpa dialog; jika dialog muncul, ditekan otomatis oleh layanan Aksesibilitas.
