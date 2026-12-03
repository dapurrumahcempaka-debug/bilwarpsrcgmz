package com.rcgamezone.tvclient;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.media.tv.TvContract;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Set;

/**
 * Layanan klien TV. Menampilkan layar kunci / video / peringatan sisa waktu sebagai overlay
 * di atas input HDMI (PlayStation), dan berbicara ke server billing lewat WebSocket (di dalam WebView).
 */
public class OverlayService extends Service {
    static final String ACTION_RELOCK = "com.rcgamezone.tvclient.RELOCK";
    private static final String TAG = "RCTV";
    private static final long ADMIN_MS = 10 * 60 * 1000L;

    private static final int F_BASE = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED;
    private static final int F_FULL = F_BASE
            | WindowManager.LayoutParams.FLAG_FULLSCREEN
            | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
    private static final int F_PASSIVE = F_BASE
            | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;

    private static volatile OverlayService instance;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private WindowManager wm;
    private WebView web;
    private WindowManager.LayoutParams lp;

    private String mode = "";          // mode yang sedang diterapkan di jendela
    private String desired = "locked"; // mode yang diminta halaman
    private boolean adminMode = false;
    private volatile boolean stopped = false;
    private volatile boolean discovering = false;
    private boolean created = false;

    // ---- update APK dari server ----
    private String serverHost = "";
    private int serverPort = 3000;
    private JSONObject pendingApk = null;      // APK yang ditawarkan server (null = tidak ada)
    private volatile boolean updating = false;
    private long nextTryAt = 0;                // jeda sebelum mencoba lagi setelah gagal
    private final Runnable recheckUpdate = new Runnable() {
        @Override
        public void run() {
            maybeStartUpdate();
        }
    };

