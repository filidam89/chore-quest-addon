package com.chorequest.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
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
    private WidgetPrefs.Config cfg;

    // Live Preview Views
    private LinearLayout previewBox;
    private LinearLayout previewHeaderRow;
    private TextView previewTitle, previewTime;
    private LinearLayout previewSecFocus, previewSecRoutines, previewSecTasks, previewSecLb;
    private TextView pvFocusKicker, pvFocusTitle, pvFocusDesc, pvRoutHdr, pvRoutBody, pvTaskHdr, pvTaskBody, pvLbHdr, pvLbBody;

    // Controls
    private EditText titleInput;
    private Spinner memberSpinner, themeSpinner, accentSpinner, routineFilterSpinner, taskFilterSpinner, maxItemsSpinner;
    private Switch swHeader, swUpdated, swBorder, swCardStyle, swFocus, swFocusDesc, swHideFocusDone, swRoutines, swTasks, swLeaderboard, swPoints;
    private SeekBar seekOpacity, seekRadius, seekTextSize;
    private TextView lblOpacity, lblRadius, lblTextSize;

    private final List<String> memberIds = new ArrayList<>();
    private final List<String> memberNames = new ArrayList<>();
    private ArrayAdapter<String> memberAdapter;

    private final List<String> themeKeys = Arrays.asList("obsidian", "amoled", "light", "indigo", "forest", "warm");
    private final List<String> themeLabels = Arrays.asList("Obsidian Dark", "Pure AMOLED", "Nordic Light", "Deep Indigo", "Midnight Forest", "Warm Charcoal");

    private final List<String> accentKeys = Arrays.asList("indigo", "emerald", "amber", "rose", "cyan", "violet", "mono");
    private final List<String> accentLabels = Arrays.asList("Indigo", "Smeraldo", "Ambra", "Corallo", "Ciano", "Viola", "Monocromatico");

    private final List<String> routineFilterKeys = Arrays.asList("overdue_only", "overdue_today", "include_warning");
    private final List<String> routineFilterLabels = Arrays.asList("Solo Scadute", "Scadute + Oggi", "Scadute + Oggi + Preavviso");

    private final List<String> taskFilterKeys = Arrays.asList("all", "persistent_only", "due_soon");
    private final List<String> taskFilterLabels = Arrays.asList("Tutti in sospeso", "Solo Persistenti (entro il...)", "Solo Scaduti / Oggi / Domani");

    private final List<Integer> maxItemsValues = Arrays.asList(1, 2, 3, 4, 5, 6, 8);
    private final List<String> maxItemsLabels = Arrays.asList("1 riga", "2 righe", "3 righe", "4 righe", "5 righe", "6 righe", "8 righe");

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

        cfg = WidgetPrefs.load(this, appWidgetId);

        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setBackgroundColor(Color.parseColor("#0B1120"));

        // 1. TOP STICKY LIVE PREVIEW STAGE
        LinearLayout previewStage = new LinearLayout(this);
        previewStage.setOrientation(LinearLayout.VERTICAL);
        previewStage.setPadding(dp(16), dp(34), dp(16), dp(14));
        GradientDrawable wallpaperSim = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[]{ Color.parseColor("#1E1B4B"), Color.parseColor("#0F172A"), Color.parseColor("#064E3B") });
        previewStage.setBackground(wallpaperSim);

        TextView pvCaption = new TextView(this);
        pvCaption.setText("ANTEPRIMA LIVE WIDGET");
        pvCaption.setTextColor(Color.parseColor("#94A3B8"));
        pvCaption.setTextSize(10);
        pvCaption.setLetterSpacing(0.1f);
        pvCaption.setTypeface(null, Typeface.BOLD);
        pvCaption.setPadding(0, 0, 0, dp(8));
        previewStage.addView(pvCaption);

        buildLivePreviewCard(previewStage);
        outer.addView(previewStage);

        // 2. SCROLLABLE GEEK CONTROLS
        ScrollView scroll = new ScrollView(this);
        scroll.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        LinearLayout controls = new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.setPadding(dp(18), dp(14), dp(18), dp(28));
        scroll.addView(controls);
        outer.addView(scroll);

        // PRESET BAR
        controls.addView(makeSectionTitle("PRESET RAPIDI"));
        HorizontalScrollView presetScroll = new HorizontalScrollView(this);
        presetScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout presetRow = new LinearLayout(this);
        presetRow.setOrientation(LinearLayout.HORIZONTAL);
        presetRow.addView(makePresetChip("Dashboard Pro", () -> applyPreset("pro")));
        presetRow.addView(makePresetChip("Glass Minimal", () -> applyPreset("glass")));
        presetRow.addView(makePresetChip("Solo Stanza", () -> applyPreset("focus")));
        presetRow.addView(makePresetChip("AMOLED Geek", () -> applyPreset("amoled")));
        presetRow.addView(makePresetChip("Nordic Light", () -> applyPreset("light")));
        presetScroll.addView(presetRow);
        controls.addView(presetScroll);

        // SEZIONE ASPETTO & GLASSMORPHISM
        controls.addView(makeSectionTitle("ASPETTO & STILE"));
        controls.addView(makeFieldLabel("Palette Tema"));
        themeSpinner = makeSpinner(themeLabels, Math.max(0, themeKeys.indexOf(cfg.theme)));
        controls.addView(themeSpinner);

        controls.addView(makeFieldLabel("Colore Accento"));
        accentSpinner = makeSpinner(accentLabels, Math.max(0, accentKeys.indexOf(cfg.accent)));
        controls.addView(accentSpinner);

        lblOpacity = makeFieldLabel("Opacità Sfondo: " + cfg.bgOpacity + "%");
        controls.addView(lblOpacity);
        seekOpacity = makeSeekBar(100, cfg.bgOpacity, val -> {
            cfg.bgOpacity = val;
            lblOpacity.setText("Opacità Sfondo: " + val + "%");
            refreshLivePreview();
        });
        controls.addView(seekOpacity);

        lblRadius = makeFieldLabel("Raggio Angoli: " + cfg.cornerRadiusDp + "dp");
        controls.addView(lblRadius);
        seekRadius = makeSeekBar(32, cfg.cornerRadiusDp, val -> {
            cfg.cornerRadiusDp = val;
            lblRadius.setText("Raggio Angoli: " + val + "dp");
            refreshLivePreview();
        });
        controls.addView(seekRadius);

        lblTextSize = makeFieldLabel("Dimensione Testo: " + cfg.textSizeSp + "sp");
        controls.addView(lblTextSize);
        seekTextSize = makeSeekBar(5, cfg.textSizeSp - 10, val -> {
            cfg.textSizeSp = 10 + val;
            lblTextSize.setText("Dimensione Testo: " + cfg.textSizeSp + "sp");
            refreshLivePreview();
        });
        controls.addView(seekTextSize);

        swBorder = addSwitch(controls, "Bordo Sottile (Glass)", cfg.showBorder);
        swCardStyle = addSwitch(controls, "Riquadri Interni per Sezione", cfg.cardStyle);
        swHeader = addSwitch(controls, "Mostra Intestazione Superiore", cfg.showHeader);
        swUpdated = addSwitch(controls, "Mostra Orario Ultimo Sync", cfg.showUpdatedTime);

        // SEZIONE CONTENUTI & FILTRI GEEK
        controls.addView(makeSectionTitle("CONTENUTI & FILTRI"));
        controls.addView(makeFieldLabel("Titolo Personalizzato"));
        titleInput = new EditText(this);
        titleInput.setTextColor(Color.WHITE);
        titleInput.setTextSize(13);
        titleInput.setPadding(dp(12), dp(10), dp(12), dp(10));
        titleInput.setBackground(makeBox("#1E293B", "#334155", 10));
        titleInput.setText(cfg.title);
        controls.addView(titleInput);

        controls.addView(makeFieldLabel("Filtra per Membro"));
        memberSpinner = new Spinner(this);
        memberSpinner.setBackground(makeBox("#1E293B", "#334155", 10));
        memberSpinner.setPadding(dp(8), dp(6), dp(8), dp(6));
        controls.addView(memberSpinner);

        memberIds.add("all");
        memberNames.add("Tutta la Famiglia");
        if (!"all".equals(cfg.memberId)) {
            memberIds.add(cfg.memberId);
            memberNames.add(cfg.memberName);
        }
        memberAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, memberNames);
        memberSpinner.setAdapter(memberAdapter);
        if (!"all".equals(cfg.memberId)) memberSpinner.setSelection(1);

        swFocus = addSwitch(controls, "Stanza del Giorno", cfg.showFocus);
        swFocusDesc = addSwitch(controls, "Mostra suggerimento stanza", cfg.showFocusDesc);
        swHideFocusDone = addSwitch(controls, "Nascondi stanza se già completata", cfg.hideFocusWhenDone);

        swRoutines = addSwitch(controls, "Sezione Routine", cfg.showRoutines);
        controls.addView(makeFieldLabel("Filtro Routine"));
        routineFilterSpinner = makeSpinner(routineFilterLabels, Math.max(0, routineFilterKeys.indexOf(cfg.routineFilter)));
        controls.addView(routineFilterSpinner);

        swTasks = addSwitch(controls, "Sezione Task Singoli", cfg.showTasks);
        controls.addView(makeFieldLabel("Filtro Task Singoli"));
        taskFilterSpinner = makeSpinner(taskFilterLabels, Math.max(0, taskFilterKeys.indexOf(cfg.taskFilter)));
        controls.addView(taskFilterSpinner);

        swLeaderboard = addSwitch(controls, "Classifica Settimanale", cfg.showLeaderboard);
        swPoints = addSwitch(controls, "Mostra Punti (+pt) nelle righe", cfg.showPoints);

        controls.addView(makeFieldLabel("Numero massimo righe per elenco"));
        int maxIdx = maxItemsValues.indexOf(cfg.maxItems);
        maxItemsSpinner = makeSpinner(maxItemsLabels, maxIdx >= 0 ? maxIdx : 3);
        controls.addView(maxItemsSpinner);

        // 3. BOTTOM STICKY APPLY BAR
        LinearLayout footer = new LinearLayout(this);
        footer.setPadding(dp(18), dp(10), dp(18), dp(16));
        footer.setBackgroundColor(Color.parseColor("#0F172A"));
        Button applyBtn = new Button(this);
        applyBtn.setText("Applica Widget");
        applyBtn.setTextColor(Color.WHITE);
        applyBtn.setAllCaps(false);
        applyBtn.setTypeface(null, Typeface.BOLD);
        applyBtn.setPadding(dp(16), dp(13), dp(16), dp(13));
        applyBtn.setBackground(makeBox("#4F46E5", "#6366F1", 14));
        applyBtn.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        applyBtn.setOnClickListener(v -> saveAndFinish());
        footer.addView(applyBtn);
        outer.addView(footer);

        bindLivePreviewListeners();
        refreshLivePreview();
        setContentView(outer);
        fetchMembersAsync(cfg.memberId);
    }

    private void buildLivePreviewCard(LinearLayout parent) {
        previewBox = new LinearLayout(this);
        previewBox.setOrientation(LinearLayout.VERTICAL);
        previewBox.setPadding(dp(13), dp(11), dp(13), dp(11));

        previewHeaderRow = new LinearLayout(this);
        previewHeaderRow.setOrientation(LinearLayout.HORIZONTAL);
        previewHeaderRow.setPadding(0, 0, 0, dp(6));
        previewTitle = new TextView(this);
        previewTitle.setTextSize(11);
        previewTitle.setTypeface(null, Typeface.BOLD);
        previewTitle.setLetterSpacing(0.06f);
        previewTitle.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        previewTime = new TextView(this);
        previewTime.setText("19:25");
        previewTime.setTextSize(10);
        previewHeaderRow.addView(previewTitle);
        previewHeaderRow.addView(previewTime);
        previewBox.addView(previewHeaderRow);

        previewSecFocus = new LinearLayout(this);
        previewSecFocus.setOrientation(LinearLayout.VERTICAL);
        previewSecFocus.setPadding(dp(9), dp(7), dp(9), dp(7));
        pvFocusKicker = new TextView(this);
        pvFocusKicker.setText("OGGI È LA GIORNATA DEL");
        pvFocusKicker.setTypeface(null, Typeface.BOLD);
        pvFocusKicker.setLetterSpacing(0.08f);
        pvFocusTitle = new TextView(this);
        pvFocusTitle.setText("Cucina");
        pvFocusTitle.setTypeface(null, Typeface.BOLD);
        pvFocusDesc = new TextView(this);
        pvFocusDesc.setText("Piani di lavoro, fornelli o lavello veloce");
        previewSecFocus.addView(pvFocusKicker);
        previewSecFocus.addView(pvFocusTitle);
        previewSecFocus.addView(pvFocusDesc);
        addMarginBottom(previewSecFocus, 6);
        previewBox.addView(previewSecFocus);

        previewSecRoutines = new LinearLayout(this);
        previewSecRoutines.setOrientation(LinearLayout.VERTICAL);
        previewSecRoutines.setPadding(dp(9), dp(7), dp(9), dp(7));
        pvRoutHdr = new TextView(this);
        pvRoutHdr.setText("ROUTINE  ·  2");
        pvRoutHdr.setTypeface(null, Typeface.BOLD);
        pvRoutBody = new TextView(this);
        pvRoutBody.setText("● Cambio lenzuola · -1g +25pt\n◐ Lavastoviglie · Oggi +15pt");
        previewSecRoutines.addView(pvRoutHdr);
        previewSecRoutines.addView(pvRoutBody);
        addMarginBottom(previewSecRoutines, 6);
        previewBox.addView(previewSecRoutines);

        previewSecTasks = new LinearLayout(this);
        previewSecTasks.setOrientation(LinearLayout.VERTICAL);
        previewSecTasks.setPadding(dp(9), dp(7), dp(9), dp(7));
        pvTaskHdr = new TextView(this);
        pvTaskHdr.setText("TASK IN SOSPESO  ·  1");
        pvTaskHdr.setTypeface(null, Typeface.BOLD);
        pvTaskBody = new TextView(this);
        pvTaskBody.setText("▪ Prenotare visita · tra 4g");
        previewSecTasks.addView(pvTaskHdr);
        previewSecTasks.addView(pvTaskBody);
        addMarginBottom(previewSecTasks, 6);
        previewBox.addView(previewSecTasks);

        previewSecLb = new LinearLayout(this);
        previewSecLb.setOrientation(LinearLayout.VERTICAL);
        previewSecLb.setPadding(dp(9), dp(7), dp(9), dp(7));
        pvLbHdr = new TextView(this);
        pvLbHdr.setText("CLASSIFICA SETTIMANALE");
        pvLbHdr.setTypeface(null, Typeface.BOLD);
        pvLbBody = new TextView(this);
        pvLbBody.setText("#1 Filippo 120pt   ·   #2 Giulia 95pt");
        pvLbBody.setTypeface(null, Typeface.BOLD);
        previewSecLb.addView(pvLbHdr);
        previewSecLb.addView(pvLbBody);
        previewBox.addView(previewSecLb);

        parent.addView(previewBox);
    }

    private void applyPreset(String preset) {
        if ("pro".equals(preset)) {
            cfg.theme = "obsidian"; cfg.accent = "indigo"; cfg.bgOpacity = 90; cfg.cornerRadiusDp = 22;
            cfg.showBorder = true; cfg.cardStyle = true; cfg.showHeader = true; cfg.showUpdatedTime = true;
            cfg.showFocus = true; cfg.showRoutines = true; cfg.showTasks = true; cfg.showLeaderboard = true;
        } else if ("glass".equals(preset)) {
            cfg.theme = "obsidian"; cfg.accent = "cyan"; cfg.bgOpacity = 55; cfg.cornerRadiusDp = 26;
            cfg.showBorder = true; cfg.cardStyle = false; cfg.showHeader = false; cfg.showUpdatedTime = false;
            cfg.showFocus = true; cfg.showRoutines = true; cfg.showTasks = true; cfg.showLeaderboard = false;
        } else if ("focus".equals(preset)) {
            cfg.theme = "indigo"; cfg.accent = "amber"; cfg.bgOpacity = 92; cfg.cornerRadiusDp = 24;
            cfg.showBorder = true; cfg.cardStyle = false; cfg.showHeader = false; cfg.showUpdatedTime = false;
            cfg.showFocus = true; cfg.showFocusDesc = true; cfg.showRoutines = false; cfg.showTasks = false; cfg.showLeaderboard = false;
        } else if ("amoled".equals(preset)) {
            cfg.theme = "amoled"; cfg.accent = "emerald"; cfg.bgOpacity = 100; cfg.cornerRadiusDp = 16;
            cfg.showBorder = true; cfg.cardStyle = true; cfg.showHeader = true; cfg.showUpdatedTime = true;
            cfg.showFocus = true; cfg.showRoutines = true; cfg.showTasks = true; cfg.showLeaderboard = true;
        } else if ("light".equals(preset)) {
            cfg.theme = "light"; cfg.accent = "indigo"; cfg.bgOpacity = 92; cfg.cornerRadiusDp = 22;
            cfg.showBorder = true; cfg.cardStyle = true; cfg.showHeader = true; cfg.showUpdatedTime = true;
            cfg.showFocus = true; cfg.showRoutines = true; cfg.showTasks = true; cfg.showLeaderboard = true;
        }
        syncUiFromCfg();
        refreshLivePreview();
    }

    private void syncUiFromCfg() {
        themeSpinner.setSelection(Math.max(0, themeKeys.indexOf(cfg.theme)));
        accentSpinner.setSelection(Math.max(0, accentKeys.indexOf(cfg.accent)));
        seekOpacity.setProgress(cfg.bgOpacity);
        seekRadius.setProgress(cfg.cornerRadiusDp);
        seekTextSize.setProgress(Math.max(0, cfg.textSizeSp - 10));
        swBorder.setChecked(cfg.showBorder);
        swCardStyle.setChecked(cfg.cardStyle);
        swHeader.setChecked(cfg.showHeader);
        swUpdated.setChecked(cfg.showUpdatedTime);
        swFocus.setChecked(cfg.showFocus);
        swFocusDesc.setChecked(cfg.showFocusDesc);
        swRoutines.setChecked(cfg.showRoutines);
        swTasks.setChecked(cfg.showTasks);
        swLeaderboard.setChecked(cfg.showLeaderboard);
    }

    private void bindLivePreviewListeners() {
        AdapterView.OnItemSelectedListener spListener = new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> p, View v, int pos, long id) {
                cfg.theme = themeKeys.get(themeSpinner.getSelectedItemPosition());
                cfg.accent = accentKeys.get(accentSpinner.getSelectedItemPosition());
                cfg.routineFilter = routineFilterKeys.get(routineFilterSpinner.getSelectedItemPosition());
                cfg.taskFilter = taskFilterKeys.get(taskFilterSpinner.getSelectedItemPosition());
                cfg.maxItems = maxItemsValues.get(maxItemsSpinner.getSelectedItemPosition());
                refreshLivePreview();
            }
            @Override public void onNothingSelected(AdapterView<?> p) {}
        };
        themeSpinner.setOnItemSelectedListener(spListener);
        accentSpinner.setOnItemSelectedListener(spListener);
        routineFilterSpinner.setOnItemSelectedListener(spListener);
        taskFilterSpinner.setOnItemSelectedListener(spListener);
        maxItemsSpinner.setOnItemSelectedListener(spListener);

        titleInput.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { cfg.title = s.toString(); refreshLivePreview(); }
            @Override public void afterTextChanged(Editable s) {}
        });

        Switch[] sws = { swBorder, swCardStyle, swHeader, swUpdated, swFocus, swFocusDesc, swHideFocusDone, swRoutines, swTasks, swLeaderboard, swPoints };
        for (Switch s : sws) {
            s.setOnCheckedChangeListener((btn, checked) -> {
                cfg.showBorder = swBorder.isChecked();
                cfg.cardStyle = swCardStyle.isChecked();
                cfg.showHeader = swHeader.isChecked();
                cfg.showUpdatedTime = swUpdated.isChecked();
                cfg.showFocus = swFocus.isChecked();
                cfg.showFocusDesc = swFocusDesc.isChecked();
                cfg.hideFocusWhenDone = swHideFocusDone.isChecked();
                cfg.showRoutines = swRoutines.isChecked();
                cfg.showTasks = swTasks.isChecked();
                cfg.showLeaderboard = swLeaderboard.isChecked();
                cfg.showPoints = swPoints.isChecked();
                refreshLivePreview();
            });
        }
    }

    private void refreshLivePreview() {
        int[] pal = ChoreQuestWidgetProvider.getThemePalette(cfg.theme);
        boolean isLight = pal[5] == 1;
        int accent = ChoreQuestWidgetProvider.getAccentColor(cfg.accent, isLight);
        int danger = Color.parseColor(isLight ? "#DC2626" : "#FB7185");

        GradientDrawable gd = new GradientDrawable();
        int alpha = Math.round((cfg.bgOpacity / 100f) * 255f);
        gd.setColor(Color.argb(alpha, Color.red(pal[0]), Color.green(pal[0]), Color.blue(pal[0])));
        gd.setCornerRadius(dp(cfg.cornerRadiusDp));
        if (cfg.showBorder) {
            gd.setStroke(dp(1), Color.argb(180, Color.red(pal[4]), Color.green(pal[4]), Color.blue(pal[4])));
        }
        previewBox.setBackground(gd);

        GradientDrawable cardBg = null;
        if (cfg.cardStyle) {
            cardBg = new GradientDrawable();
            cardBg.setColor(isLight ? Color.argb(20, 15, 23, 42) : Color.argb(34, 255, 255, 255));
            cardBg.setCornerRadius(dp(11));
        }
        previewSecFocus.setBackground(cardBg);
        previewSecRoutines.setBackground(cardBg);
        previewSecTasks.setBackground(cardBg);
        previewSecLb.setBackground(cardBg);

        previewHeaderRow.setVisibility(cfg.showHeader ? View.VISIBLE : View.GONE);
        previewTitle.setText((cfg.title == null || cfg.title.trim().isEmpty() ? "CHOREQUEST" : cfg.title.trim().toUpperCase()));
        previewTitle.setTextColor(pal[1]);
        previewTime.setVisibility(cfg.showUpdatedTime ? View.VISIBLE : View.GONE);
        previewTime.setTextColor(pal[3]);

        previewSecFocus.setVisibility(cfg.showFocus ? View.VISIBLE : View.GONE);
        pvFocusKicker.setTextColor(accent);
        pvFocusKicker.setTextSize(Math.max(8f, cfg.textSizeSp - 2.5f));
        pvFocusTitle.setTextColor(pal[1]);
        pvFocusTitle.setTextSize(cfg.textSizeSp + 3f);
        pvFocusDesc.setVisibility(cfg.showFocusDesc ? View.VISIBLE : View.GONE);
        pvFocusDesc.setTextColor(pal[3]);
        pvFocusDesc.setTextSize(Math.max(9.5f, cfg.textSizeSp - 1f));

        previewSecRoutines.setVisibility(cfg.showRoutines ? View.VISIBLE : View.GONE);
        pvRoutHdr.setTextColor(danger);
        pvRoutHdr.setTextSize(Math.max(8f, cfg.textSizeSp - 2.5f));
        pvRoutBody.setTextColor(pal[2]);
        pvRoutBody.setTextSize(cfg.textSizeSp);
        pvRoutBody.setText(cfg.showPoints ? "● Cambio lenzuola · -1g +25pt" : "● Cambio lenzuola · -1g");

        previewSecTasks.setVisibility(cfg.showTasks ? View.VISIBLE : View.GONE);
        pvTaskHdr.setTextColor(accent);
        pvTaskHdr.setTextSize(Math.max(8f, cfg.textSizeSp - 2.5f));
        pvTaskBody.setTextColor(pal[2]);
        pvTaskBody.setTextSize(cfg.textSizeSp);

        previewSecLb.setVisibility(cfg.showLeaderboard ? View.VISIBLE : View.GONE);
        pvLbHdr.setTextColor(pal[3]);
        pvLbHdr.setTextSize(Math.max(8f, cfg.textSizeSp - 2.5f));
        pvLbBody.setTextColor(pal[1]);
        pvLbBody.setTextSize(cfg.textSizeSp);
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
                        newNames.add("Tutta la Famiglia");
                        for (int i = 0; i < members.length(); i++) {
                            JSONObject m = members.getJSONObject(i);
                            newIds.add(m.optString("id"));
                            newNames.add(m.optString("name", "Membro"));
                        }
                        runOnUiThread(() -> {
                            memberIds.clear(); memberIds.addAll(newIds);
                            memberNames.clear(); memberNames.addAll(newNames);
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
        cfg.memberId = (mPos >= 0 && mPos < memberIds.size()) ? memberIds.get(mPos) : "all";
        cfg.memberName = (mPos >= 0 && mPos < memberNames.size()) ? memberNames.get(mPos) : "Famiglia";
        cfg.title = titleInput.getText().toString();
        WidgetPrefs.save(this, appWidgetId, cfg);
        ChoreQuestWidgetProvider.updateSingleWidgetAsync(this, AppWidgetManager.getInstance(this), appWidgetId);

        Intent resultValue = new Intent();
        resultValue.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        setResult(RESULT_OK, resultValue);
        finish();
    }

    private interface IntConsumer { void accept(int val); }

    private SeekBar makeSeekBar(int max, int progress, final IntConsumer onChange) {
        SeekBar sb = new SeekBar(this);
        sb.setMax(max);
        sb.setProgress(progress);
        sb.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int p, boolean fromUser) { onChange.accept(p); }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) {}
        });
        return sb;
    }

    private Button makePresetChip(String label, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setTextSize(11);
        b.setAllCaps(false);
        b.setTypeface(null, Typeface.BOLD);
        b.setPadding(dp(12), dp(6), dp(12), dp(6));
        b.setBackground(makeBox("#1E293B", "#4F46E5", 20));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(34));
        lp.rightMargin = dp(8);
        b.setLayoutParams(lp);
        b.setOnClickListener(v -> action.run());
        return b;
    }

    private Spinner makeSpinner(List<String> items, int sel) {
        Spinner s = new Spinner(this);
        s.setBackground(makeBox("#1E293B", "#334155", 10));
        s.setPadding(dp(8), dp(6), dp(8), dp(6));
        s.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items));
        s.setSelection(Math.max(0, Math.min(items.size() - 1, sel)));
        return s;
    }

    private Switch addSwitch(LinearLayout parent, String label, boolean checked) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        row.setLayoutParams(lp);
        row.setPadding(dp(12), dp(9), dp(12), dp(9));
        row.setBackground(makeBox("#1E293B", "#334155", 10));
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.parseColor("#E2E8F0"));
        tv.setTextSize(13);
        tv.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(tv);
        Switch sw = new Switch(this);
        sw.setChecked(checked);
        row.addView(sw);
        parent.addView(row);
        return sw;
    }

    private TextView makeSectionTitle(String txt) {
        TextView tv = new TextView(this);
        tv.setText(txt);
        tv.setTextColor(Color.parseColor("#818CF8"));
        tv.setTextSize(11);
        tv.setLetterSpacing(0.1f);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, dp(16), 0, dp(6));
        return tv;
    }

    private TextView makeFieldLabel(String txt) {
        TextView tv = new TextView(this);
        tv.setText(txt);
        tv.setTextColor(Color.parseColor("#94A3B8"));
        tv.setTextSize(11);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, dp(10), 0, dp(4));
        return tv;
    }

    private void addMarginBottom(View v, int dpVal) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(dpVal);
        v.setLayoutParams(lp);
    }

    private GradientDrawable makeBox(String fill, String stroke, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(Color.parseColor(fill));
        gd.setCornerRadius(dp(radiusDp));
        gd.setStroke(dp(1), Color.parseColor(stroke));
        return gd;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
