package com.rcgamezone.tvclient;

import android.accessibilityservice.AccessibilityService;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.List;

/**
 * Memantau aplikasi yang tampil di layar (lewat izin Aksesibilitas). Jika pelanggan mencoba
 * membuka aplikasi Pengaturan Android/TV saat kiosk sedang berjalan (billing menyala / sedang
 * dipakai bermain), aplikasi Pengaturan langsung ditutup dan layar kiosk dikembalikan ke depan.
 * Admin tetap bisa membuka Pengaturan lewat menu roda + PIN di layar klien (lihat OverlayService).
 *
 * Harus diaktifkan manual sekali oleh pemilik lewat Pengaturan Android > Aksesibilitas
 * (tombol pintasan disediakan di layar pengaturan aplikasi ini).
 */
public class KioskGuardService extends AccessibilityService {
    private static final String TAG = "RCTVGuard";
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        Log.d(TAG, "KioskGuardService aktif");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getPackageName() == null) return;
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;

        String pk0 = event.getPackageName().toString();
        if (System.currentTimeMillis() < KioskState.installClickUntil && pk0.contains("packageinstaller")) {
            clickInstallSoon(0);   // dialog konfirmasi update dari server: tekan Pasang/Perbarui otomatis
            return;
        }

        if (KioskState.guardSuspended) return;           // admin sedang di menu pengaturan / layanan belum jalan
        if (!Prefs.blockSettings(this)) return;           // fitur dimatikan oleh admin

        String pkg = event.getPackageName().toString();
        if (pkg.equals(getPackageName())) return;         // aplikasi kita sendiri, biarkan

        if (looksLikeSettings(pkg)) {
            Log.d(TAG, "Blokir akses: " + pkg);
            performGlobalAction(GLOBAL_ACTION_HOME);
            ui.postDelayed(new Runnable() {
                @Override
                public void run() {
                    OverlayService.resumeAfterGuardBlock();
                }
            }, 350);
        }
    }

    private static final String[] BTN = { "install", "instal", "pasang", "update", "perbarui", "perbaharui" };

    private void clickInstallSoon(final int attempt) {
        ui.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (System.currentTimeMillis() >= KioskState.installClickUntil) return;
                if (!clickInstall() && attempt < 8) clickInstallSoon(attempt + 1);
            }
        }, attempt == 0 ? 400 : 700);
    }

    private boolean clickInstall() {
        // jendela installer bisa tertutup overlay kunci milik kita, jadi cari lewat daftar semua jendela
        List<AccessibilityWindowInfo> wins = getWindows();
        if (wins == null) return false;
        for (AccessibilityWindowInfo w : wins) {
            AccessibilityNodeInfo root = w.getRoot();
            if (root == null) continue;
            try {
                CharSequence pk = root.getPackageName();
                if (pk == null || !pk.toString().contains("packageinstaller")) continue;
                for (String t : BTN) {
                    List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByText(t);
                    if (nodes == null) continue;
                    for (AccessibilityNodeInfo n : nodes) {
                        CharSequence tx = n.getText();
                        if (tx == null || !n.isEnabled()) continue;
                        String s = tx.toString().trim().toLowerCase();
                        boolean isBtn = n.getClassName() != null && n.getClassName().toString().endsWith("Button");
                        if (isBtn && (s.equals(t) || s.startsWith(t + " "))) {
                            if (n.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                                KioskState.installClickUntil = System.currentTimeMillis() + 15000L;
                                return true;
                            }
                        }
                    }
                }
            } finally {
                root.recycle();
            }
        }
        return false;
    }

    private boolean looksLikeSettings(String pkg) {
        // cakup berbagai merk TV: Google TV, Android TV bawaan vendor, dsb.
        return pkg.equals("com.android.tv.settings")
                || pkg.equals("com.android.settings")
                || pkg.contains(".tvsettings")
                || pkg.contains(".settings.intelligence")
                || (pkg.contains("settings") && pkg.startsWith("com.android."))
                || (pkg.contains("settings") && pkg.startsWith("com.google."));
    }

    @Override
    public void onInterrupt() {
        // tidak ada yang perlu dilakukan
    }
}
