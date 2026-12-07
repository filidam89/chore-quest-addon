package com.chorequest.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class NotificationService extends Service {
    private static final String CH_SERVICE = "chorequest_bg_service";
    private static final String CH_URGENT = "ChoreQuest_Urgent";
    private static final String CH_REMINDERS = "ChoreQuest_Reminders";
    private static final String CH_GENERAL = "ChoreQuest_General";
    private static final int FG_NOTIF_ID = 1001;

    private ScheduledExecutorService scheduler;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        Notification fg = buildForegroundNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(FG_NOTIF_ID, fg, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(FG_NOTIF_ID, fg);
        }

        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollServer, 3, 25, TimeUnit.SECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!Prefs.isNotificationsEnabled(this) || Prefs.getServerUrl(this).isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel bg = new NotificationChannel(
                CH_SERVICE, "Servizio Notifiche ChoreQuest", NotificationManager.IMPORTANCE_MIN);
        bg.setDescription("Mantiene attive le notifiche indipendenti da Home Assistant");
        bg.setShowBadge(false);
        nm.createNotificationChannel(bg);

        NotificationChannel urgent = new NotificationChannel(
                CH_URGENT, "ChoreQuest - Urgenze & Scadute", NotificationManager.IMPORTANCE_HIGH);
        urgent.enableVibration(true);
        urgent.setVibrationPattern(new long[]{0, 300, 150, 300});
        nm.createNotificationChannel(urgent);

        NotificationChannel reminders = new NotificationChannel(
                CH_REMINDERS, "ChoreQuest - Promemoria & Riepiloghi", NotificationManager.IMPORTANCE_HIGH);
        reminders.enableVibration(true);
        nm.createNotificationChannel(reminders);

        NotificationChannel general = new NotificationChannel(
                CH_GENERAL, "ChoreQuest - Attività & Generali", NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(general);
    }

    private Notification buildForegroundNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(
                this, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                ? new Notification.Builder(this, CH_SERVICE)
                : new Notification.Builder(this);

        return b.setContentTitle("ChoreQuest attivo")
                .setContentText("Notifiche indipendenti attive per " + Prefs.getMemberName(this))
                .setSmallIcon(R.drawable.ic_notif)
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
    }

    private void pollServer() {
        try {
            String baseUrl = Prefs.getServerUrl(this);
            if (baseUrl.isEmpty() || !Prefs.isNotificationsEnabled(this)) return;

            String memberId = Prefs.getMemberId(this);
            long lastTs = Prefs.getLastSeenTs(this);

            String query = baseUrl + "/api/app/notifications/poll?member_id="
                    + URLEncoder.encode(memberId, "UTF-8")
                    + "&since_ts=" + lastTs;

            HttpURLConnection conn = (HttpURLConnection) new URL(query).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            conn.setRequestMethod("GET");
            String token = Prefs.getAccessToken(this);
            if (!token.isEmpty()) {
                conn.setRequestProperty("X-ChoreQuest-Token", token);
            }

            if (conn.getResponseCode() == 200) {
                BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();

                JSONObject resp = new JSONObject(sb.toString());
                long serverTs = resp.optLong("server_ts", System.currentTimeMillis());
                JSONArray list = resp.optJSONArray("notifications");

                long maxSeen = lastTs;
                if (list != null) {
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.getJSONObject(i);
                        long createdTs = item.optLong("created_ts", serverTs);
                        if (createdTs > maxSeen) maxSeen = createdTs;
                        showAndroidNotification(item);
                    }
                }
                if (lastTs == 0L) {
                    Prefs.setLastSeenTs(this, serverTs);
                } else if (maxSeen > lastTs) {
                    Prefs.setLastSeenTs(this, maxSeen);
                }
            }
            conn.disconnect();
        } catch (Exception ignored) {
            // Rete temporaneamente non disponibile: riproverà al prossimo ciclo
        }
    }

    private void showAndroidNotification(JSONObject item) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        String title = item.optString("title", "ChoreQuest");
        String message = item.optString("message", "");
        String channelType = item.optString("channel", "general");
        JSONObject dl = item.optJSONObject("deep_link");

        String channelId = CH_GENERAL;
        if ("urgent".equals(channelType)) channelId = CH_URGENT;
        else if ("reminders".equals(channelType)) channelId = CH_REMINDERS;

        Intent tapIntent = new Intent(this, MainActivity.class);
        tapIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (dl != null) {
            tapIntent.putExtra("cq_dl", dl.optString("type", "home"));
            tapIntent.putExtra("cq_id", dl.optString("id", ""));
            tapIntent.putExtra("cq_member", dl.optString("member_id", ""));
        }

        int notifId = (int) (System.currentTimeMillis() & 0x7FFFFFFF);
        PendingIntent pi = PendingIntent.getActivity(
                this, notifId, tapIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                ? new Notification.Builder(this, channelId)
                : new Notification.Builder(this);

        b.setSmallIcon(R.drawable.ic_notif)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(new Notification.BigTextStyle().bigText(message))
                .setAutoCancel(true)
                .setContentIntent(pi);

        nm.notify(notifId, b.build());
    }
}
