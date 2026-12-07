package com.chorequest.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

public class SettingsActivity extends Activity {
    private EditText urlInput;
    private EditText tokenInput;
    private TextView statusLabel;
    private Spinner memberSpinner;
    private Switch notifSwitch;

    private final List<String> memberIds = new ArrayList<>();
    private final List<String> memberNames = new ArrayList<>();
    private ArrayAdapter<String> spinnerAdapter;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#0F172A"));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        root.setPadding(pad, dp(42), pad, pad);
        scroll.addView(root);

        TextView title = new TextView(this);
        title.setText("🏆 ChoreQuest Android");
        title.setTextColor(Color.WHITE);
        title.setTextSize(24);
        title.setTypeface(null, Typeface.BOLD);
        root.addView(title);

        TextView sub = new TextView(this);
        sub.setText("Collega il tuo server ChoreQuest per usare l'app e ricevere notifiche autonome senza Home Assistant.");
        sub.setTextColor(Color.parseColor("#94A3B8"));
        sub.setTextSize(13);
        sub.setPadding(0, dp(6), 0, dp(22));
        root.addView(sub);

        root.addView(makeLabel("Indirizzo Server ChoreQuest (es. https://home.filippodambrosio.it/chorequest o http://192.168.1.x:9006)"));
        urlInput = new EditText(this);
        urlInput.setHint("https://home.filippodambrosio.it/chorequest");
        urlInput.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setTextColor(Color.WHITE);
        urlInput.setHintTextColor(Color.parseColor("#64748B"));
        urlInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        urlInput.setBackground(makeRoundedBg("#1E293B", "#334155"));
        String savedUrl = Prefs.getServerUrl(this);
        urlInput.setText(savedUrl.isEmpty() ? "https://home.filippodambrosio.it/chorequest" : savedUrl);
        root.addView(urlInput);

        TextView tokenLbl = makeLabel("🔑 Chiave Famiglia (richiesta da esterno / opzionale in LAN)");
        tokenLbl.setPadding(0, dp(14), 0, dp(6));
        root.addView(tokenLbl);
        tokenInput = new EditText(this);
        tokenInput.setHint("cq_... (copiala da ChoreQuest -> Admin -> Regole)");
        tokenInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        tokenInput.setTextColor(Color.WHITE);
        tokenInput.setHintTextColor(Color.parseColor("#64748B"));
        tokenInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        tokenInput.setBackground(makeRoundedBg("#1E293B", "#334155"));
        tokenInput.setText(Prefs.getAccessToken(this));
        root.addView(tokenInput);

        Button verifyBtn = makeButton("🔍 Verifica Connessione & Carica Membri", "#4F46E5");
        LinearLayout.LayoutParams vLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        vLp.topMargin = dp(12);
        verifyBtn.setLayoutParams(vLp);
        verifyBtn.setOnClickListener(v -> testConnectionAndLoadMembers());
        root.addView(verifyBtn);

        statusLabel = new TextView(this);
        statusLabel.setText("Inserisci l'indirizzo e premi Verifica Connessione");
        statusLabel.setTextColor(Color.parseColor("#CBD5E1"));
        statusLabel.setTextSize(12);
        statusLabel.setPadding(0, dp(8), 0, dp(18));
        root.addView(statusLabel);

        root.addView(makeLabel("Profilo Membro per le Notifiche"));
        memberSpinner = new Spinner(this);
        memberSpinner.setBackground(makeRoundedBg("#1E293B", "#334155"));
        memberSpinner.setPadding(dp(10), dp(10), dp(10), dp(10));
        root.addView(memberSpinner);

