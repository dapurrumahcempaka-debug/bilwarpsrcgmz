package com.rcgamezone.tvclient;

import android.content.Context;
import android.content.SharedPreferences;

/** Pengaturan klien TV (disimpan lokal di TV). */
final class Prefs {
    private Prefs() {}

    private static SharedPreferences sp(Context c) {
        return c.getSharedPreferences("rc_tv", Context.MODE_PRIVATE);
    }

    static String unit(Context c) { return sp(c).getString("unit", "TV-01"); }
    static String host(Context c) { return sp(c).getString("host", ""); }
    static int port(Context c) { return sp(c).getInt("port", 3000); }
    static String hdmi(Context c) { return sp(c).getString("hdmi", ""); }
    static String pin(Context c) { return sp(c).getString("pin", "1234"); }
    static String device(Context c) { return sp(c).getString("device", "PS4"); }   // PS3 | PS4 | PS5
    static boolean blockSettings(Context c) { return sp(c).getBoolean("blockSettings", true); }
    static void setBlockSettings(Context c, boolean v) { sp(c).edit().putBoolean("blockSettings", v).apply(); }
    static boolean configured(Context c) { return sp(c).getBoolean("configured", false); }

    static void save(Context c, String unit, String host, int port, String hdmi, String pin, String device) {
        sp(c).edit()
                .putString("unit", unit)
                .putString("host", host)
                .putInt("port", port)
                .putString("hdmi", hdmi)
                .putString("pin", pin)
                .putString("device", device)
                .putBoolean("configured", true)
                .apply();
    }
}
