package com.rcgamezone.tvclient;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** Mengunduh APK baru dari server billing (LAN) lalu memasangnya lewat PackageInstaller. */
final class Updater {
    private Updater() {}

    private static final String TAG = "RCTVUpdate";
    static final String PKG_PATH = "update.apk";

    static long installedCode(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    static String installedName(Context c) {
        try {
            String n = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
            return n == null ? "" : n;
        } catch (Exception e) {
            return "";
        }
    }

    static boolean canInstall(Context c) {
        return Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls();
    }

    interface Progress {
        void report(String text);
    }

    /** Dijalankan di thread latar. Melempar Exception bila gagal (pesan dipakai sebagai status). */
    static void downloadAndInstall(Context c, String host, int port, JSONObject apk, Progress pg) throws Exception {
        String url = "http://" + host + ":" + port + apk.getString("url");
        long size = apk.optLong("size", -1);
        String sha = apk.optString("sha256", "").toLowerCase();

        File out = new File(c.getCacheDir(), "update-download.apk");
        if (out.exists()) out.delete();

        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(8000);
        h.setReadTimeout(15000);
        try {
            if (h.getResponseCode() != 200) throw new Exception("Server menjawab HTTP " + h.getResponseCode());
            long total = h.getContentLength() > 0 ? h.getContentLength() : size;
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            InputStream in = h.getInputStream();
            FileOutputStream fo = new FileOutputStream(out);
            try {
                byte[] buf = new byte[64 * 1024];
                long got = 0, lastPct = -1;
                int n;
                while ((n = in.read(buf)) > 0) {
                    fo.write(buf, 0, n);
                    md.update(buf, 0, n);
                    got += n;
                    if (total > 0) {
                        long pct = got * 100 / total;
                        if (pct != lastPct && pct % 10 == 0) {
                            lastPct = pct;
                            pg.report("Mengunduh " + pct + "%");
                        }
                    }
                }
                fo.getFD().sync();
            } finally {
                fo.close();
                in.close();
            }
            if (size > 0 && out.length() != size) throw new Exception("Unduhan tidak lengkap");
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest()) sb.append(String.format("%02x", b));
            if (!sha.isEmpty() && !sha.equals(sb.toString())) throw new Exception("Checksum APK tidak cocok");
        } finally {
            h.disconnect();
        }

        pg.report("Memasang...");
        install(c, out);
    }

    private static void install(Context c, File apk) throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) {
            // Android 12+: pembaruan tanpa konfirmasi jika syaratnya terpenuhi (jika tidak, konfirmasi diklik otomatis oleh KioskGuardService)
            sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = pi.createSession(sp);
        PackageInstaller.Session s = pi.openSession(id);
        try {
            OutputStream os = s.openWrite(PKG_PATH, 0, apk.length());
            InputStream is = new FileInputStream(apk);
            try {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
                s.fsync(os);
            } finally {
                is.close();
                os.close();
            }
            Intent i = new Intent(c, InstallResultReceiver.class);
            int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pend = PendingIntent.getBroadcast(c, id, i, fl);
            s.commit(pend.getIntentSender());
            Log.d(TAG, "sesi instalasi dikirim: " + id);
        } catch (Exception e) {
            s.abandon();
            throw e;
        } finally {
            s.close();
        }
    }
}
