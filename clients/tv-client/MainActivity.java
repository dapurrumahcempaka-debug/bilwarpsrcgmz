package com.rcgamezone.tvclient;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.media.tv.TvInputInfo;
import android.media.tv.TvInputManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/** Layar pengaturan klien TV (dibuka dari launcher Google TV atau menu roda). */
public class MainActivity extends Activity {
    private EditText etUnit;
    private EditText etHost;
    private EditText etPort;
    private EditText etOnlineUrl;
    private EditText etClientToken;
    private EditText etPin;
    private Spinner spHdmi;
    private Spinner spDevice;
    private CheckBox cbBlock;
    private TextView tvStatus;
    private final List<String> hdmiIds = new ArrayList<String>();
    private static final String[] DEVICES = { "PS3", "PS4", "PS5" };

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private TextView label(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(15);
        t.setTextColor(0xFF8B97C4);
        t.setPadding(0, dp(14), 0, dp(4));
        return t;
    }

    private EditText edit(String hint, String value, boolean password) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setText(value);
        e.setSingleLine(true);
        e.setTextSize(20);
        e.setInputType(password
                ? (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD)
                : InputType.TYPE_CLASS_TEXT);
        return e;
    }

    private Button button(String text, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(18);
        b.setOnClickListener(l);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(10);
        b.setLayoutParams(p);
        return b;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(0xFF0A1024);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(48), dp(28), dp(48), dp(28));
        sv.addView(root);

        TextView title = new TextView(this);
        title.setText("RC Game Zone Biling - Klien TV");
        title.setTextSize(28);
        title.setTextColor(0xFFE8ECFF);
        root.addView(title);

        root.addView(label("Nama unit (harus beda tiap TV, contoh: PS4-01)"));
        etUnit = edit("PS4-01", Prefs.unit(this), false);
        root.addView(etUnit);

        root.addView(label("IP Local Bridge di LAN (kosongkan agar dicari otomatis via UDP)"));
        etHost = edit("192.168.1.10", Prefs.host(this), false);
        root.addView(etHost);

        root.addView(label("Port Local Bridge (bawaan: 3000)"));
        etPort = edit("3000", String.valueOf(Prefs.port(this)), false);
        etPort.setInputType(InputType.TYPE_CLASS_NUMBER);
        root.addView(etPort);

        root.addView(label("URL Server Online (opsional, referensi cloud)"));
        etOnlineUrl = edit("https://billing.tokoku.com", Prefs.onlineUrl(this), false);
        root.addView(etOnlineUrl);

        root.addView(label("Token Perangkat / Klien (opsional)"));
        etClientToken = edit("unit_...", Prefs.clientToken(this), true);
        root.addView(etClientToken);

        root.addView(label("Input HDMI PlayStation (dibuka otomatis saat sesi mulai)"));
        spHdmi = new Spinner(this);
        fillHdmi();
        root.addView(spHdmi);

        root.addView(label("Pilihan perangkat (dikirim ke Local Bridge agar paket harga sesuai)"));
        spDevice = new Spinner(this);
        spDevice.setAdapter(new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, DEVICES));
        int devSel = 0;
        for (int i = 0; i < DEVICES.length; i++) if (DEVICES[i].equals(Prefs.device(this))) devSel = i;
        spDevice.setSelection(devSel);
        root.addView(spDevice);

        root.addView(label("PIN admin klien (untuk membuka pengaturan dari layar kunci)"));
        etPin = edit("1234", Prefs.pin(this), true);
        root.addView(etPin);

        root.addView(label("Keamanan"));
        cbBlock = new CheckBox(this);
        cbBlock.setText("Blokir akses Pengaturan TV Android saat kiosk aktif");
        cbBlock.setTextColor(0xFFE8ECFF);
        cbBlock.setChecked(Prefs.blockSettings(this));
        root.addView(cbBlock);

        root.addView(button("Simpan & Jalankan Layanan", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                saveAndStart();
            }
        }));
        root.addView(button("Izinkan tampil di atas aplikasi lain", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openOverlaySettings();
            }
        }));
        root.addView(button("Aktifkan blokir: buka Aksesibilitas Android", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openAccessibilitySettings();
            }
        }));
        root.addView(button("Izinkan update otomatis dari Local Bridge", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openInstallSettings();
            }
        }));
        root.addView(button("Kunci kembali sekarang", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Intent i = new Intent(MainActivity.this, OverlayService.class);
                i.setAction(OverlayService.ACTION_RELOCK);
                startService(i);
                refreshStatus();
            }
        }));
        root.addView(button("Hentikan layanan", new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                stopService(new Intent(MainActivity.this, OverlayService.class));
                refreshStatus();
            }
        }));

        tvStatus = new TextView(this);
        tvStatus.setTextSize(15);
        tvStatus.setTextColor(0xFFE8ECFF);
        tvStatus.setPadding(0, dp(20), 0, 0);
        root.addView(tvStatus);

        setContentView(sv);
    }

    @Override
    protected void onResume() {
        super.onResume();
        KioskState.guardSuspended = true;
        refreshStatus();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (OverlayService.isRunning() && !OverlayService.isAdminMode()) KioskState.guardSuspended = false;
    }

    private void fillHdmi() {
        List<String> labels = new ArrayList<String>();
        hdmiIds.clear();
        labels.add("(tidak otomatis - pindah HDMI manual)");
        hdmiIds.add("");
        try {
            TvInputManager tim = (TvInputManager) getSystemService(TV_INPUT_SERVICE);
            if (tim != null) {
                for (TvInputInfo info : tim.getTvInputList()) {
                    if (info.isPassthroughInput()) {
                        CharSequence l = info.loadLabel(this);
                        labels.add(l != null ? l.toString() : info.getId());
                        hdmiIds.add(info.getId());
                    }
                }
            }
        } catch (Exception ignored) {
        }
        spHdmi.setAdapter(new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, labels));
        int sel = hdmiIds.indexOf(Prefs.hdmi(this));
        if (sel >= 0) spHdmi.setSelection(sel);
    }

    private boolean canOverlay() {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this);
    }

    private void saveAndStart() {
        String unit = etUnit.getText().toString().trim();
        if (unit.isEmpty()) {
            tvStatus.setText("Nama unit tidak boleh kosong.");
            return;
        }
        int port = 3000;
        try {
            port = Integer.parseInt(etPort.getText().toString().trim());
        } catch (Exception ignored) {
            port = 3000;
        }
        if (port < 1 || port > 65535) port = 3000;

        int pos = spHdmi.getSelectedItemPosition();
        String hdmi = (pos >= 0 && pos < hdmiIds.size()) ? hdmiIds.get(pos) : "";
        int devPos = spDevice.getSelectedItemPosition();
        String device = (devPos >= 0 && devPos < DEVICES.length) ? DEVICES[devPos] : "PS4";
        String pin = etPin.getText().toString();
        if (pin.isEmpty()) pin = "1234";

        Prefs.save(
                this,
                unit,
                etHost.getText().toString().trim(),
                port,
                etOnlineUrl.getText().toString().trim(),
                etClientToken.getText().toString().trim(),
                hdmi,
                pin,
                device
        );
        Prefs.setBlockSettings(this, cbBlock.isChecked());

        if (!canOverlay()) {
            refreshStatus();
            openOverlaySettings();
            return;
        }
        stopService(new Intent(this, OverlayService.class));
        Intent svc = new Intent(this, OverlayService.class);
        if (Build.VERSION.SDK_INT >= 26) {
            startForegroundService(svc);
        } else {
            startService(svc);
        }
        refreshStatus();
    }

    private void openOverlaySettings() {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            tvStatus.setText("Menu izin tidak tersedia di TV ini. Beri izin lewat ADB:\n"
                    + "adb shell appops set " + getPackageName() + " SYSTEM_ALERT_WINDOW allow");
        }
    }

    private void openInstallSettings() {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            }
        } catch (ActivityNotFoundException e) {
            tvStatus.setText("Menu izin tidak tersedia di TV ini. Beri izin lewat ADB:\n"
                    + "adb shell appops set " + getPackageName() + " REQUEST_INSTALL_PACKAGES allow");
        }
    }

    private boolean accessibilityEnabled() {
        try {
            String list = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            return list != null && list.contains(getPackageName() + "/" + getPackageName() + ".KioskGuardService");
        } catch (Exception e) {
            return false;
        }
    }

    private void openAccessibilitySettings() {
        try {
            startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            tvStatus.setText("Cari \"RC Game Zone Biling\" di daftar layanan Aksesibilitas lalu aktifkan.");
        } catch (ActivityNotFoundException e) {
            tvStatus.setText("Menu Aksesibilitas tidak tersedia di TV ini.");
        }
    }

    private void refreshStatus() {
        if (tvStatus == null) return;
        StringBuilder sb = new StringBuilder();
        sb.append("Izin tampil di atas aplikasi lain: ").append(canOverlay() ? "SUDAH" : "BELUM").append('\n');
        sb.append("Versi aplikasi: ").append(Updater.installedName(this)).append(" (").append(Updater.installedCode(this)).append(")\n");
        sb.append("Izin update otomatis: ").append(Updater.canInstall(this) ? "SUDAH" : "BELUM").append('\n');
        sb.append("Pengaturan tersimpan: ").append(Prefs.configured(this) ? "ya" : "belum").append('\n');
        sb.append("Unit: ").append(Prefs.unit(this)).append(" (").append(Prefs.device(this)).append(")\n");
        sb.append("Blokir Pengaturan TV: ").append(Prefs.blockSettings(this) ? "aktif" : "nonaktif")
                .append(" (Aksesibilitas: ").append(accessibilityEnabled() ? "SUDAH" : "BELUM").append(")\n");
        sb.append("Local Bridge LAN: ").append(Prefs.host(this).isEmpty() ? "otomatis (UDP LAN)" : Prefs.host(this) + ":" + Prefs.port(this)).append('\n');
        sb.append("Server Online: ").append(Prefs.onlineUrl(this).isEmpty() ? "(belum diisi)" : Prefs.onlineUrl(this));
        tvStatus.setText(sb.toString());
    }
}
