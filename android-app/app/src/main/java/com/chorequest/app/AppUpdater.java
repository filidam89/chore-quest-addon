package com.chorequest.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.ProgressDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

public class AppUpdater {
    private static final String GITHUB_APK_URL =
            "https://raw.githubusercontent.com/filidam89/chore-quest-addon/main/public/downloads/ChoreQuest.apk";

    public static String getInstalledVersion(Activity activity) {
        try {
            PackageInfo pi = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "0.0.0";
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    public static boolean isNewerVersion(String remote, String local) {
        if (remote == null || remote.isEmpty()) return false;
        String[] r = remote.replaceAll("[^0-9.]", "").split("\\.");
        String[] l = (local == null ? "0.0.0" : local).replaceAll("[^0-9.]", "").split("\\.");
        int len = Math.max(r.length, l.length);
        for (int i = 0; i < len; i++) {
            int rv = i < r.length && !r[i].isEmpty() ? parseIntSafe(r[i]) : 0;
            int lv = i < l.length && !l[i].isEmpty() ? parseIntSafe(l[i]) : 0;
            if (rv > lv) return true;
            if (rv < lv) return false;
        }
        return false;
    }

    private static int parseIntSafe(String s) {
        try { return Integer.parseInt(s); } catch (Exception e) { return 0; }
    }

    public static void checkForUpdate(final Activity activity, final boolean silent) {
        final String baseUrl = Prefs.getServerUrl(activity);
        if (baseUrl.isEmpty()) return;
        final String token = Prefs.getAccessToken(activity);
        final String installedVer = getInstalledVersion(activity);

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/api/app/ping").openConnection();
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                if (!token.isEmpty()) conn.setRequestProperty("X-ChoreQuest-Token", token);

                if (conn.getResponseCode() == 200) {
                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();

                    JSONObject json = new JSONObject(sb.toString());
                    final String serverVer = json.optString("version", "");

                    if (isNewerVersion(serverVer, installedVer)) {
                        activity.runOnUiThread(() -> showUpdateDialog(activity, installedVer, serverVer));
                    } else if (!silent) {
                        activity.runOnUiThread(() -> Toast.makeText(
                                activity, "✅ App già aggiornata (v" + installedVer + ")", Toast.LENGTH_SHORT).show());
                    }
                } else if (!silent) {
                    activity.runOnUiThread(() -> Toast.makeText(
                            activity, "⚠️ Impossibile verificare aggiornamenti", Toast.LENGTH_SHORT).show());
                }
                conn.disconnect();
            } catch (Exception e) {
                if (!silent) {
                    activity.runOnUiThread(() -> Toast.makeText(
                            activity, "❌ Errore controllo aggiornamenti: " + e.getMessage(), Toast.LENGTH_SHORT).show());
                }
            }
        }).start();
    }

    private static void showUpdateDialog(final Activity activity, String installedVer, final String serverVer) {
        if (activity.isFinishing() || activity.isDestroyed()) return;
        new AlertDialog.Builder(activity)
                .setTitle("🚀 Aggiornamento disponibile!")
                .setMessage("È disponibile ChoreQuest v" + serverVer
                        + " (installata: v" + installedVer + ").\n\nVuoi scaricare e installare subito l'aggiornamento direttamente dall'app?")
                .setPositiveButton("⬇️ Aggiorna Ora", (d, w) -> downloadAndInstall(activity, serverVer))
                .setNegativeButton("Più tardi", null)
                .show();
    }

    @SuppressWarnings("deprecation")
    public static void downloadAndInstall(final Activity activity, final String targetVer) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                Toast.makeText(activity,
                        "Abilita 'Consenti da questa origine' per ChoreQuest e poi riprova!",
                        Toast.LENGTH_LONG).show();
                Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName()));
                activity.startActivity(permIntent);
                return;
            }
        }

        final ProgressDialog progress = new ProgressDialog(activity);
        progress.setTitle("Aggiornamento ChoreQuest v" + targetVer);
        progress.setMessage("Download APK in corso...");
        progress.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
        progress.setIndeterminate(false);
        progress.setMax(100);
        progress.setCancelable(false);
        progress.show();

        final String baseUrl = Prefs.getServerUrl(activity);
        final String token = Prefs.getAccessToken(activity);

        new Thread(() -> {
            File outDir = new File(activity.getCacheDir(), "updates");
            if (!outDir.exists()) outDir.mkdirs();
            File apkFile = new File(outDir, "ChoreQuest-update.apk");

            boolean ok = downloadFile(baseUrl + "/api/app/download/apk", token, apkFile, activity, progress);
            if (!ok) {
                // Fallback automatico da GitHub HTTPS
                ok = downloadFile(GITHUB_APK_URL, "", apkFile, activity, progress);
            }

            final boolean downloaded = ok;
            activity.runOnUiThread(() -> {
                try { progress.dismiss(); } catch (Exception ignored) {}
                if (downloaded && apkFile.exists() && apkFile.length() > 10000) {
                    launchApkInstaller(activity, apkFile);
                } else {
                    Toast.makeText(activity, "❌ Download aggiornamento fallito. Riprova più tardi.", Toast.LENGTH_LONG).show();
                }
            });
        }).start();
    }

    @SuppressWarnings("deprecation")
    private static boolean downloadFile(String urlStr, String token, File dest, Activity activity, ProgressDialog progress) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(20000);
            conn.setInstanceFollowRedirects(true);
            if (token != null && !token.isEmpty()) conn.setRequestProperty("X-ChoreQuest-Token", token);

            if (conn.getResponseCode() != 200) return false;
            int total = conn.getContentLength();

            try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(dest)) {
                byte[] buf = new byte[8192];
                int read;
                long downloaded = 0;
                while ((read = is.read(buf)) != -1) {
                    fos.write(buf, 0, read);
                    downloaded += read;
                    if (total > 0) {
                        final int pct = (int) Math.min(100, (downloaded * 100L) / total);
                        activity.runOnUiThread(() -> progress.setProgress(pct));
                    }
                }
                fos.flush();
            }
            return dest.length() > 10000;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void launchApkInstaller(Activity activity, File apkFile) {
        try {
            Uri apkUri = FileProvider.getUriForFile(
                    activity,
                    activity.getPackageName() + ".fileprovider",
                    apkFile);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(installIntent);
        } catch (Exception e) {
            Toast.makeText(activity, "Errore avvio installazione: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }
}
