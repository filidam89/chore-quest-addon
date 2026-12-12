package com.chorequest.app;

import android.content.Context;
import android.content.SharedPreferences;

public class WidgetPrefs {
    private static final String FILE = "chorequest_widgets";

    private static SharedPreferences get(Context ctx) {
        return ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    private static String k(int id, String field) {
        return "w_" + id + "_" + field;
    }

    public static String getTitle(Context ctx, int id) {
        return get(ctx).getString(k(id, "title"), "🏆 ChoreQuest");
    }

    public static String getMemberId(Context ctx, int id) {
        return get(ctx).getString(k(id, "member_id"), Prefs.getMemberId(ctx));
    }

    public static String getMemberName(Context ctx, int id) {
        return get(ctx).getString(k(id, "member_name"), Prefs.getMemberName(ctx));
    }

    public static boolean showFocus(Context ctx, int id) {
        return get(ctx).getBoolean(k(id, "show_focus"), true);
    }

    public static boolean showRoutines(Context ctx, int id) {
        return get(ctx).getBoolean(k(id, "show_routines"), true);
    }

    public static boolean showTasks(Context ctx, int id) {
        return get(ctx).getBoolean(k(id, "show_tasks"), true);
    }

    public static boolean showLeaderboard(Context ctx, int id) {
        return get(ctx).getBoolean(k(id, "show_leaderboard"), true);
    }

    public static int getMaxItems(Context ctx, int id) {
        return get(ctx).getInt(k(id, "max_items"), 4);
    }

    public static String getTheme(Context ctx, int id) {
        return get(ctx).getString(k(id, "theme"), "dark");
    }

    public static boolean isTransparent(Context ctx, int id) {
        return get(ctx).getBoolean(k(id, "transparent"), false);
    }

    public static void save(Context ctx, int id, String title, String memberId, String memberName,
                            boolean showFocus, boolean showRoutines, boolean showTasks, boolean showLeaderboard,
                            int maxItems, String theme, boolean transparent) {
        get(ctx).edit()
                .putString(k(id, "title"), (title == null || title.trim().isEmpty()) ? "🏆 ChoreQuest" : title.trim())
                .putString(k(id, "member_id"), (memberId == null || memberId.isEmpty()) ? "all" : memberId)
                .putString(k(id, "member_name"), (memberName == null || memberName.isEmpty()) ? "Famiglia" : memberName)
                .putBoolean(k(id, "show_focus"), showFocus)
                .putBoolean(k(id, "show_routines"), showRoutines)
                .putBoolean(k(id, "show_tasks"), showTasks)
                .putBoolean(k(id, "show_leaderboard"), showLeaderboard)
                .putInt(k(id, "max_items"), Math.max(1, Math.min(8, maxItems)))
                .putString(k(id, "theme"), (theme == null || theme.isEmpty()) ? "dark" : theme)
                .putBoolean(k(id, "transparent"), transparent)
                .apply();
    }

    public static void delete(Context ctx, int id) {
        String prefix = "w_" + id + "_";
        SharedPreferences prefs = get(ctx);
        SharedPreferences.Editor ed = prefs.edit();
        for (String key : prefs.getAll().keySet()) {
            if (key.startsWith(prefix)) ed.remove(key);
        }
        ed.apply();
    }
}
