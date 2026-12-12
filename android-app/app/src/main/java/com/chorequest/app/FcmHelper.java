package com.chorequest.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class FcmHelper {
    public static final String CH_URGENT = "ChoreQuest_Urgent";
    public static final String CH_REMINDERS = "ChoreQuest_Reminders";
    public static final String CH_GENERAL = "ChoreQuest_General";

    public static void createNotificationChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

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

    public static void registerCurrentToken(Context ctx) {
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) {
                    sendTokenToServer(ctx, task.getResult());
                }
            });
        } catch (Exception ignored) {}
    }

    public static void sendTokenToServer(Context ctx, String fcmToken) {
        String baseUrl = Prefs.getServerUrl(ctx);
        if (baseUrl.isEmpty() || fcmToken == null || fcmToken.isEmpty()) return;

        final String memberId = Prefs.getMemberId(ctx);
        final String accessToken = Prefs.getAccessToken(ctx);
        final String deviceName = (Build.MANUFACTURER + " " + Build.MODEL).trim();

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/api/fcm/register").openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                if (!accessToken.isEmpty()) {
                    conn.setRequestProperty("X-ChoreQuest-Token", accessToken);
                }

                JSONObject body = new JSONObject();
                body.put("token", fcmToken);
                body.put("member_id", memberId);
                body.put("device_name", deviceName);

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
                conn.disconnect();
            } catch (Exception ignored) {}
        }).start();
    }
}
