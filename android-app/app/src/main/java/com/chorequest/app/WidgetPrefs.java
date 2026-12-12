package com.chorequest.app;

import android.content.Context;
import android.content.SharedPreferences;

public class WidgetPrefs {
    private static final String FILE = "chorequest_widgets_v2";

    private static SharedPreferences get(Context ctx) {
        return ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    private static String k(int id, String field) {
        return "w_" + id + "_" + field;
    }

    public static class Config {
        public String title = "ChoreQuest";
        public boolean showHeader = true;
        public boolean showUpdatedTime = true;
        public String memberId = "all";
        public String memberName = "Famiglia";

        // Sezioni & Filtri Geek
        public boolean showFocus = true;
        public boolean showFocusDesc = true;
        public boolean hideFocusWhenDone = false;

        public boolean showRoutines = true;
        public String routineFilter = "overdue_today"; // overdue_only | overdue_today | include_warning

        public boolean showTasks = true;
        public String taskFilter = "all"; // all | persistent_only | due_soon

        public boolean showLeaderboard = true;
        public boolean showPoints = true;
        public int maxItems = 4;

        // Design & Tema Geek
        public String theme = "obsidian"; // obsidian | amoled | light | indigo | forest | warm
        public String accent = "indigo"; // indigo | emerald | amber | rose | cyan | violet | mono
        public int bgOpacity = 88; // 0..100
        public int cornerRadiusDp = 22; // 0..32
        public boolean showBorder = true;
        public boolean cardStyle = true; // true = card vetro, false = minimal trasparente
        public int textSizeSp = 12; // 10..15
    }

    public static Config load(Context ctx, int id) {
        SharedPreferences p = get(ctx);
        Config c = new Config();
        c.title = p.getString(k(id, "title"), "ChoreQuest");
        c.showHeader = p.getBoolean(k(id, "show_header"), true);
        c.showUpdatedTime = p.getBoolean(k(id, "show_updated"), true);
        c.memberId = p.getString(k(id, "member_id"), Prefs.getMemberId(ctx));
        c.memberName = p.getString(k(id, "member_name"), Prefs.getMemberName(ctx));

        c.showFocus = p.getBoolean(k(id, "show_focus"), true);
        c.showFocusDesc = p.getBoolean(k(id, "show_focus_desc"), true);
        c.hideFocusWhenDone = p.getBoolean(k(id, "hide_focus_done"), false);

        c.showRoutines = p.getBoolean(k(id, "show_routines"), true);
        c.routineFilter = p.getString(k(id, "routine_filter"), "overdue_today");

        c.showTasks = p.getBoolean(k(id, "show_tasks"), true);
        c.taskFilter = p.getString(k(id, "task_filter"), "all");

        c.showLeaderboard = p.getBoolean(k(id, "show_leaderboard"), true);
        c.showPoints = p.getBoolean(k(id, "show_points"), true);
        c.maxItems = p.getInt(k(id, "max_items"), 4);

        c.theme = p.getString(k(id, "theme"), "obsidian");
        c.accent = p.getString(k(id, "accent"), "indigo");
        c.bgOpacity = p.getInt(k(id, "bg_opacity"), 88);
        c.cornerRadiusDp = p.getInt(k(id, "corner_radius"), 22);
        c.showBorder = p.getBoolean(k(id, "show_border"), true);
        c.cardStyle = p.getBoolean(k(id, "card_style"), true);
        c.textSizeSp = p.getInt(k(id, "text_size"), 12);
        return c;
    }

    public static void save(Context ctx, int id, Config c) {
        get(ctx).edit()
                .putString(k(id, "title"), (c.title == null || c.title.trim().isEmpty()) ? "ChoreQuest" : c.title.trim())
                .putBoolean(k(id, "show_header"), c.showHeader)
                .putBoolean(k(id, "show_updated"), c.showUpdatedTime)
                .putString(k(id, "member_id"), (c.memberId == null || c.memberId.isEmpty()) ? "all" : c.memberId)
                .putString(k(id, "member_name"), (c.memberName == null || c.memberName.isEmpty()) ? "Famiglia" : c.memberName)
                .putBoolean(k(id, "show_focus"), c.showFocus)
                .putBoolean(k(id, "show_focus_desc"), c.showFocusDesc)
                .putBoolean(k(id, "hide_focus_done"), c.hideFocusWhenDone)
                .putBoolean(k(id, "show_routines"), c.showRoutines)
                .putString(k(id, "routine_filter"), c.routineFilter)
                .putBoolean(k(id, "show_tasks"), c.showTasks)
                .putString(k(id, "task_filter"), c.taskFilter)
                .putBoolean(k(id, "show_leaderboard"), c.showLeaderboard)
                .putBoolean(k(id, "show_points"), c.showPoints)
                .putInt(k(id, "max_items"), Math.max(1, Math.min(8, c.maxItems)))
                .putString(k(id, "theme"), c.theme)
                .putString(k(id, "accent"), c.accent)
                .putInt(k(id, "bg_opacity"), Math.max(0, Math.min(100, c.bgOpacity)))
                .putInt(k(id, "corner_radius"), Math.max(0, Math.min(32, c.cornerRadiusDp)))
                .putBoolean(k(id, "show_border"), c.showBorder)
                .putBoolean(k(id, "card_style"), c.cardStyle)
                .putInt(k(id, "text_size"), Math.max(10, Math.min(15, c.textSizeSp)))
                .apply();
    }

    // Cache JSON persistente per evitare schermate "Offline" in Doze o cambi rete!
    public static void saveCache(Context ctx, int id, String jsonStr) {
        if (jsonStr != null && !jsonStr.isEmpty()) {
            get(ctx).edit().putString(k(id, "cache_json"), jsonStr).apply();
        }
    }

    public static String loadCache(Context ctx, int id) {
        return get(ctx).getString(k(id, "cache_json"), "");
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
