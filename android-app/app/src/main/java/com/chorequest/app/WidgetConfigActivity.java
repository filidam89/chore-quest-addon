package com.chorequest.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class WidgetConfigActivity extends Activity {
    private int appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID;

    private EditText titleInput;
    private Spinner memberSpinner;
    private Switch swFocus, swRoutines, swTasks, swLeaderboard, swTransparent;
    private Spinner maxItemsSpinner, themeSpinner;

    private final List<String> memberIds = new ArrayList<>();
    private final List<String> memberNames = new ArrayList<>();
    private ArrayAdapter<String> memberAdapter;

    private final List<String> themeKeys = Arrays.asList("dark", "light", "indigo", "amoled");
    private final List<String> themeLabels = Arrays.asList("🌙 Scuro (Slate)", "☀️ Chiaro (Bianco)", "💜 Indigo", "🖤 AMOLED Nero");
    private final List<Integer> maxItemsValues = Arrays.asList(2, 3, 4, 5, 6);
    private final List<String> maxItemsLabels = Arrays.asList("2 righe per elenco", "3 righe per elenco", "4 righe per elenco", "5 righe per elenco", "6 righe per elenco");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);

        Intent intent = getIntent();
        if (intent != null && intent.getExtras() != null) {
            appWidgetId = intent.getExtras().getInt(
                    AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#0F172A"));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, dp(36), pad, dp(32));
        scroll.addView(root);

        TextView header = new TextView(this);
        header.setText("🎨 Personalizza Widget ChoreQuest");
        header.setTextColor(Color.WHITE);
        header.setTextSize(20);
        header.setTypeface(null, Typeface.BOLD);
        root.addView(header);

        TextView sub = new TextView(this);
        sub.setText("Puoi aggiungere più widget diversi sulla Home, ognuno con sezioni, membro e tema dedicati.");
        sub.setTextColor(Color.parseColor("#94A3B8"));
        sub.setTextSize(12);
        sub.setPadding(0, dp(4), 0, dp(16));
        root.addView(sub);

        // Titolo personalizzato
        root.addView(makeLabel("Titolo del Widget"));
        titleInput = new EditText(this);
        titleInput.setTextColor(Color.WHITE);
        titleInput.setHintTextColor(Color.parseColor("#64748B"));
        titleInput.setPadding(dp(12), dp(10), dp(12), dp(10));
        titleInput.setBackground(makeRoundedBg("#1E293B", "#334155"));
        titleInput.setText(WidgetPrefs.getTitle(this, appWidgetId));
        root.addView(titleInput);

        // Filtro membro
        root.addView(makeLabel("Filtra attività per membro"));
        memberSpinner = new Spinner(this);
        memberSpinner.setBackground(makeRoundedBg("#1E293B", "#334155"));
        memberSpinner.setPadding(dp(8), dp(8), dp(8), dp(8));
        root.addView(memberSpinner);

        memberIds.add("all");
        memberNames.add("👥 Tutta la Famiglia");
        String curMemberId = WidgetPrefs.getMemberId(this, appWidgetId);
        String curMemberName = WidgetPrefs.getMemberName(this, appWidgetId);
        if (!"all".equals(curMemberId)) {
            memberIds.add(curMemberId);
            memberNames.add("👤 " + curMemberName);
        }
        memberAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, memberNames);
        memberSpinner.setAdapter(memberAdapter);
        if (!"all".equals(curMemberId)) memberSpinner.setSelection(1);

        // Sezioni visibili
        root.addView(makeLabel("Sezioni da mostrare nel Widget"));
        swFocus = addSwitchRow(root, "🌟 Stanza del Giorno (Giornata del...)", WidgetPrefs.showFocus(this, appWidgetId));
        swRoutines = addSwitchRow(root, "🚨 Routine Scadute & Oggi", WidgetPrefs.showRoutines(this, appWidgetId));
        swTasks = addSwitchRow(root, "📋 Task Singoli in Sospeso", WidgetPrefs.showTasks(this, appWidgetId));
        swLeaderboard = addSwitchRow(root, "🏆 Classifica Settimanale", WidgetPrefs.showLeaderboard(this, appWidgetId));

        // Numero massimo righe
        root.addView(makeLabel("Elementi massimi per lista"));
        maxItemsSpinner = new Spinner(this);
        maxItemsSpinner.setBackground(makeRoundedBg("#1E293B", "#334155"));
        maxItemsSpinner.setPadding(dp(8), dp(8), dp(8), dp(8));
        maxItemsSpinner.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, maxItemsLabels));
        int savedMax = WidgetPrefs.getMaxItems(this, appWidgetId);
        int maxIdx = maxItemsValues.indexOf(savedMax);
        maxItemsSpinner.setSelection(maxIdx >= 0 ? maxIdx : 2);
        root.addView(maxItemsSpinner);

        // Tema visivo
        root.addView(makeLabel("Tema Visivo"));
        themeSpinner = new Spinner(this);
        themeSpinner.setBackground(makeRoundedBg("#1E293B", "#334155"));
        themeSpinner.setPadding(dp(8), dp(8), dp(8), dp(8));
        themeSpinner.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, themeLabels));
        int tIdx = themeKeys.indexOf(WidgetPrefs.getTheme(this, appWidgetId));
        themeSpinner.setSelection(tIdx >= 0 ? tIdx : 0);
        root.addView(themeSpinner);

        swTransparent = addSwitchRow(root, "✨ Sfondo Semi-Trasparente", WidgetPrefs.isTransparent(this, appWidgetId));

        Button saveBtn = new Button(this);
        saveBtn.setText("✅ Applica & Salva Widget");
        saveBtn.setTextColor(Color.WHITE);
        saveBtn.setAllCaps(false);
        saveBtn.setTypeface(null, Typeface.BOLD);
        saveBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        saveBtn.setBackground(makeRoundedBg("#059669", "#059669"));
        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bLp.topMargin = dp(20);
        saveBtn.setLayoutParams(bLp);
        saveBtn.setOnClickListener(v -> saveAndFinish());
        root.addView(saveBtn);

        setContentView(scroll);
        fetchMembersAsync(curMemberId);
    }

    private void fetchMembersAsync(final String selectedId) {
        String baseUrl = Prefs.getServerUrl(this);
        if (baseUrl.isEmpty()) return;
        final String token = Prefs.getAccessToken(this);

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(baseUrl + "/api/app/ping").openConnection();
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(4000);
                if (!token.isEmpty()) conn.setRequestProperty("X-ChoreQuest-Token", token);
                if (conn.getResponseCode() == 200) {
                    BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    br.close();

                    JSONObject json = new JSONObject(sb.toString());
                    JSONArray members = json.optJSONArray("members");
                    if (members != null) {
                        final List<String> newIds = new ArrayList<>();
                        final List<String> newNames = new ArrayList<>();
                        newIds.add("all");
                        newNames.add("👥 Tutta la Famiglia");
                        for (int i = 0; i < members.length(); i++) {
                            JSONObject m = members.getJSONObject(i);
                            newIds.add(m.optString("id"));
                            newNames.add(m.optString("icon", "👤") + " " + m.optString("name", "Membro"));
                        }
                        runOnUiThread(() -> {
                            memberIds.clear();
                            memberIds.addAll(newIds);
                            memberNames.clear();
                            memberNames.addAll(newNames);
                            memberAdapter.notifyDataSetChanged();
                            int idx = memberIds.indexOf(selectedId);
                            if (idx >= 0) memberSpinner.setSelection(idx);
                        });
                    }
                }
                conn.disconnect();
            } catch (Exception ignored) {}
        }).start();
    }

    private void saveAndFinish() {
        int mPos = memberSpinner.getSelectedItemPosition();
        String mId = (mPos >= 0 && mPos < memberIds.size()) ? memberIds.get(mPos) : "all";
        String mName = (mPos >= 0 && mPos < memberNames.size()) ? memberNames.get(mPos) : "Famiglia";
        int maxPos = maxItemsSpinner.getSelectedItemPosition();
        int maxItems = (maxPos >= 0 && maxPos < maxItemsValues.size()) ? maxItemsValues.get(maxPos) : 4;
        int tPos = themeSpinner.getSelectedItemPosition();
        String theme = (tPos >= 0 && tPos < themeKeys.size()) ? themeKeys.get(tPos) : "dark";

        WidgetPrefs.save(
                this,
                appWidgetId,
                titleInput.getText().toString(),
                mId,
                mName,
                swFocus.isChecked(),
                swRoutines.isChecked(),
                swTasks.isChecked(),
                swLeaderboard.isChecked(),
                maxItems,
                theme,
                swTransparent.isChecked()
        );

        ChoreQuestWidgetProvider.updateSingleWidget(this, AppWidgetManager.getInstance(this), appWidgetId);

        Intent resultValue = new Intent();
        resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, resultValue);
        finish();
    }

    private Switch addSwitchRow(LinearLayout parent, String label, boolean checked) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        row.setLayoutParams(lp);
        row.setPadding(dp(12), dp(10), dp(12), dp(10));
        row.setBackground(makeRoundedBg("#1E293B", "#334155"));

        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(13);
        tv.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(tv);

        Switch sw = new Switch(this);
        sw.setChecked(checked);
        row.addView(sw);
        parent.addView(row);
        return sw;
    }

    private TextView makeLabel(String txt) {
        TextView tv = new TextView(this);
        tv.setText(txt);
        tv.setTextColor(Color.parseColor("#CBD5E1"));
        tv.setTextSize(12);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, dp(14), 0, dp(6));
        return tv;
    }

    private GradientDrawable makeRoundedBg(String fillHex, String strokeHex) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(fillHex));
        gd.setCornerRadius(dp(12));
        gd.setStroke(dp(1), Color.parseColor(strokeHex));
        return gd;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
