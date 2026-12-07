package com.chorequest.app;

import android.content.Context;
import android.content.SharedPreferences;

public class Prefs {
    private static final String FILE = "chorequest_prefs";
    private static final String KEY_URL = "server_url";
    private static final String KEY_MEMBER_ID = "member_id";
    private static final String KEY_MEMBER_NAME = "member_name";
    private static final String KEY_NOTIF_ENABLED = "notif_enabled";
    private static final String KEY_LAST_TS = "last_seen_ts";
    private static final String KEY_ACCESS_TOKEN = "access_token";

    private static SharedPreferences get(Context ctx) {
        return ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    public static String getServerUrl(Context ctx) {
        String u = get(ctx).getString(KEY_URL, "");
        if (u == null) return "";
        u = u.trim();
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        return u;
    }

    public static void setServerUrl(Context ctx, String url) {
        if (url == null) url = "";
        url = url.trim();
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        get(ctx).edit().putString(KEY_URL, url).apply();
    }

    public static String getMemberId(Context ctx) {
        return get(ctx).getString(KEY_MEMBER_ID, "all");
    }

    public static void setMemberId(Context ctx, String id) {
        get(ctx).edit().putString(KEY_MEMBER_ID, (id == null || id.isEmpty()) ? "all" : id).apply();
    }

    public static String getMemberName(Context ctx) {
        return get(ctx).getString(KEY_MEMBER_NAME, "Tutta la Famiglia");
    }

    public static void setMemberName(Context ctx, String name) {
        get(ctx).edit().putString(KEY_MEMBER_NAME, (name == null || name.isEmpty()) ? "Tutta la Famiglia" : name).apply();
    }

    public static boolean isNotificationsEnabled(Context ctx) {
        return get(ctx).getBoolean(KEY_NOTIF_ENABLED, true);
    }

    public static void setNotificationsEnabled(Context ctx, boolean enabled) {
        get(ctx).edit().putBoolean(KEY_NOTIF_ENABLED, enabled).apply();
    }

    public static long getLastSeenTs(Context ctx) {
        return get(ctx).getLong(KEY_LAST_TS, 0L);
    }

    public static void setLastSeenTs(Context ctx, long ts) {
        get(ctx).edit().putLong(KEY_LAST_TS, ts).apply();
    }

    public static String getAccessToken(Context ctx) {
        String t = get(ctx).getString(KEY_ACCESS_TOKEN, "");
        return t == null ? "" : t.trim();
    }

    public static void setAccessToken(Context ctx, String token) {
        get(ctx).edit().putString(KEY_ACCESS_TOKEN, token == null ? "" : token.trim()).apply();
    }
}
