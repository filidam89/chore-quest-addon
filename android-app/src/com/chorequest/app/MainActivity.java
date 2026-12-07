package com.chorequest.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;

import java.net.URLEncoder;

public class MainActivity extends Activity {
    private static final int REQ_NOTIF_PERM = 101;
    private WebView webView;
    private boolean pageLoaded = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        String serverUrl = Prefs.getServerUrl(this);
        if (serverUrl.isEmpty()) {
            startActivity(new Intent(this, SettingsActivity.class));
            finish();
            return;
        }

        requestNotificationPermissionIfNeeded();
        startNotificationServiceIfEnabled();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0F172A"));

        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));

        // Pulsante flottante discreto per aprire le impostazioni App Android (URL / Profilo / Notifiche)
        Button cfgBtn = new Button(this);
        cfgBtn.setText("⚙️");
        cfgBtn.setTextSize(14);
        cfgBtn.setPadding(0, 0, 0, 0);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#CC1E293B"));
        bg.setCornerRadius(dp(20));
        bg.setStroke(dp(1), Color.parseColor("#6366F1"));
        cfgBtn.setBackground(bg);
        FrameLayout.LayoutParams btnLp = new FrameLayout.LayoutParams(dp(40), dp(40));
        btnLp.gravity = Gravity.BOTTOM | Gravity.START;
        btnLp.setMargins(dp(14), 0, 0, dp(16));
        cfgBtn.setLayoutParams(btnLp);
        cfgBtn.setOnClickListener(v -> startActivity(new Intent(this, SettingsActivity.class)));
        root.addView(cfgBtn);

        setContentView(root);
        loadFromIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.hasExtra("cq_dl")) {
            String dl = intent.getStringExtra("cq_dl");
            String id = intent.getStringExtra("cq_id");
            String member = intent.getStringExtra("cq_member");
            if (pageLoaded && webView != null) {
                String js = "if(window.handleChoreQuestDeepLink){window.handleChoreQuestDeepLink("
                        + jsStr(dl) + "," + jsStr(id) + "," + jsStr(member) + ");}";
                webView.evaluateJavascript(js, null);
                return;
            }
        }
        loadFromIntent(intent);
    }

    private void loadFromIntent(Intent intent) {
        String baseUrl = Prefs.getServerUrl(this);
        if (baseUrl.isEmpty() || webView == null) return;

        // Assicura lo slash finale prima dei query params (fondamentale per subpath /chorequest/)
        String targetUrl = baseUrl + "/";
        StringBuilder qs = new StringBuilder();
        String token = Prefs.getAccessToken(this);
        if (!token.isEmpty()) {
            try {
                qs.append("cq_token=").append(URLEncoder.encode(token, "UTF-8"));
            } catch (Exception ignored) {}
        }
        if (intent != null && intent.hasExtra("cq_dl")) {
            try {
                String dl = intent.getStringExtra("cq_dl");
                String id = intent.getStringExtra("cq_id");
                String member = intent.getStringExtra("cq_member");
                if (qs.length() > 0) qs.append("&");
                qs.append("cq_dl=").append(URLEncoder.encode(dl == null ? "" : dl, "UTF-8"));
                if (id != null && !id.isEmpty()) {
                    qs.append("&cq_id=").append(URLEncoder.encode(id, "UTF-8"));
                }
                if (member != null && !member.isEmpty()) {
                    qs.append("&cq_member=").append(URLEncoder.encode(member, "UTF-8"));
                }
            } catch (Exception ignored) {}
        }
        if (qs.length() > 0) {
            targetUrl = targetUrl + "?" + qs.toString();
        }
        webView.loadUrl(targetUrl);
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
            }
        }
    }

    private void startNotificationServiceIfEnabled() {
        if (Prefs.isNotificationsEnabled(this) && !Prefs.getServerUrl(this).isEmpty()) {
            Intent svc = new Intent(this, NotificationService.class);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(svc);
                else startService(svc);
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private String jsStr(String s) {
        if (s == null) return "''";
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'";
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