        memberIds.add("all");
        memberNames.add("👥 Tutta la Famiglia (Tutte le notifiche)");
        String curId = Prefs.getMemberId(this);
        String curName = Prefs.getMemberName(this);
        if (!"all".equals(curId)) {
            memberIds.add(curId);
            memberNames.add("👤 " + curName);
        }
        spinnerAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, memberNames);
        memberSpinner.setAdapter(spinnerAdapter);
        if (!"all".equals(curId)) memberSpinner.setSelection(1);

        LinearLayout switchRow = new LinearLayout(this);
        switchRow.setOrientation(LinearLayout.HORIZONTAL);
        switchRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        sLp.topMargin = dp(20);
        switchRow.setLayoutParams(sLp);
        switchRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        switchRow.setBackground(makeRoundedBg("#1E293B", "#334155"));

        TextView swLabel = new TextView(this);
        swLabel.setText("🔔 Notifiche Indipendenti Attive");
        swLabel.setTextColor(Color.WHITE);
        swLabel.setTextSize(14);
        swLabel.setTypeface(null, Typeface.BOLD);
        LinearLayout.LayoutParams swTxtLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        swLabel.setLayoutParams(swTxtLp);
        switchRow.addView(swLabel);

        notifSwitch = new Switch(this);
        notifSwitch.setChecked(Prefs.isNotificationsEnabled(this));
        switchRow.addView(notifSwitch);
        root.addView(switchRow);

        Button saveBtn = makeButton("💾 Salva e Apri ChoreQuest", "#059669");
        LinearLayout.LayoutParams saveLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        saveLp.topMargin = dp(24);
        saveBtn.setLayoutParams(saveLp);
        saveBtn.setOnClickListener(v -> saveAndContinue());
        root.addView(saveBtn);

        setContentView(scroll);
    }

    private void testConnectionAndLoadMembers() {
        String rawUrl = urlInput.getText().toString().trim();
        while (rawUrl.endsWith("/")) rawUrl = rawUrl.substring(0, rawUrl.length() - 1);
        if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            rawUrl = "http://" + rawUrl;
            urlInput.setText(rawUrl);
        }
        final String finalUrl = rawUrl;
        final String finalToken = tokenInput.getText().toString().trim();
        statusLabel.setText("⏳ Connessione in corso a " + finalUrl + "...");
        statusLabel.setTextColor(Color.parseColor("#FBBF24"));

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(finalUrl + "/api/app/ping").openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                if (!finalToken.isEmpty()) {
                    conn.setRequestProperty("X-ChoreQuest-Token", finalToken);
                }
                int code = conn.getResponseCode();
                if (code == 401) {
                    runOnUiThread(() -> {
                        statusLabel.setText("🔒 Accesso protetto: inserisci la Chiave Famiglia (da Admin -> Regole)!");
                        statusLabel.setTextColor(Color.parseColor("#FBBF24"));
                    });
                    conn.disconnect();
                    return;
                }
                if (code == 200) {
                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();

                    JSONObject json = new JSONObject(sb.toString());
                    String ver = json.optString("version", "");
                    JSONArray members = json.optJSONArray("members");

                    final List<String> newIds = new ArrayList<>();
                    final List<String> newNames = new ArrayList<>();
                    newIds.add("all");
                    newNames.add("👥 Tutta la Famiglia (Tutte le notifiche)");
                    if (members != null) {
                        for (int i = 0; i < members.length(); i++) {
                            JSONObject m = members.getJSONObject(i);
                            newIds.add(m.optString("id"));
                            newNames.add(m.optString("icon", "👤") + " " + m.optString("name", "Membro"));
                        }
                    }

                    runOnUiThread(() -> {
                        memberIds.clear();
                        memberIds.addAll(newIds);
                        memberNames.clear();
                        memberNames.addAll(newNames);
                        spinnerAdapter.notifyDataSetChanged();

                        String savedId = Prefs.getMemberId(this);
                        int idx = memberIds.indexOf(savedId);
                        if (idx >= 0) memberSpinner.setSelection(idx);

                        statusLabel.setText("✅ Connesso a ChoreQuest v" + ver + "! Seleziona il tuo profilo.");
                        statusLabel.setTextColor(Color.parseColor("#34D399"));
                    });
                } else {
                    runOnUiThread(() -> {
                        statusLabel.setText("❌ Errore HTTP " + code + ". Verifica IP e porta (es. :9006).");
                        statusLabel.setTextColor(Color.parseColor("#F87171"));
                    });
                }
                conn.disconnect();
            } catch (Exception e) {
                runOnUiThread(() -> {
                    statusLabel.setText("❌ Impossibile connettersi: " + e.getMessage());
                    statusLabel.setTextColor(Color.parseColor("#F87171"));
                });
            }
        }).start();
    }

    private void saveAndContinue() {
        String rawUrl = urlInput.getText().toString().trim();
        while (rawUrl.endsWith("/")) rawUrl = rawUrl.substring(0, rawUrl.length() - 1);
        if (rawUrl.isEmpty() || rawUrl.equals("http://192.168.1.")) {
            Toast.makeText(this, "Inserisci l'indirizzo completo del server ChoreQuest!", Toast.LENGTH_LONG).show();
            return;
        }
        if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            rawUrl = "http://" + rawUrl;
        }

        int sel = memberSpinner.getSelectedItemPosition();
        String mId = (sel >= 0 && sel < memberIds.size()) ? memberIds.get(sel) : "all";
        String mName = (sel >= 0 && sel < memberNames.size()) ? memberNames.get(sel) : "Tutta la Famiglia";
        boolean notifOn = notifSwitch.isChecked();

        Prefs.setServerUrl(this, rawUrl);
        Prefs.setAccessToken(this, tokenInput.getText().toString().trim());
        Prefs.setMemberId(this, mId);
        Prefs.setMemberName(this, mName);
        Prefs.setNotificationsEnabled(this, notifOn);

        Intent svc = new Intent(this, NotificationService.class);
        if (notifOn) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(svc);
                else startService(svc);
            } catch (Exception ignored) {}
        } else {
            stopService(svc);
        }

        Intent main = new Intent(this, MainActivity.class);
        main.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(main);
        finish();
    }

    private TextView makeLabel(String txt) {
        TextView tv = new TextView(this);
        tv.setText(txt);
        tv.setTextColor(Color.parseColor("#CBD5E1"));
        tv.setTextSize(12);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, dp(4), 0, dp(6));
        return tv;
    }

    private Button makeButton(String txt, String hexColor) {
        Button b = new Button(this);
        b.setText(txt);
        b.setTextColor(Color.WHITE);
        b.setAllCaps(false);
        b.setTypeface(null, Typeface.BOLD);
        b.setPadding(dp(16), dp(14), dp(16), dp(14));
        b.setBackground(makeRoundedBg(hexColor, hexColor));
        return b;
    }

    private GradientDrawable makeRoundedBg(String fillHex, String strokeHex) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(fillHex));
        gd.setCornerRadius(dp(14));
        gd.setStroke(dp(1), Color.parseColor(strokeHex));
        return gd;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
