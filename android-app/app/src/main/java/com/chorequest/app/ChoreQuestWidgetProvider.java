package com.chorequest.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.TypedValue;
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
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        final PendingResult pendingResult = goAsync();
        new Thread(() -> {
            try {
                for (int widgetId : appWidgetIds) {
                    updateSingleWidgetSync(context, appWidgetManager, widgetId);
                }
            } finally {
                if (pendingResult != null) pendingResult.finish();
            }
        }).start();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
            final int widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            final AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            final PendingResult pendingResult = goAsync();
            new Thread(() -> {
                try {
                    if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
                        updateSingleWidgetSync(context, mgr, widgetId);
                    } else {
                        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, ChoreQuestWidgetProvider.class));
                        if (ids != null) {
                            for (int id : ids) updateSingleWidgetSync(context, mgr, id);
                        }
                    }
                } finally {
                    if (pendingResult != null) pendingResult.finish();
                }
            }).start();
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int id : appWidgetIds) {
            WidgetPrefs.delete(context, id);
        }
    }

    public static void refreshAllWidgets(final Context context) {
        new Thread(() -> {
            try {
                AppWidgetManager mgr = AppWidgetManager.getInstance(context);
                int[] ids = mgr.getAppWidgetIds(new ComponentName(context, ChoreQuestWidgetProvider.class));
                if (ids != null) {
                    for (int id : ids) updateSingleWidgetSync(context, mgr, id);
                }
            } catch (Exception ignored) {}
        }).start();
    }

    public static void updateSingleWidgetAsync(final Context context, final AppWidgetManager mgr, final int widgetId) {
        new Thread(() -> updateSingleWidgetSync(context, mgr, widgetId)).start();
    }

    public static void updateSingleWidgetSync(Context context, AppWidgetManager mgr, int widgetId) {
        WidgetPrefs.Config cfg = WidgetPrefs.load(context, widgetId);
        String baseUrl = Prefs.getServerUrl(context);
        String token = Prefs.getAccessToken(context);

        if (baseUrl.isEmpty()) {
            RemoteViews rv = buildStyledBase(context, widgetId, cfg);
            rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
            rv.setTextViewText(R.id.widget_status_msg, "Apri ChoreQuest per collegare il server");
            hideAllSections(rv);
            mgr.updateAppWidget(widgetId, rv);
            return;
        }

        // Prova a scaricare dati freschi (con 1 retry automatico per Doze / cambio rete)
        String freshJson = fetchWidgetJson(baseUrl, token, cfg.memberId);
        if (freshJson == null) {
            try { Thread.sleep(1500); } catch (InterruptedException ignored) {}
            freshJson = fetchWidgetJson(baseUrl, token, cfg.memberId);
        }

        boolean fromCache = false;
        String jsonToRender = freshJson;
        if (freshJson != null) {
            WidgetPrefs.saveCache(context, widgetId, freshJson);
        } else {
            String cached = WidgetPrefs.loadCache(context, widgetId);
            if (!cached.isEmpty()) {
                jsonToRender = cached;
                fromCache = true;
            }
        }

        RemoteViews rv = buildStyledBase(context, widgetId, cfg);
        if (jsonToRender == null || jsonToRender.isEmpty()) {
            rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
            rv.setTextViewText(R.id.widget_status_msg, "In attesa di connessione...");
            hideAllSections(rv);
            mgr.updateAppWidget(widgetId, rv);
            return;
        }

        try {
            JSONObject data = new JSONObject(jsonToRender);
            renderDataIntoViews(rv, cfg, data, fromCache);
        } catch (Exception e) {
            rv.setViewVisibility(R.id.widget_status_msg, View.VISIBLE);
            rv.setTextViewText(R.id.widget_status_msg, "Errore formato dati");
            hideAllSections(rv);
        }

        mgr.updateAppWidget(widgetId, rv);
    }

    private static String fetchWidgetJson(String baseUrl, String token, String memberId) {
        HttpURLConnection conn = null;
        try {
            String urlStr = baseUrl + "/api/app/widget?member_id=" + URLEncoder.encode(memberId, "UTF-8");
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("X-ChoreQuest-Token", token);
            }
            if (conn.getResponseCode() == 200) {
                BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                return sb.toString();
            }
            return null;
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void renderDataIntoViews(RemoteViews rv, WidgetPrefs.Config cfg, JSONObject data, boolean fromCache) {
        rv.setViewVisibility(R.id.widget_status_msg, View.GONE);

        String updated = data.optString("updated_at", "");
        if (cfg.showUpdatedTime && !updated.isEmpty()) {
            rv.setViewVisibility(R.id.widget_updated, View.VISIBLE);
            rv.setTextViewText(R.id.widget_updated, fromCache ? updated + " · cache" : updated);
        } else {
            rv.setViewVisibility(R.id.widget_updated, View.GONE);
        }

        // 1. Stanza del Giorno
        JSONObject df = data.optJSONObject("daily_focus");
        boolean dfDone = df != null && df.optBoolean("member_completed", false);
        if (cfg.showFocus && df != null && !(cfg.hideFocusWhenDone && dfDone)) {
            rv.setViewVisibility(R.id.widget_sec_focus, View.VISIBLE);
            String room = df.optString("name", "");
            String desc = df.optString("description", "");
            int pts = df.optInt("points", 10);
            rv.setTextViewText(R.id.widget_focus_title, room);
            rv.setTextViewText(R.id.widget_focus_badge,
                    dfDone ? "FATTA ✓" : (cfg.showPoints ? ("+" + pts + " pt") : "DA FARE"));
            if (cfg.showFocusDesc && !desc.isEmpty()) {
                rv.setViewVisibility(R.id.widget_focus_desc, View.VISIBLE);
                rv.setTextViewText(R.id.widget_focus_desc, desc);
            } else {
                rv.setViewVisibility(R.id.widget_focus_desc, View.GONE);
            }
        } else {
            rv.setViewVisibility(R.id.widget_sec_focus, View.GONE);
        }

        // 2. Routine (con filtri geek: overdue_only | overdue_today | include_warning)
        if (cfg.showRoutines) {
            rv.setViewVisibility(R.id.widget_sec_routines, View.VISIBLE);
            JSONArray overdue = data.optJSONArray("overdue_routines");
            JSONArray today = data.optJSONArray("today_routines");
            JSONArray warning = data.optJSONArray("warning_routines");

            StringBuilder rBody = new StringBuilder();
            int shown = 0;
            int totalMatched = 0;

            if (overdue != null) {
                totalMatched += overdue.length();
                for (int i = 0; i < overdue.length() && shown < cfg.maxItems; i++) {
                    JSONObject r = overdue.optJSONObject(i);
                    if (r == null) continue;
                    if (rBody.length() > 0) rBody.append("\n");
                    rBody.append("● ").append(r.optString("name"))
                            .append("  ·  -").append(r.optInt("overdue_days", 1)).append("g");
                    if (cfg.showPoints && r.optInt("points", 0) > 0) rBody.append("  +").append(r.optInt("points")).append("pt");
                    shown++;
                }
            }
            if (!"overdue_only".equals(cfg.routineFilter) && today != null) {
                totalMatched += today.length();
                for (int i = 0; i < today.length() && shown < cfg.maxItems; i++) {
                    JSONObject r = today.optJSONObject(i);
                    if (r == null) continue;
                    if (rBody.length() > 0) rBody.append("\n");
                    rBody.append("◐ ").append(r.optString("name")).append("  ·  Oggi");
                    if (cfg.showPoints && r.optInt("points", 0) > 0) rBody.append("  +").append(r.optInt("points")).append("pt");
                    shown++;
                }
            }
            if ("include_warning".equals(cfg.routineFilter) && warning != null) {
                totalMatched += warning.length();
                for (int i = 0; i < warning.length() && shown < cfg.maxItems; i++) {
                    JSONObject r = warning.optJSONObject(i);
                    if (r == null) continue;
                    if (rBody.length() > 0) rBody.append("\n");
                    rBody.append("○ ").append(r.optString("name"))
                            .append("  ·  tra ").append(r.optInt("days_remaining", 1)).append("g");
                    shown++;
                }
            }

            rv.setTextViewText(R.id.widget_routines_count, totalMatched > 0 ? String.valueOf(totalMatched) : "OK");
            if (shown == 0) {
                rBody.append("Nessuna routine in attesa");
            } else if (totalMatched > shown) {
                rBody.append("\n+ altre ").append(totalMatched - shown);
            }
            rv.setTextViewText(R.id.widget_routines_body, rBody.toString());
        } else {
            rv.setViewVisibility(R.id.widget_sec_routines, View.GONE);
        }

        // 3. Task Singoli (con filtri geek: all | persistent_only | due_soon)
        if (cfg.showTasks) {
            rv.setViewVisibility(R.id.widget_sec_tasks, View.VISIBLE);
            JSONArray tasks = data.optJSONArray("pending_tasks");
            StringBuilder tBody = new StringBuilder();
            int shown = 0;
            int totalMatched = 0;

            if (tasks != null) {
                for (int i = 0; i < tasks.length(); i++) {
                    JSONObject t = tasks.optJSONObject(i);
                    if (t == null) continue;
                    boolean pers = t.optBoolean("is_persistent", false);
                    boolean fut = t.optBoolean("is_future", false);
                    int days = t.optInt("days_until", 0);

                    if ("persistent_only".equals(cfg.taskFilter) && !pers) continue;
                    if ("due_soon".equals(cfg.taskFilter) && fut && days > 1) continue;

                    totalMatched++;
                    if (shown < cfg.maxItems) {
                        if (tBody.length() > 0) tBody.append("\n");
                        String marker = pers ? "▪ " : (fut ? "· " : "● ");
                        String when = fut ? ("tra " + days + "g") : (days == 0 ? "Oggi" : "Scaduto");
                        tBody.append(marker).append(t.optString("title")).append("  ·  ").append(when);
                        if (cfg.showPoints && t.optInt("points", 0) > 0) tBody.append("  +").append(t.optInt("points")).append("pt");
                        shown++;
                    }
                }
            }

            rv.setTextViewText(R.id.widget_tasks_count, totalMatched > 0 ? String.valueOf(totalMatched) : "0");
            if (shown == 0) {
                tBody.append("Nessun task in sospeso");
            } else if (totalMatched > shown) {
                tBody.append("\n+ altri ").append(totalMatched - shown);
            }
            rv.setTextViewText(R.id.widget_tasks_body, tBody.toString());
        } else {
            rv.setViewVisibility(R.id.widget_sec_tasks, View.GONE);
        }

        // 4. Classifica Settimanale
        if (cfg.showLeaderboard) {
            JSONArray lb = data.optJSONArray("leaderboard");
            if (lb != null && lb.length() > 0) {
                rv.setViewVisibility(R.id.widget_sec_leaderboard, View.VISIBLE);
                StringBuilder lbStr = new StringBuilder();
                for (int i = 0; i < Math.min(lb.length(), 3); i++) {
                    JSONObject m = lb.optJSONObject(i);
                    if (m == null) continue;
                    if (i > 0) lbStr.append("   ·   ");
                    lbStr.append("#").append(i + 1).append(" ").append(m.optString("name"))
                            .append(" ").append(m.optInt("weekly_points", 0)).append("pt");
                }
                rv.setTextViewText(R.id.widget_leaderboard_body, lbStr.toString());
            } else {
                rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
            }
        } else {
            rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
        }
    }

    private static void hideAllSections(RemoteViews rv) {
        rv.setViewVisibility(R.id.widget_sec_focus, View.GONE);
        rv.setViewVisibility(R.id.widget_sec_routines, View.GONE);
        rv.setViewVisibility(R.id.widget_sec_tasks, View.GONE);
        rv.setViewVisibility(R.id.widget_sec_leaderboard, View.GONE);
    }

    public static int[] getThemePalette(String theme) {
        // [bgColor, primaryText, secondaryText, mutedText, borderColor, isLight(0/1)]
        if ("light".equals(theme)) {
            return new int[]{ Color.parseColor("#F8FAFC"), Color.parseColor("#0F172A"), Color.parseColor("#334155"), Color.parseColor("#64748B"), Color.parseColor("#CBD5E1"), 1 };
        } else if ("amoled".equals(theme)) {
            return new int[]{ Color.parseColor("#000000"), Color.parseColor("#FFFFFF"), Color.parseColor("#D4D4D8"), Color.parseColor("#71717A"), Color.parseColor("#27272A"), 0 };
        } else if ("indigo".equals(theme)) {
            return new int[]{ Color.parseColor("#1E1B4B"), Color.parseColor("#FFFFFF"), Color.parseColor("#E0E7FF"), Color.parseColor("#A5B4FC"), Color.parseColor("#4F46E5"), 0 };
        } else if ("forest".equals(theme)) {
            return new int[]{ Color.parseColor("#062C22"), Color.parseColor("#ECFDF5"), Color.parseColor("#D1FAE5"), Color.parseColor("#6EE7B7"), Color.parseColor("#047857"), 0 };
        } else if ("warm".equals(theme)) {
            return new int[]{ Color.parseColor("#1C1917"), Color.parseColor("#FAFAF9"), Color.parseColor("#E7E5E4"), Color.parseColor("#A8A29E"), Color.parseColor("#44403C"), 0 };
        }
        // obsidian (default)
        return new int[]{ Color.parseColor("#0F172A"), Color.parseColor("#F8FAFC"), Color.parseColor("#CBD5E1"), Color.parseColor("#94A3B8"), Color.parseColor("#334155"), 0 };
    }

    public static int getAccentColor(String accent, boolean isLight) {
        if ("emerald".equals(accent)) return Color.parseColor(isLight ? "#059669" : "#34D399");
        if ("amber".equals(accent)) return Color.parseColor(isLight ? "#D97706" : "#FBBF24");
        if ("rose".equals(accent)) return Color.parseColor(isLight ? "#E11D48" : "#FB7185");
        if ("cyan".equals(accent)) return Color.parseColor(isLight ? "#0284C7" : "#38BDF8");
        if ("violet".equals(accent)) return Color.parseColor(isLight ? "#7C3AED" : "#A78BFA");
        if ("mono".equals(accent)) return Color.parseColor(isLight ? "#334155" : "#E2E8F0");
        return Color.parseColor(isLight ? "#4F46E5" : "#818CF8"); // indigo
    }

    private static Bitmap createBackgroundBitmap(int baseColor, int borderColor, int opacityPct, int radiusDp, boolean showBorder) {
        int w = 360;
        int h = 240;
        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        if (opacityPct <= 0 && !showBorder) return bmp;

        float r = radiusDp * 2.2f;
        float strokeW = showBorder ? 2.5f : 0f;
        RectF rect = new RectF(strokeW, strokeW, w - strokeW, h - strokeW);

        if (opacityPct > 0) {
            int alpha = Math.round((opacityPct / 100f) * 255f);
            Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
            fill.setColor(Color.argb(alpha, Color.red(baseColor), Color.green(baseColor), Color.blue(baseColor)));
            canvas.drawRoundRect(rect, r, r, fill);
        }

        if (showBorder) {
            Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
            stroke.setStyle(Paint.Style.STROKE);
            stroke.setStrokeWidth(strokeW);
            int bAlpha = Math.max(70, Math.round((Math.max(opacityPct, 35) / 100f) * 210f));
            stroke.setColor(Color.argb(bAlpha, Color.red(borderColor), Color.green(borderColor), Color.blue(borderColor)));
            canvas.drawRoundRect(rect, r, r, stroke);
        }
        return bmp;
    }

    private static RemoteViews buildStyledBase(Context ctx, int widgetId, WidgetPrefs.Config cfg) {
        RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_chorequest);

        int[] pal = getThemePalette(cfg.theme);
        boolean isLight = pal[5] == 1;
        int accent = getAccentColor(cfg.accent, isLight);
        int danger = Color.parseColor(isLight ? "#DC2626" : "#FB7185");
        int okGreen = Color.parseColor(isLight ? "#059669" : "#34D399");

        // Sfondo dinamico glassmorphism
        Bitmap bgBmp = createBackgroundBitmap(pal[0], pal[4], cfg.bgOpacity, cfg.cornerRadiusDp, cfg.showBorder);
        rv.setImageViewBitmap(R.id.widget_bg_img, bgBmp);

        // Stile sezioni (Card vetro vs Minimal)
        int cardRes = cfg.cardStyle
                ? (isLight ? R.drawable.widget_card_light : R.drawable.widget_card_dark)
                : 0;
        rv.setInt(R.id.widget_sec_focus, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_routines, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_tasks, "setBackgroundResource", cardRes);
        rv.setInt(R.id.widget_sec_leaderboard, "setBackgroundResource", cardRes);

        // Header
        rv.setViewVisibility(R.id.widget_header_row, cfg.showHeader ? View.VISIBLE : View.GONE);
        rv.setTextViewText(R.id.widget_title, cfg.title.toUpperCase());
        rv.setTextColor(R.id.widget_title, pal[1]);
        rv.setTextColor(R.id.widget_updated, pal[3]);
        rv.setTextColor(R.id.widget_status_msg, pal[2]);

        // Colori sezioni coordinati con l'accento scelto
        rv.setTextColor(R.id.widget_focus_kicker, accent);
        rv.setTextColor(R.id.widget_focus_badge, okGreen);
        rv.setTextColor(R.id.widget_focus_title, pal[1]);
        rv.setTextColor(R.id.widget_focus_desc, pal[3]);

        rv.setTextColor(R.id.widget_routines_header, danger);
        rv.setTextColor(R.id.widget_routines_count, danger);
        rv.setTextColor(R.id.widget_routines_body, pal[2]);

        rv.setTextColor(R.id.widget_tasks_header, accent);
        rv.setTextColor(R.id.widget_tasks_count, accent);
        rv.setTextColor(R.id.widget_tasks_body, pal[2]);

        rv.setTextColor(R.id.widget_leaderboard_header, pal[3]);
        rv.setTextColor(R.id.widget_leaderboard_body, pal[1]);

        // Dimensione testo personalizzata (10..15sp)
        float bodySp = cfg.textSizeSp;
        float kickerSp = Math.max(8f, bodySp - 2.5f);
        rv.setTextViewTextSize(R.id.widget_focus_kicker, TypedValue.COMPLEX_UNIT_SP, kickerSp);
        rv.setTextViewTextSize(R.id.widget_focus_title, TypedValue.COMPLEX_UNIT_SP, bodySp + 3f);
        rv.setTextViewTextSize(R.id.widget_focus_desc, TypedValue.COMPLEX_UNIT_SP, Math.max(9.5f, bodySp - 1f));
        rv.setTextViewTextSize(R.id.widget_routines_header, TypedValue.COMPLEX_UNIT_SP, kickerSp);
        rv.setTextViewTextSize(R.id.widget_routines_body, TypedValue.COMPLEX_UNIT_SP, bodySp);
        rv.setTextViewTextSize(R.id.widget_tasks_header, TypedValue.COMPLEX_UNIT_SP, kickerSp);
        rv.setTextViewTextSize(R.id.widget_tasks_body, TypedValue.COMPLEX_UNIT_SP, bodySp);
        rv.setTextViewTextSize(R.id.widget_leaderboard_header, TypedValue.COMPLEX_UNIT_SP, kickerSp);
        rv.setTextViewTextSize(R.id.widget_leaderboard_body, TypedValue.COMPLEX_UNIT_SP, bodySp);

        // Tap silenzioso sull'orario per refresh manuale discreto (senza icone brutte!)
        Intent refIntent = new Intent(ctx, ChoreQuestWidgetProvider.class);
        refIntent.setAction(ACTION_REFRESH);
        refIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        PendingIntent refPi = PendingIntent.getBroadcast(ctx, widgetId * 10 + 1, refIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        rv.setOnClickPendingIntent(R.id.widget_updated, refPi);

        // Deep-link diretto su ogni sezione
        rv.setOnClickPendingIntent(R.id.widget_title, makeDeepLinkPi(ctx, widgetId * 10 + 3, "home", "", cfg.memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_focus, makeDeepLinkPi(ctx, widgetId * 10 + 4, "daily_focus", "", cfg.memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_routines, makeDeepLinkPi(ctx, widgetId * 10 + 5, "overdue", "", cfg.memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_tasks, makeDeepLinkPi(ctx, widgetId * 10 + 6, "pending_tasks", "", cfg.memberId));
        rv.setOnClickPendingIntent(R.id.widget_sec_leaderboard, makeDeepLinkPi(ctx, widgetId * 10 + 7, "leaderboard", "", cfg.memberId));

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