    private final Runnable endAdmin = new Runnable() {
        @Override
        public void run() {
            leaveAdmin();
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        startForegroundCompat();
        if (!Settings.canDrawOverlays(this)) {
            Log.w(TAG, "Izin overlay belum diberikan");
            stopSelf();
            return;
        }
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        try {
            createOverlay();
            created = true;
            KioskState.guardSuspended = false;   // kiosk mulai berjalan normal -> aktifkan blokir Pengaturan TV
        } catch (Exception e) {
            Log.e(TAG, "Gagal membuat overlay", e);
            stopSelf();
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_RELOCK.equals(intent.getAction()) && created) {
            leaveAdmin();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopped = true;
        KioskState.guardSuspended = true;   // layanan berhenti -> jangan blokir Pengaturan TV
        if (instance == this) instance = null;
        ui.removeCallbacksAndMessages(null);
        try {
            if (web != null && wm != null) {
                wm.removeView(web);
                web.destroy();
            }
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    static boolean isAdminMode() {
        OverlayService s = instance;
        return s != null && s.adminMode;
    }

    static boolean isRunning() {
        return instance != null && instance.created;
    }

    /** Dipanggil dari InstallResultReceiver bila pemasangan gagal. */
    static void updateFailed(final String why) {
        final OverlayService s = instance;
        if (s == null) return;
        s.ui.post(new Runnable() {
            @Override
            public void run() {
                s.finishUpdateAttempt("Gagal: " + why);
            }
        });
    }

    /** Dipanggil dari KioskGuardService setelah pelanggan dicegah membuka Pengaturan TV. */
    static void resumeAfterGuardBlock() {
        OverlayService s = instance;
        if (s == null) return;
        s.ui.post(new Runnable() {
            @Override
            public void run() {
                if (s.adminMode) return;
                if ("running".equals(s.mode)) s.switchToHdmi();
                else s.bringAppToFront();
            }
        });
    }

    // ------------------------------------------------------------------ overlay

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private void createOverlay() {
        web = new WebView(getApplicationContext());
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        web.setBackgroundColor(Color.parseColor("#070b1a"));
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.setKeepScreenOn(true);
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                startDiscovery();
            }
        });

        int type = Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                type, F_FULL, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        wm.addView(web, lp);
        mode = "locked";
        web.loadUrl("file:///android_asset/tv.html");
    }

    private void requestMode(String m) {
        desired = m;
        if (adminMode) return;
        applyMode(m);
    }

    private void applyMode(String m) {
        if (web == null || m.equals(mode)) return;
        String prev = mode;
        mode = m;
        boolean wasPlaying = "running".equals(prev) || "warn".equals(prev) || "".equals(prev) || "admin".equals(prev);
        try {
            if ("locked".equals(m) || "video".equals(m)) {
                lp.width = WindowManager.LayoutParams.MATCH_PARENT;
                lp.height = WindowManager.LayoutParams.MATCH_PARENT;
                lp.gravity = Gravity.TOP | Gravity.START;
                lp.x = 0;
                lp.y = 0;
                lp.flags = F_FULL;
                lp.alpha = 1f;
                wm.updateViewLayout(web, lp);
                web.requestFocus();
                // keluar dari input HDMI supaya suara PlayStation ikut berhenti
                if (wasPlaying) bringAppToFront();
                if ("locked".equals(m)) ui.postDelayed(recheckUpdate, 1500);   // TV kosong -> boleh memperbarui APK
            } else if ("warn".equals(m)) {
                lp.width = dp(380);
                lp.height = dp(120);
                lp.gravity = Gravity.TOP | Gravity.START;
                lp.x = dp(16);
                lp.y = dp(16);
                lp.flags = F_PASSIVE;
                lp.alpha = 1f;
                wm.updateViewLayout(web, lp);
            } else { // running / admin: tidak terlihat
                lp.width = 1;
                lp.height = 1;
                lp.gravity = Gravity.TOP | Gravity.START;
                lp.x = 0;
                lp.y = 0;
                lp.flags = F_PASSIVE;
                lp.alpha = 0f;
                wm.updateViewLayout(web, lp);
                if ("running".equals(m) && ("locked".equals(prev) || "video".equals(prev))) switchToHdmi();
            }
        } catch (Exception e) {
            Log.e(TAG, "applyMode gagal: " + m, e);
        }
    }

    private void enterAdmin() {
        adminMode = true;
        KioskState.guardSuspended = true;   // admin masuk pengaturan -> izinkan akses Pengaturan TV sementara
        mode = "admin";
        try {
            lp.width = 1;
            lp.height = 1;
            lp.flags = F_PASSIVE;
            lp.alpha = 0f;
            wm.updateViewLayout(web, lp);
        } catch (Exception ignored) {
        }
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try {
            startActivity(i);
        } catch (Exception e) {
            Log.e(TAG, "buka pengaturan gagal", e);
        }
        ui.removeCallbacks(endAdmin);
        ui.postDelayed(endAdmin, ADMIN_MS);
    }

    private void leaveAdmin() {
        ui.removeCallbacks(endAdmin);
        adminMode = false;
        KioskState.guardSuspended = false;   // selesai dari pengaturan -> blokir Pengaturan TV aktif lagi
        mode = "";
        if (web != null) {
            web.evaluateJavascript("window.__resync && window.__resync()", null);
        }
        applyMode(desired);
    }

    private void bringAppToFront() {
        try {
            Intent i = new Intent(this, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(i);
        } catch (Exception e) {
            Log.w(TAG, "bringAppToFront gagal", e);
        }
    }

    private void switchToHdmi() {
        String id = Prefs.hdmi(this);
        if (id == null || id.isEmpty()) return;
        try {
            Uri uri = TvContract.buildChannelUriForPassthroughInput(id);
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            Log.w(TAG, "pindah ke HDMI gagal", e);
        }
    }

    // ------------------------------------------------------------------ update APK

    private boolean idleForUpdate() {
        return "locked".equals(desired) && !adminMode;
    }

    private void maybeStartUpdate() {
        if (pendingApk == null || updating || stopped) return;
        long code = pendingApk.optLong("versionCode", 0);
        if (code <= Updater.installedCode(this)) {
            pendingApk = null;
            return;
        }
        ui.removeCallbacks(recheckUpdate);
        ui.postDelayed(recheckUpdate, 30000);   // cek ulang berkala selama masih ada update tertunda
        if (!idleForUpdate()) {
            sendUpdateStatus("Menunggu: TV sedang dipakai");
            return;
        }
        if (System.currentTimeMillis() < nextTryAt) return;
        if (!Updater.canInstall(this)) {
            sendUpdateStatus("Izin 'pasang aplikasi tidak dikenal' belum diberikan (buka pengaturan TV)");
            return;
        }
        if (serverHost.isEmpty()) return;
        updating = true;
        final JSONObject apk = pendingApk;
        final String host = serverHost;
        final int port = serverPort;
        sendUpdateStatus("Mengunduh 0%");
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Updater.downloadAndInstall(OverlayService.this, host, port, apk, new Updater.Progress() {
                        @Override
                        public void report(String text) {
                            sendUpdateStatus(text);
                        }
                    });
                    // sukses -> sistem mengganti aplikasi dan proses ini dimatikan; status selesai tidak diperlukan
                    // (jika tidak ada konfirmasi dalam 3 menit, anggap gagal)
                    ui.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            if (updating) finishUpdateAttempt("Gagal: tidak ada konfirmasi pemasangan");
                        }
                    }, 180000);
                } catch (final Exception e) {
                    Log.w(TAG, "update gagal", e);
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            finishUpdateAttempt("Gagal: " + e.getMessage());
                        }
                    });
                }
            }
        }, "rc-update").start();
    }

    private void finishUpdateAttempt(String status) {
        updating = false;
        nextTryAt = System.currentTimeMillis() + 10 * 60 * 1000L;   // jangan mengulang terus-menerus
        sendUpdateStatus(status);
    }

    private void sendUpdateStatus(final String text) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                if (web != null) {
                    web.evaluateJavascript("window.__updateStatus && window.__updateStatus(" + JSONObject.quote(text) + ")", null);
                }
            }
        });
    }

    // ------------------------------------------------------------------ discovery

    private void startDiscovery() {
        if (discovering) return;
        discovering = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String host = Prefs.host(OverlayService.this);
                    if (!host.isEmpty()) {
                        sendConfig(host, Prefs.port(OverlayService.this), true);
                        return;
                    }
                    while (!stopped) {
                        Object[] found = discoverOnce();
                        if (found != null) {
                            sendConfig((String) found[0], (Integer) found[1], false);
                            return;
                        }
                        sendStatus("Mencari server di jaringan... (atau isi IP server di pengaturan)");
                    }
                } finally {
                    discovering = false;
                }
            }
        }, "rc-discovery").start();
    }

    private Object[] discoverOnce() {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(2500);
            byte[] msg = "ALF_DISCOVER".getBytes("UTF-8");
            Set<InetAddress> targets = new HashSet<InetAddress>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            while (en != null && en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                if (ni.isLoopback() || !ni.isUp()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null) targets.add(b);
                }
            }
            for (InetAddress t : targets) {
                try {
                    sock.send(new DatagramPacket(msg, msg.length, t, 41234));
                } catch (Exception ignored) {
                }
            }
            byte[] buf = new byte[512];
            DatagramPacket p = new DatagramPacket(buf, buf.length);
            sock.receive(p);
            JSONObject j = new JSONObject(new String(p.getData(), 0, p.getLength(), "UTF-8"));
            if ("alf-billing".equals(j.optString("app"))) {
                return new Object[]{p.getAddress().getHostAddress(), Integer.valueOf(j.optInt("port", 3000))};
            }
        } catch (Exception ignored) {
            // timeout atau jaringan belum siap -> coba lagi
        } finally {
            if (sock != null) sock.close();
        }
        return null;
    }

    private void sendConfig(String host, int port, boolean fixed) {
        serverHost = host;
        serverPort = port;
        try {
            final JSONObject j = new JSONObject();
            j.put("unit", Prefs.unit(this));
            j.put("host", host);
            j.put("port", port);
            j.put("warnMinutes", 5);
            j.put("fixed", fixed);
            j.put("device", Prefs.device(this));
            ui.post(new Runnable() {
                @Override
                public void run() {
                    if (web != null) web.evaluateJavascript("window.__nativeConfig(" + j.toString() + ")", null);
                }
            });
        } catch (Exception e) {
            Log.e(TAG, "sendConfig", e);
        }
    }

    private void sendStatus(final String text) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                if (web != null) {
                    web.evaluateJavascript("window.__status && window.__status(" + JSONObject.quote(text) + ")", null);
                }
            }
        });
    }

    // ------------------------------------------------------------------ foreground notification

    private void startForegroundCompat() {
        String channel = "rc_tv";
        Notification.Builder nb;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(channel, "RC Game Zone Biling",
                    NotificationManager.IMPORTANCE_MIN));
            nb = new Notification.Builder(this, channel);
        } else {
            nb = new Notification.Builder(this);
        }
        nb.setContentTitle("RC Game Zone Biling")
                .setContentText("Klien TV aktif")
                .setSmallIcon(android.R.drawable.ic_lock_idle_lock);
        startForeground(1, nb.build());
    }

    // ------------------------------------------------------------------ JS bridge

    public class Bridge {
        @JavascriptInterface
        public void setMode(final String m) {
            ui.post(new Runnable() {
                @Override
                public void run() {
                    requestMode(m);
                }
            });
        }

        @JavascriptInterface
        public void rediscover() {
            startDiscovery();
        }

        @JavascriptInterface
        public boolean adminUnlock(String pin) {
            if (pin == null || !pin.equals(Prefs.pin(OverlayService.this))) return false;
            ui.post(new Runnable() {
                @Override
                public void run() {
                    enterAdmin();
                }
            });
            return true;
        }

        /** Info versi klien yang terpasang, dikirim ke server saat hello. */
        @JavascriptInterface
        public String appInfo() {
            return "{\"code\":" + Updater.installedCode(OverlayService.this) + ",\"name\":" + JSONObject.quote(Updater.installedName(OverlayService.this)) + "}";
        }

        /** Server menawarkan APK (json) atau mencabutnya (string kosong). */
        @JavascriptInterface
        public void apkAvailable(final String json) {
            ui.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        pendingApk = (json == null || json.isEmpty()) ? null : new JSONObject(json);
                    } catch (Exception e) {
                        pendingApk = null;
                    }
                    if (pendingApk == null) ui.removeCallbacks(recheckUpdate);
                    else maybeStartUpdate();
                }
            });
        }

        @JavascriptInterface
        public void log(String s) {
            Log.d(TAG, s);
        }
    }
}
