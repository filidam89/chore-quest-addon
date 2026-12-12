package com.chorequest.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

public class ChoreQuestWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_REFRESH = "com.chorequest.app.WIDGET_REFRESH";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int widgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, widgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
            int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                updateSingleWidget(context, mgr, widgetId);
            } else {
                refreshAllWidgets(context);
            }
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            WidgetPrefs.delete(context, id);
        }
    }

    public static void refreshAllWidgets(Context context) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(context, ChoreQuestWidgetProvider.class));
            if (ids != null) {
                for (int id : ids) {
                    updateSingleWidget(context, mgr, id);
                }
            }
        } catch (Exception ignored) {}
    }

    public static void updateSingleWidget(final Context context, final AppWidgetManager mgr, final int widgetId) {
        final String baseUrl = Prefs.getServerUrl(context);
        final String token = Prefs.getAccessToken(context);
        final String title = WidgetPrefs.getTitle(context, widgetId);
        final String memberId = WidgetPrefs.getMemberId(context, widgetId);
        final boolean showFocus = WidgetPrefs.showFocus(context, widgetId);
        final boolean showRoutines = WidgetPrefs.showRoutines(context, widgetId);
        final boolean showTasks = WidgetPrefs.showTasks(context, widgetId);
        final boolean showLeaderboard = WidgetPrefs.showLeaderboard(context, widgetId);
        final int maxItems = WidgetPrefs.getMaxItems(context, widgetId);
        final String theme = WidgetPrefs.getTheme(context, widgetId);
        final boolean transparent = WidgetPrefs.isTransparent(context, widgetId);

        if (baseUrl.isEmpty()) {
            RemoteViews rv = buildBaseViews(context, widgetId, title, theme, transparent, memberId);
            rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
            rv.setTextViewText(R.id.widget_status_msg, "⚙️ Apri l'app ChoreQuest per configurare il server.");
            rv.setViewVisibility(R.id.widget_sec_focus, View.GONE);
            rv.setViewVisibility(R.id.widget_sec_routines, View.GONE);
            rv.setViewVisibility(R.id.widget_sec_tasks, View.GONE);
            rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
            mgr.updateAppWidget(widgetId, rv);
            return;
        }

        new Thread(() -> {
            RemoteViews rv = buildBaseViews(context, widgetId, title, theme, transparent, memberId);
            try {
                String urlStr = baseUrl + "/api/app/widget?member_id=" + URLEncoder.encode(memberId, "UTF-8");
                HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                if (!token.isEmpty()) conn.setRequestProperty("X-ChoreQuest-Token", token);

                int code = conn.getResponseCode();
                if (code == 200) {
                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();

                    JSONObject data = new JSONObject(sb.toString());
                    rv.setTextViewText(R.id.widget_updated, data.optString("updated_at", ""));
                    rv.setViewVisibility(R.id.widget_status_msg, View.GONE);

                    // 1. Stanza del Giorno
                    JSONObject df = data.optJSONObject("daily_focus");
                    if (showFocus && df != null) {
                        rv.setViewVisibility(R.id.widget_sec_focus, View.VISIBLE);
                        boolean done = df.optBoolean("member_completed", false);
                        String room = df.optString("name", "");
                        String desc = df.optString("description", "");
                        rv.setTextViewText(R.id.widget_focus_title,
                                (done ? "✅ " : "🌟 ") + "Giornata del " + room + (done ? " (Fatta!)" : ""));
                        if (!desc.isEmpty()) {
                            rv.setViewVisibility(R.id.widget_focus_desc, View.VISIBLE);
                            rv.setTextViewText(R.id.widget_focus_desc, desc);
                        } else {
                            rv.setViewVisibility(R.id.widget_focus_desc, View.GONE);
                        }
                    } else {
                        rv.setViewVisibility(R.id.widget_sec_focus, View.GONE);
                    }

                    // 2. Routine Scadute & Oggi
                    if (showRoutines) {
                        rv.setViewVisibility(R.id.widget_sec_routines, View.VISIBLE);
                        JSONArray overdue = data.optJSONArray("overdue_routines");
                        JSONArray today = data.optJSONArray("today_routines");
                        int oCount = overdue != null ? overdue.length() : 0;
                        int tCount = today != null ? today.length() : 0;
                        rv.setTextViewText(R.id.widget_routines_header,
                                "🚨 Routine (" + oCount + " scadute, " + tCount + " oggi)");
                        StringBuilder rBody = new StringBuilder();
                        int shown = 0;
                        if (overdue != null) {
                            for (int i = 0; i < overdue.length() && shown < maxItems; i++) {
                                JSONObject r = overdue.getJSONObject(i);
                                if (rBody.length() > 0) rBody.append("\n");
                                rBody.append("🔴 ").append(r.optString("name"))
                                        .append(" (").append(r.optInt("overdue_days", 1)).append("gg fa)");
                                shown++;
                            }
                        }
                        if (today != null) {
                            for (int i = 0; i < today.length() && shown < maxItems; i++) {
                                JSONObject r = today.getJSONObject(i);
                                if (rBody.length() > 0) rBody.append("\n");
                                rBody.append("🟡 ").append(r.optString("name")).append(" (Oggi)");
                                shown++;
                            }
                        }
                        if (shown == 0) rBody.append("✅ Nessuna routine urgente!");
                        else if ((oCount + tCount) > shown) rBody.append("\n...e altre ").append((oCount + tCount) - shown);
                        rv.setTextViewText(R.id.widget_routines_body, rBody.toString());
                    } else {
                        rv.setViewVisibility(R.id.widget_sec_routines, View.GONE);
                    }

                    // 3. Task Singoli in Sospeso
                    if (showTasks) {
                        rv.setViewVisibility(R.id.widget_sec_tasks, View.VISIBLE);
                        JSONArray tasks = data.optJSONArray("pending_tasks");
                        int tLen = tasks != null ? tasks.length() : 0;
                        rv.setTextViewText(R.id.widget_tasks_header, "📋 Task in Sospeso (" + tLen + ")");
                        StringBuilder tBody = new StringBuilder();
                        if (tLen == 0) {
                            tBody.append("✨ Nessun task in sospeso!");
                        } else {
                            int limit = Math.min(tLen, maxItems);
                            for (int i = 0; i < limit; i++) {
                                JSONObject t = tasks.getJSONObject(i);
                                if (tBody.length() > 0) tBody.append("\n");
                                boolean pers = t.optBoolean("is_persistent", false);
                                boolean fut = t.optBoolean("is_future", false);
                                int days = t.optInt("days_until", 0);
                                String icon = pers ? "📌 " : (fut ? "📅 " : "⚠️ ");
                                String when = fut ? ("tra " + days + "gg") : (days == 0 ? "Oggi" : "Scaduto");
                                tBody.append(icon).append(t.optString("title")).append(" (").append(when).append(")");
                            }
                            if (tLen > limit) tBody.append("\n...e altri ").append(tLen - limit);
                        }
                        rv.setTextViewText(R.id.widget_tasks_body, tBody.toString());
                    } else {
                        rv.setViewVisibility(R.id.widget_sec_tasks, View.GONE);
                    }

                    // 4. Classifica Settimanale
                    if (showLeaderboard) {
                        JSONArray lb = data.optJSONArray("leaderboard");
                        if (lb != null && lb.length() > 0) {
                            rv.setViewVisibility(R.id.widget_sec_leaderboard, View.VISIBLE);
                            StringBuilder lbStr = new StringBuilder();
                            String[] medals = {"🥇", "🥈", "🥉"};
                            for (int i = 0; i < Math.min(lb.length(), 3); i++) {
                                JSONObject m = lb.getJSONObject(i);
                                if (i > 0) lbStr.append("  •  ");
                                lbStr.append(medals[i]).append(" ").append(m.optString("name"))
                                        .append(" ").append(m.optInt("weekly_points", 0)).append("pt");
                            }
                            rv.setTextViewText(R.id.widget_leaderboard_body, lbStr.toString());
                        } else {
                            rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
                        }
                    } else {
                        rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
                    }
                } else {
                    rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
                    rv.setTextViewText(R.id.widget_status_msg, code == 401
                            ? "🔒 Chiave Famiglia richiesta (apri ⚙️ nell'app)"
                            : "⚠️ Errore server HTTP " + code);
                }
                conn.disconnect();
            } catch (Exception e) {
                rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
                rv.setTextViewText(R.id.widget_status_msg, "📡 Offline — tocca 🔄 per riprovare");
            }
            mgr.updateAppWidget(widgetId, rv);
        }).start();
    }

    private static RemoteViews buildBaseViews(Context ctx, int widgetId, String title, String theme, boolean transparent, String memberId) {
        RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_chorequest);
        rv.setTextViewText(R.id.widget_title, title);

        boolean isLight = "light".equals(theme);
        int bgRes;
        if (isLight) bgRes = transparent ? R.drawable.widget_bg_light_trans : R.drawable.widget_bg_light;
        else if ("indigo".equals(theme)) bgRes = transparent ? R.drawable.widget_bg_indigo_trans : R.drawable.widget_bg_indigo;
        else if ("amoled".equals(theme)) bgRes = transparent ? R.drawable.widget_bg_amoled_trans : R.drawable.widget_bg_amoled;
        else bgRes = transparent ? R.drawable.widget_bg_dark_trans : R.drawable.widget_bg_dark;

        int cardRes = isLight ? R.drawable.widget_card_light : R.drawable.widget_card_dark;
        int primaryTxt = isLight ? Color.parseColor("#0F172A") : Color.WHITE;
        int secondaryTxt = isLight ? Color.parseColor("#334155") : Color.parseColor("#E2E8F0");
        int mutedTxt = isLight ? Color.parseColor("#64748B") : Color.parseColor("#94A3B8");
        int focusColor = isLight ? Color.parseColor("#B45309") : Color.parseColor("#FBBF24");
        int routColor = isLight ? Color.parseColor("#BE123C") : Color.parseColor("#FB7185");
        int taskColor = isLight ? Color.parseColor("#0369A1") : Color.parseColor("#38BDF8");
        int lbColor = isLight ? Color.parseColor("#92400E") : Color.parseColor("#FDE68A");

        rv.setInt(R.id.widget_root, "setBackgroundResource", bgRes);
        rv.setInt(R.id.widget_sec_focus, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_routines, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_tasks, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_leaderboard, "setBackgroundResource", cardRes);

        rv.setTextColor(R.id.widget_title, primaryTxt);
        rv.setTextColor(R.id.widget_updated, mutedTxt);
        rv.setTextColor(R.id.widget_status_msg, secondaryTxt);
        rv.setTextColor(R.id.widget_focus_title, focusColor);
        rv.setTextColor(R.id.widget_focus_desc, secondaryTxt);
        rv.setTextColor(R.id.widget_routines_header, routColor);
        rv.setTextColor(R.id.widget_routines_body, secondaryTxt);
        rv.setTextColor(R.id.widget_tasks_header, taskColor);
        rv.setTextColor(R.id.widget_tasks_body, secondaryTxt);
        rv.setTextColor(R.id.widget_leaderboard_body, lbColor);

        // Pulsante Refresh
        Intent refIntent = new Intent(ctx, ChoreQuestWidgetProvider.class);
        refIntent.setAction(ACTION_REFRESH);
        refIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        PendingIntent refPi = PendingIntent.getBroadcast(ctx, widgetId * 10 + 1, refIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        rv.setOnClickPendingIntent(R.id.widget_btn_refresh, refPi);

        // Pulsante Configurazione Widget
        Intent cfgIntent = new Intent(ctx, WidgetConfigActivity.class);
        cfgIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        PendingIntent cfgPi = PendingIntent.getActivity(ctx, widgetId * 10 + 2, cfgIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        rv.setOnClickPendingIntent(R.id.widget_btn_config, cfgPi);

        // Deep-link su ogni sezione del widget!
        rv.setOnClickPendingIntent(R.id.widget_title, makeDeepLinkPi(ctx, widgetId * 10 + 3, "home", "", memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_focus, makeDeepLinkPi(ctx, widgetId * 10 + 4, "daily_focus", "", memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_routines, makeDeepLinkPi(ctx, widgetId * 10 + 5, "overdue", "", memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_tasks, makeDeepLinkPi(ctx, widgetId * 10 + 6, "pending_tasks", "", memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_leaderboard, makeDeepLinkPi(ctx, widgetId * 10 + 7, "leaderboard", "", memberId));

        return rv;
    }

    private static PendingIntent makeDeepLinkPi(Context ctx, int reqCode, String dlType, String dlId, String memberId) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra("cq_dl", dlType);
        if (dlId != null && !dlId.isEmpty()) i.putExtra("cq_id", dlId);
        if (memberId != null && !memberId.isEmpty() && !"all".equals(memberId)) i.putExtra("cq_member", memberId);
        return PendingIntent.getActivity(ctx, reqCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
