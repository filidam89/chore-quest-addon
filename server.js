const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { URL } = require('url');

// Universal fetch polyfill for Node.js environments lacking global fetch (e.g. Node < 18 on Alpine 3.16)
if (typeof fetch !== 'function' || typeof globalThis.fetch !== 'function') {
  function makeFetchPolyfill() {
    return function fetchPolyfill(input, init = {}, redirectCount = 0) {
      return new Promise((resolve, reject) => {
        if (redirectCount > 5) {
          return reject(new Error('Too many redirects'));
        }
        try {
          const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : input.toString());
          const parsedUrl = new URL(urlStr);
          const isHttps = parsedUrl.protocol === 'https:';
          const client = isHttps ? https : http;

          const headers = { ...(init.headers || {}) };
          let body = init.body;
          if (body && typeof body === 'object' && !(body instanceof Buffer)) {
            body = JSON.stringify(body);
          }
          if (body && !headers['Content-Length'] && !headers['content-length']) {
            headers['Content-Length'] = Buffer.byteLength(body, 'utf8');
          }

          const reqOptions = {
            protocol: parsedUrl.protocol,
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (isHttps ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            method: (init.method || 'GET').toUpperCase(),
            headers: headers,
            timeout: init.timeout || 15000
          };

          const req = client.request(reqOptions, (res) => {
            if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
              const redirectUrl = new URL(res.headers.location, parsedUrl).toString();
              res.resume();
              return resolve(fetchPolyfill(redirectUrl, init, redirectCount + 1));
            }

            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => {
              const buffer = Buffer.concat(chunks);
              const textContent = buffer.toString('utf8');
              const ok = res.statusCode >= 200 && res.statusCode < 300;

              const responseObj = {
                ok,
                status: res.statusCode,
                statusText: res.statusMessage,
                headers: {
                  get(hName) {
                    return res.headers[hName.toLowerCase()];
                  }
                },
                text: async () => textContent,
                json: async () => {
                  try {
                    return JSON.parse(textContent);
                  } catch (e) {
                    throw new Error('JSON parse error: ' + e.message);
                  }
                }
              };
              resolve(responseObj);
            });
          });

          req.on('timeout', () => {
            req.destroy(new Error('Request timed out: ' + urlStr));
          });

          req.on('error', err => reject(err));
          if (body) req.write(body);
          req.end();
        } catch (err) {
          reject(err);
        }
      });
    };
  }

  const poly = makeFetchPolyfill();
  globalThis.fetch = poly;
  global.fetch = poly;
}

const app = express();
const PORT = process.env.PORT || 9006;

// Persistent data directory
const DATA_DIR = fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'family_punti.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Supporto nativo per subpath /chorequest (es. Cloudflare Tunnel Path: chorequest senza strip)
app.use((req, res, next) => {
  const qIdx = req.url.indexOf('?');
  const rawPath = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
  const rawQuery = qIdx >= 0 ? req.url.slice(qIdx) : '';

  if (rawPath === '/chorequest') {
    return res.redirect(302, `/chorequest/${rawQuery}`);
  }
  if (rawPath.startsWith('/chorequest/')) {
    req.url = rawPath.slice('/chorequest'.length) + rawQuery;
    req.isChorequestSubpath = true;
  }
  next();
});

// Helper: Parse cookies senza dipendenze esterne
function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const k = parts.shift()?.trim();
    if (k) list[k] = decodeURIComponent(parts.join('=').trim());
  });
  return list;
}

function isHaIngressRequest(req) {
  return !!(req.headers['x-ingress-path'] || req.headers['x-hass-user-id'] || req.headers['x-hass-source'] === 'core.ingress');
}

function isExternalRequest(req) {
  if (isHaIngressRequest(req)) return false;
  if (req.headers['cf-connecting-ip'] || req.headers['cf-ray']) return true;
  const fwdHost = (req.headers['x-forwarded-host'] || req.headers['host'] || '').toLowerCase();
  if (fwdHost && !fwdHost.startsWith('localhost') && !fwdHost.startsWith('127.') && !fwdHost.startsWith('192.168.') && !fwdHost.startsWith('10.') && !fwdHost.startsWith('homeassistant.local') && !/^172\.(1[6-9]|2\d|3[0-1])\./.test(fwdHost)) {
    return true;
  }
  return false;
}

function getAuthTokenFromReq(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.cq_session) return cookies.cq_session;
  const hdr = req.headers['x-chorequest-token'];
  if (hdr && typeof hdr === 'string') return hdr.trim();
  const auth = req.headers['authorization'];
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.query && req.query.cq_token) return String(req.query.cq_token).trim();
  return null;
}

function isValidAuthToken(token) {
  if (!token || !appData?.settings?.external_auth) return false;
  const cfg = appData.settings.external_auth;
  if (cfg.access_key && token === cfg.access_key) return true;
  const sessions = cfg.sessions || [];
  const now = Date.now();
  return sessions.some(s => s.token === token && (!s.expires_at || s.expires_at > now));
}

// Middleware Protezione Accesso Esterno (Cloudflare / Internet) con Login Home Assistant
app.use((req, res, next) => {
  if (typeof appData === 'undefined' || !appData) return next();
  const cfg = appData.settings?.external_auth;
  if (!cfg || cfg.enabled === false) return next();

  const external = isExternalRequest(req);
  const mustAuth = external || (cfg.require_in_lan === true && !isHaIngressRequest(req));
  if (!mustAuth) return next();

  // Endpoint e asset sempre accessibili per consentire il login
  if (!req.path.startsWith('/api/')) return next();
  if (req.path.startsWith('/api/auth/')) return next();

  const token = getAuthTokenFromReq(req);
  if (isValidAuthToken(token)) return next();

  return res.status(401).json({ error: "Autenticazione richiesta", auth_required: true });
});

// Serve static frontend
app.use(express.static(path.join(__dirname, 'public')));

function getDefaultCategories() {
  return [
    { id: "cat_bucato", name: "Bucato & Panni", icon: "mdi:washing-machine", order: 1 },
    { id: "cat_cucina", name: "Cucina & Pasti", icon: "mdi:silverware-clean", order: 2 },
    { id: "cat_pulizia", name: "Pulizia & Casa", icon: "mdi:vacuum", order: 3 },
    { id: "cat_personale", name: "Cura Personale & Altro", icon: "mdi:content-cut", order: 4 }
  ];
}

function getDefaultSpontaneousTasks() {
  return [
    // Bucato & Panni
    { id: "s_lavatrice", name: "Lavatrice", category: "Bucato & Panni", points: 5, icon: "mdi:washing-machine", priority: "medium", is_personal: false },
    { id: "s_stendere", name: "Stendere", category: "Bucato & Panni", points: 10, icon: "mdi:tshirt-crew", priority: "medium", is_personal: false },
    { id: "s_ritirare", name: "Ritirare", category: "Bucato & Panni", points: 5, icon: "mdi:tshirt-crew-outline", priority: "medium", is_personal: false },
    { id: "s_panni_posto", name: "Panni a posto", category: "Bucato & Panni", points: 10, icon: "mdi:hanger", priority: "medium", is_personal: false },
    
    // Cucina & Pasti
    { id: "s_cucinare", name: "Cucinare", category: "Cucina & Pasti", points: 12, icon: "mdi:stove", priority: "medium", is_personal: false },
    { id: "s_piatti", name: "Piatti", category: "Cucina & Pasti", points: 12, icon: "mdi:silverware-clean", priority: "medium", is_personal: false },
    { id: "s_macchina_caffe", name: "Macchina Caffè", category: "Cucina & Pasti", points: 8, icon: "mdi:coffee-maker", priority: "medium", is_personal: false },
    { id: "s_spesa", name: "Spesa", category: "Cucina & Pasti", points: 8, icon: "mdi:cart", priority: "medium", is_personal: false },
    
    // Pulizia & Casa
    { id: "s_bagno", name: "Bagno", category: "Pulizia & Casa", points: 20, icon: "mdi:toilet", priority: "medium", is_personal: false },
    { id: "s_polvere", name: "Polvere", category: "Pulizia & Casa", points: 15, icon: "mdi:vacuum", priority: "medium", is_personal: false },
    { id: "s_spolverare", name: "Spolverare", category: "Pulizia & Casa", points: 10, icon: "mdi:feather", priority: "medium", is_personal: false },
    { id: "s_vetri", name: "Vetri", category: "Pulizia & Casa", points: 15, icon: "mdi:window-closed", priority: "medium", is_personal: false },
    { id: "s_letto", name: "Letto", category: "Pulizia & Casa", points: 10, icon: "mdi:bed", priority: "medium", is_personal: false }
  ];
}

function getDefaultRoutineTasks(todayIso) {
  return [
    { id: "r_lenzuola", name: "Cambio lenzuola", category: "Bucato & Panni", points: 25, frequency_number: 7, frequency_unit: "days", frequency_days: 7, warning_days: 1, start_date: todayIso, schedule_type: "from_last", icon: "mdi:bed", priority: "medium", is_personal: false, assigned_member: "all", notification_policy: "scadenza" },
    { id: "r_bagno_profondo", name: "Pulizia profonda bagno", category: "Pulizia & Casa", points: 35, frequency_number: 5, frequency_unit: "days", frequency_days: 5, warning_days: 2, start_date: todayIso, schedule_type: "from_last", icon: "mdi:toilet", priority: "medium", is_personal: false, assigned_member: "all", notification_policy: "scadenza" },
    { id: "r_pavimenti", name: "Aspirapolvere & Lavaggio pavimenti", category: "Pulizia & Casa", points: 30, frequency_number: 3, frequency_unit: "days", frequency_days: 3, warning_days: 1, start_date: todayIso, schedule_type: "from_last", icon: "mdi:vacuum", priority: "medium", is_personal: false, assigned_member: "all", notification_policy: "scadenza" },
    { id: "r_barbiere", name: "Taglio capelli / Barbiere", category: "Cura Personale & Altro", points: 0, frequency_number: 1, frequency_unit: "months", frequency_days: 30, warning_days: 3, start_date: todayIso, schedule_type: "from_last", icon: "mdi:content-cut", priority: "medium", is_personal: true, assigned_member: "Papà", notification_policy: "scadenza" }
  ];
}

function getDefaultDailyFocusItems() {
  return [
    { id: "df_cucina", name: "Cucina", icon: "mdi:silverware-fork-knife", description: "Piani di lavoro, fornelli o lavello veloce", points: 10, enabled: true },
    { id: "df_salotto", name: "Salotto / Zona Giorno", icon: "mdi:sofa", description: "Divano, cuscini, tavolino o mensole", points: 10, enabled: true },
    { id: "df_bagno", name: "Bagno Principale", icon: "mdi:shower", description: "Specchio, lavandino o sanitari veloci", points: 10, enabled: true },
    { id: "df_camera", name: "Camera da Letto", icon: "mdi:bed-king", description: "Comodini, cambio aria o vestiti in ordine", points: 10, enabled: true },
    { id: "df_ingresso", name: "Ingresso & Corridoio", icon: "mdi:door", description: "Scarpiera, cappotti o svuotatasche", points: 10, enabled: true },
    { id: "df_balcone", name: "Balcone / Terrazzo", icon: "mdi:flower", description: "Piante, ringhiera o ordine esterno", points: 10, enabled: true },
    { id: "df_ripostiglio", name: "Ripostiglio & Lavanderia", icon: "mdi:washing-machine", description: "Mensole, cestoni o detersivi", points: 10, enabled: true },
    { id: "df_studio", name: "Cameretta / Studio", icon: "mdi:desk", description: "Scrivania, fogli o libreria", points: 10, enabled: true }
  ];
}

function loadData() {
  const todayIso = new Date().toISOString().split('T')[0];
  const defaultCategories = getDefaultCategories();
  const defaultSpontaneous = getDefaultSpontaneousTasks();
  const defaultRoutines = getDefaultRoutineTasks(todayIso);

  const defaultNotificationsSettings = {
    enabled: true,
    default_service: "notify.notify",
    default_services: ["notify.notify"],
    custom_services: [],
    ha_url: "",
    ha_token: "",
    morning_reminder_enabled: true,
    morning_reminder_time: "08:30",
    evening_recap_enabled: true,
    evening_recap_time: "20:30",
    notify_on_task_assigned: true,
    notify_on_winner: true,
    channels: {
      urgent: "ChoreQuest_Urgent",
      reminders: "ChoreQuest_Reminders",
      general: "ChoreQuest_General"
    },
    member_services: {}, // legacy fallback
    members_config: {}, // { [mId]: { enabled: true, service: "", services: [], use_family_defaults: false, morning_reminder: true, evening_recap: true, urgent_alerts: true, task_assigned: true } }
    last_morning_date: null,
    last_evening_date: null
  };

  if (fs.existsSync(DB_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
      if (!data.members) data.members = {};
      if (!data.categories || data.categories.length === 0) data.categories = defaultCategories;
      if (!data.spontaneous_tasks || data.spontaneous_tasks.length === 0) data.spontaneous_tasks = defaultSpontaneous;
      if (!data.routine_tasks || data.routine_tasks.length === 0) data.routine_tasks = defaultRoutines;
      if (!data.daily_focus_items || data.daily_focus_items.length === 0) data.daily_focus_items = getDefaultDailyFocusItems();
      if (!data.daily_focus_state) data.daily_focus_state = { date: null, item_id: null, yesterday_item_id: null, last_reroll_at: null };
      if (!data.assigned_tasks) data.assigned_tasks = [];
      if (!data.single_tasks) data.single_tasks = [];
      if (!data.logs) data.logs = [];
      if (!Array.isArray(data.app_notifications_queue)) data.app_notifications_queue = [];
      if (!data.settings) {
        data.settings = {
          leaderboard_period_mode: "calendar",
          primary_score_display: "weekly",
          theme_mode: "auto"
        };
      }
      if (!data.settings.primary_score_display) data.settings.primary_score_display = "weekly";
      if (!data.settings.leaderboard_period_mode) data.settings.leaderboard_period_mode = "calendar";
      if (!data.settings.theme_mode) data.settings.theme_mode = "auto";

      // External Access & Home Assistant Auth migration
      if (!data.settings.external_auth) {
        data.settings.external_auth = {
          enabled: true,
          require_in_lan: false,
          access_key: `cq_${crypto.randomBytes(18).toString('hex')}`,
          sessions: []
        };
      } else {
        if (data.settings.external_auth.enabled === undefined) data.settings.external_auth.enabled = true;
        if (data.settings.external_auth.require_in_lan === undefined) data.settings.external_auth.require_in_lan = false;
        if (!data.settings.external_auth.access_key) data.settings.external_auth.access_key = `cq_${crypto.randomBytes(18).toString('hex')}`;
        if (!Array.isArray(data.settings.external_auth.sessions)) data.settings.external_auth.sessions = [];
      }

      // Firebase Cloud Messaging (FCM HTTP v1) migration
      if (!data.settings.fcm) {
        data.settings.fcm = { enabled: true, service_account: null, tokens: [] };
      } else {
        if (data.settings.fcm.enabled === undefined) data.settings.fcm.enabled = true;
        if (!Array.isArray(data.settings.fcm.tokens)) data.settings.fcm.tokens = [];
      }

      // Notifications settings migration
      if (!data.settings.notifications) {
        data.settings.notifications = { ...defaultNotificationsSettings };
      } else {
        if (data.settings.notifications.enabled === undefined) data.settings.notifications.enabled = true;
        if (data.settings.notifications.morning_reminder_enabled === undefined) data.settings.notifications.morning_reminder_enabled = (data.settings.notifications.daily_reminder_enabled !== false);
        if (!data.settings.notifications.morning_reminder_time) data.settings.notifications.morning_reminder_time = data.settings.notifications.reminder_time || "08:30";
        if (data.settings.notifications.evening_recap_enabled === undefined) data.settings.notifications.evening_recap_enabled = true;
        if (!data.settings.notifications.evening_recap_time) data.settings.notifications.evening_recap_time = "20:30";
        if (!data.settings.notifications.default_service) data.settings.notifications.default_service = "notify.notify";
        if (!Array.isArray(data.settings.notifications.default_services) || data.settings.notifications.default_services.length === 0) {
          data.settings.notifications.default_services = [data.settings.notifications.default_service || "notify.notify"];
        }
        if (!Array.isArray(data.settings.notifications.custom_services)) data.settings.notifications.custom_services = [];
        if (!data.settings.notifications.member_services) data.settings.notifications.member_services = {};
        if (!data.settings.notifications.members_config) data.settings.notifications.members_config = {};
        if (data.settings.notifications.notify_on_task_assigned === undefined) data.settings.notifications.notify_on_task_assigned = true;
        if (data.settings.notifications.notify_on_winner === undefined) data.settings.notifications.notify_on_winner = true;
        if (!data.settings.notifications.channels) {
          data.settings.notifications.channels = { ...defaultNotificationsSettings.channels };
        } else {
          if (!data.settings.notifications.channels.urgent) data.settings.notifications.channels.urgent = "ChoreQuest_Urgent";
          if (!data.settings.notifications.channels.reminders) data.settings.notifications.channels.reminders = "ChoreQuest_Reminders";
          if (!data.settings.notifications.channels.general) data.settings.notifications.channels.general = "ChoreQuest_General";
        }
      }

      // Non-destructive schema enhancements for routine fields & frequency units
      data.routine_tasks.forEach(r => {
        if (!r.category) r.category = "Pulizia & Casa";
        if (!r.priority) r.priority = "medium";
        if (!r.schedule_type) r.schedule_type = 'from_last';
        if (!r.frequency_unit) r.frequency_unit = 'days';
        if (!r.frequency_number) r.frequency_number = parseInt(r.frequency_days) || 7;
        if (r.warning_days === undefined) r.warning_days = 1;
        if (!r.start_date) r.start_date = todayIso;
        if (r.is_personal === undefined) r.is_personal = false;
        if (r.is_personal) r.points = 0;
        if (!r.assigned_member) r.assigned_member = 'all';
        if (!r.notification_policy) r.notification_policy = 'scadenza';
      });

      // Migrations for spontaneous tasks
      data.spontaneous_tasks.forEach(s => {
        if (!s.category) s.category = "Generale";
        if (!s.priority) s.priority = "medium";
        if (s.is_personal === undefined) s.is_personal = false;
      });

      // Migrations for single tasks
      data.single_tasks.forEach(st => {
        if (!st.category) st.category = "Bucato & Panni";
        if (!st.priority) st.priority = "medium";
        if (!st.notes) st.notes = [];
        if (!st.due_date) st.due_date = st.created_at ? st.created_at.split('T')[0] : todayIso;
        if (!st.notification_policy) st.notification_policy = 'scadenza';
        if (!st.due_mode) st.due_mode = (st.notification_policy === 'persistente') ? 'by_date' : 'on_date';
      });

      // Ensure categories have clean sequential order without duplicate order numbers
      data.categories.sort((a, b) => (a.order || 0) - (b.order || 0));
      data.categories.forEach((c, idx) => { c.order = idx + 1; });

      return data;
    } catch (e) {
      console.error("Error reading database:", e);
    }
  }

  return {
    settings: {
      leaderboard_period_mode: "calendar",
      primary_score_display: "weekly",
      theme_mode: "auto",
      external_auth: {
        enabled: true,
        require_in_lan: false,
        access_key: `cq_${crypto.randomBytes(18).toString('hex')}`,
        sessions: []
      },
      fcm: {
        enabled: true,
        service_account: null,
        tokens: []
      },
      notifications: defaultNotificationsSettings
    },
    members: {
      "m_1": { id: "m_1", name: "Papà", icon: "👨‍💻", color: "#3b82f6" },
      "m_2": { id: "m_2", name: "Mamma", icon: "👩‍🎨", color: "#ec4899" }
    },
    categories: defaultCategories,
    spontaneous_tasks: defaultSpontaneous,
    routine_tasks: defaultRoutines,
    daily_focus_items: getDefaultDailyFocusItems(),
    daily_focus_state: { date: null, item_id: null, yesterday_item_id: null, last_reroll_at: null },
    single_tasks: [],
    assigned_tasks: [],
    logs: []
  };
}

function saveData(data) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error("Error saving database:", e);
  }
}

let appData = loadData();

// Helper to calculate routine next due date considering calendar days or months, all-day or specific due_time
function calculateRoutineDueDate(r, baseDate, now) {
  const freqUnit = r.frequency_unit || 'days';
  const freqNum = parseInt(r.frequency_number || r.frequency_days) || (freqUnit === 'months' ? 1 : 7);
  const dueTime = (r.due_time && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.due_time)) ? r.due_time : null;

  let base;
  if (baseDate) {
    base = new Date(baseDate);
  } else if (r.start_date) {
    base = new Date(r.start_date + 'T00:00:00');
  } else {
    base = new Date(now);
  }

  // Costruisci data di calendario pulita (giorno intero per default)
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (freqUnit === 'months') {
    d.setMonth(d.getMonth() + freqNum);
  } else {
    d.setDate(d.getDate() + freqNum);
  }

  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  let dueDate;
  if (dueTime) {
    dueDate = new Date(`${dateStr}T${dueTime}:00`);
  } else {
    dueDate = new Date(`${dateStr}T23:59:59`);
  }

  return { dueDate, dateStr, dueTime };
}

// ==================== DAILY FOCUS ("OGGI È LA GIORNATA DEL...") ====================

// Helper per estrarre o selezionare la stanza/stimolo del giorno
function getOrSelectDailyFocus(forceReroll = false) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  if (!appData.daily_focus_items || appData.daily_focus_items.length === 0) {
    appData.daily_focus_items = getDefaultDailyFocusItems();
  }
  if (!appData.daily_focus_state) {
    appData.daily_focus_state = { date: null, item_id: null, yesterday_item_id: null };
  }

  let enabledItems = appData.daily_focus_items.filter(it => it.enabled !== false);
  if (enabledItems.length === 0) {
    enabledItems = [...appData.daily_focus_items];
  }

  // Se per oggi è già stata fatta una selezione valida e non stiamo forzando il reroll
  if (!forceReroll && appData.daily_focus_state.date === todayStr && appData.daily_focus_state.item_id) {
    const existing = enabledItems.find(it => it.id === appData.daily_focus_state.item_id);
    if (existing) {
      return existing;
    }
  }

  // Gestione stanza del giorno precedente (per evitare 2 giorni consecutivi uguali)
  let yesterdayId = appData.daily_focus_state.item_id;
  if (appData.daily_focus_state.date === todayStr) {
    yesterdayId = appData.daily_focus_state.yesterday_item_id;
  }

  let candidates = [...enabledItems];
  // Escludi la stanza di ieri se ci sono almeno 2 alternative
  if (candidates.length > 1 && yesterdayId) {
    const withoutYesterday = candidates.filter(it => it.id !== yesterdayId);
    if (withoutYesterday.length > 0) {
      candidates = withoutYesterday;
    }
  }

  // In caso di reroll manuale per oggi, evita anche la stanza attualmente visualizzata
  if (forceReroll && appData.daily_focus_state.item_id && candidates.length > 1) {
    const withoutCurrent = candidates.filter(it => it.id !== appData.daily_focus_state.item_id);
    if (withoutCurrent.length > 0) candidates = withoutCurrent;
  }

  // Ponderazione basata sulla memoria dell'ultima esecuzione nei log
  const logs = appData.logs || [];
  const oneDayMs = 86400000;

  const scoredCandidates = candidates.map(it => {
    const itNameLower = it.name.toLowerCase();
    const itLogs = logs.filter(l => l.task_type === 'daily_focus' && (
      l.daily_focus_id === it.id || 
      (l.task_name && l.task_name.toLowerCase().includes(itNameLower))
    ));

    let daysSinceLastExec = 999;
    if (itLogs.length > 0) {
      const lastExecTime = Math.max(...itLogs.map(l => new Date(l.created_at).getTime()));
      daysSinceLastExec = Math.max(0, Math.floor((now.getTime() - lastExecTime) / oneDayMs));
    }

    // Ponderazione quadratica con tetto a 60 giorni per evitare numeri infiniti
    const effectiveDays = Math.min(daysSinceLastExec, 60);
    const weight = Math.pow(effectiveDays + 1, 2);

    return { item: it, daysSinceLastExec, weight };
  });

  // Estrazione casuale ponderata
  const totalWeight = scoredCandidates.reduce((acc, c) => acc + c.weight, 0);
  let randomVal = Math.random() * totalWeight;
  let selected = scoredCandidates[0].item;
  for (const c of scoredCandidates) {
    if (randomVal <= c.weight) {
      selected = c.item;
      break;
    }
    randomVal -= c.weight;
  }

  // Aggiorna stato persistente
  if (appData.daily_focus_state.date !== todayStr) {
    appData.daily_focus_state.yesterday_item_id = appData.daily_focus_state.item_id;
  }
  appData.daily_focus_state.date = todayStr;
  appData.daily_focus_state.item_id = selected.id;
  appData.daily_focus_state.item_name = selected.name;
  appData.daily_focus_state.last_reroll_at = now.toISOString();

  saveData(appData);
  return selected;
}

// Calcolo statistiche, stato odierno e classifica dedicata "Giornata del..."
function calculateDailyFocusStats(todayStr, now) {
  const currentItem = getOrSelectDailyFocus();
  const logs = (appData.logs || []).filter(l => l.task_type === 'daily_focus');

  // Log di OGGI (YYYY-MM-DD)
  const todayLogs = logs.filter(l => l.created_at && l.created_at.startsWith(todayStr));

  // Stato odierno per ciascun membro della famiglia
  const membersStatus = {};
  Object.values(appData.members || {}).forEach(m => {
    const mLog = todayLogs.find(l => l.member_id === m.id || (l.member_name && l.member_name.toLowerCase() === m.name.toLowerCase()));
    membersStatus[m.id] = {
      member_id: m.id,
      member_name: m.name,
      completed: !!mLog,
      completed_at: mLog ? mLog.created_at : null,
      points: mLog ? (parseInt(mLog.points) || 10) : (currentItem?.points || 10),
      log_id: mLog ? mLog.id : null
    };
  });

  // Calcolo classifica dedicata "Giornata del..."
  const memberStats = {};
  Object.values(appData.members || {}).forEach(m => {
    memberStats[m.id] = {
      id: m.id,
      name: m.name,
      icon: m.icon || '👤',
      color: m.color || '#6366f1',
      total_count: 0,
      total_points: 0,
      current_streak: 0,
      last_completed_at: null,
      completed_dates: new Set()
    };
  });

  logs.forEach(l => {
    let m = memberStats[l.member_id];
    if (!m && l.member_name) {
      m = Object.values(memberStats).find(x => x.name.toLowerCase() === l.member_name.toLowerCase());
    }
    if (m) {
      const dateStr = (l.created_at || '').split('T')[0];
      if (dateStr) m.completed_dates.add(dateStr);
      m.total_count += 1;
      m.total_points += (parseInt(l.points) || 0);
      if (!m.last_completed_at || new Date(l.created_at) > new Date(m.last_completed_at)) {
        m.last_completed_at = l.created_at;
      }
    }
  });

  // Calcolo streak di giorni consecutivi
  const pad = (n) => String(n).padStart(2, '0');
  Object.values(memberStats).forEach(m => {
    let streak = 0;
    let checkDate = new Date(now);
    let checkStr = `${checkDate.getFullYear()}-${pad(checkDate.getMonth() + 1)}-${pad(checkDate.getDate())}`;

    if (m.completed_dates.has(checkStr)) {
      streak = 1;
      checkDate.setDate(checkDate.getDate() - 1);
    } else {
      checkDate.setDate(checkDate.getDate() - 1);
      const yesterdayStr = `${checkDate.getFullYear()}-${pad(checkDate.getMonth() + 1)}-${pad(checkDate.getDate())}`;
      if (m.completed_dates.has(yesterdayStr)) {
        streak = 1;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        streak = 0;
      }
    }

    if (streak > 0) {
      while (true) {
        const dStr = `${checkDate.getFullYear()}-${pad(checkDate.getMonth() + 1)}-${pad(checkDate.getDate())}`;
        if (m.completed_dates.has(dStr)) {
          streak++;
          checkDate.setDate(checkDate.getDate() - 1);
        } else {
          break;
        }
      }
    }
    m.current_streak = streak;
    delete m.completed_dates; // Rimuove il Set non serializzabile in JSON
  });

  const leaderboard = Object.values(memberStats).sort((a, b) => {
    if (b.total_count !== a.total_count) return b.total_count - a.total_count;
    if (b.current_streak !== a.current_streak) return b.current_streak - a.current_streak;
    return b.total_points - a.total_points;
  });

  leaderboard.forEach((m, idx) => {
    m.rank = idx + 1;
    m.medal = idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : `#${idx + 1}`));
  });

  return {
    today_item: currentItem,
    date: todayStr,
    members_status: membersStatus,
    today_completions: todayLogs.map(l => ({
      log_id: l.id,
      member_id: l.member_id,
      member_name: l.member_name,
      points: l.points,
      created_at: l.created_at
    })),
    leaderboard
  };
}

// Calculate comprehensive period stats, diffs, categories and ADHD candidate weights
function calculateStats() {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const periodMode = appData.settings?.leaderboard_period_mode || "calendar";
  const primaryDisplay = appData.settings?.primary_score_display || "weekly";

  let startDaily, startWeekly, startMonthly, startYearly;

  if (periodMode === "calendar") {
    startDaily = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayOfWeek = (now.getDay() + 6) % 7;
    startWeekly = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
    startMonthly = new Date(now.getFullYear(), now.getMonth(), 1);
    startYearly = new Date(now.getFullYear(), 0, 1);
  } else {
    startDaily = new Date(now.getTime() - (24 * 60 * 60 * 1000));
    startWeekly = new Date(now.getTime() - (7 * 24 * 60 * 60 * 1000));
    startMonthly = new Date(now.getTime() - (30 * 24 * 60 * 60 * 1000));
    startYearly = new Date(now.getTime() - (365 * 24 * 60 * 60 * 1000));
  }

  const stats = {};
  Object.values(appData.members).forEach(m => {
    stats[m.id] = {
      ...m,
      total_points: 0,
      daily_points: 0,
      weekly_points: 0,
      monthly_points: 0,
      yearly_points: 0,
      completed_count: 0,
      completed_single_tasks_count: 0,
      pending_single_tasks_count: 0,
      exclusive_single_tasks_count: 0,
      shared_single_tasks_count: 0,
      member_pending_tasks: [],
      last_activity: null,
      badges: []
    };
  });

  // Calculate pending single tasks with breakdown per member
  (appData.single_tasks || []).forEach(st => {
    if (st.status === 'pending') {
      const assignedList = Array.isArray(st.assigned_to) ? st.assigned_to : [st.assigned_to];
      const isShared = assignedList.includes('all') || assignedList.includes('Tutti') || assignedList.includes('Tutta la Famiglia') || assignedList.length > 1;

      const createdDate = new Date(st.created_at || now);
      const elapsedDays = Math.floor((now - createdDate) / (1000 * 60 * 60 * 24));
      let isFuture = false;
      let daysUntil = 0;
      if (st.due_date) {
        const dueDateObj = new Date(st.due_date + 'T23:59:59');
        const diffDays = Math.ceil((dueDateObj - now) / (1000 * 60 * 60 * 24));
        if (st.due_date > todayStr) {
          isFuture = true;
          daysUntil = diffDays;
        }
      }

      const taskSummary = {
        id: st.id,
        title: st.title,
        due_date: st.due_date,
        points: st.points || 0,
        category: st.category || 'Varie',
        priority: st.priority || 'medium',
        is_future: isFuture,
        days_until: daysUntil,
        elapsed_days: elapsedDays,
        is_shared: isShared
      };

      Object.values(stats).forEach(m => {
        if (assignedList.includes(m.name) || assignedList.includes('all') || assignedList.includes('Tutti') || assignedList.includes('Tutta la Famiglia')) {
          m.pending_single_tasks_count += 1;
          m.member_pending_tasks.push(taskSummary);
          if (isShared) {
            m.shared_single_tasks_count += 1;
          } else {
            m.exclusive_single_tasks_count += 1;
          }
        }
      });
    }
  });

  // Track task execution details (for spontaneous, routine and single tasks)
  const taskLastLogs = {};
  const memberLastLogs = {};

  (appData.logs || []).forEach(log => {
    const m = stats[log.member_id];
    if (m) {
      const pts = parseInt(log.points) || 0;
      const created = new Date(log.created_at);

      if (log.task_type === 'single_task') {
        m.completed_single_tasks_count += 1;
      }

      // Daily Focus points are independent and do not affect general points or rankings
      if (!log.is_personal && pts > 0 && log.task_type !== 'daily_focus') {
        m.total_points += pts;
        m.completed_count += 1;

        if (created >= startDaily) m.daily_points += pts;
        if (created >= startWeekly) m.weekly_points += pts;
        if (created >= startMonthly) m.monthly_points += pts;
        if (created >= startYearly) m.yearly_points += pts;
      }

      if (log.task_type !== 'task_note' && log.task_type !== 'task_deleted') {
        if (!memberLastLogs[m.id] || new Date(log.created_at).getTime() > new Date(memberLastLogs[m.id].created_at).getTime()) {
          memberLastLogs[m.id] = log;
        }
      }
    }

    if (log.task_name && log.task_type !== 'task_note' && log.task_type !== 'task_deleted') {
      const key = log.task_name.toLowerCase();
      if (!taskLastLogs[key] || new Date(log.created_at).getTime() > new Date(taskLastLogs[key].created_at).getTime()) {
        taskLastLogs[key] = log;
      }
    }
  });

  Object.keys(stats).forEach(mId => {
    stats[mId].last_activity = memberLastLogs[mId] || null;
  });

  const scoreKeyMap = {
    daily: "daily_points",
    weekly: "weekly_points",
    monthly: "monthly_points",
    yearly: "yearly_points",
    total: "total_points"
  };
  const activeSortKey = scoreKeyMap[primaryDisplay] || "weekly_points";

  const sorted = Object.values(stats).sort((a, b) => b[activeSortKey] - a[activeSortKey] || b.total_points - a.total_points);
  
  const leaderScore = sorted[0] ? sorted[0][activeSortKey] : 0;
  const leaderName = sorted[0] ? sorted[0].name : "-";

  sorted.forEach((m, idx) => {
    m.rank = idx + 1;
    m.is_leader = (idx === 0 && m[activeSortKey] > 0);

    if (idx === 0) {
      const runnerUpScore = sorted[1] ? sorted[1][activeSortKey] : 0;
      m.gap_text = sorted[1] ? `+${leaderScore - runnerUpScore} pt su ${sorted[1].name}` : `In testa`;
    } else {
      const diff = leaderScore - m[activeSortKey];
      m.gap_text = `-${diff} pt da ${leaderName}`;
    }

    if (m.rank === 1 && m[activeSortKey] > 0) m.badges.push({ name: "👑 In Testa" });
    if (m.completed_count >= 10) m.badges.push({ name: "⭐ Super Aiutante" });
    if (m.total_points >= 100) m.badges.push({ name: "🏆 Master della Casa" });
  });

  // Period Winners
  const getWinner = (key) => {
    const s = [...sorted].sort((a, b) => b[key] - a[key]);
    return s[0] && s[0][key] > 0 ? { name: s[0].name, icon: s[0].icon, points: s[0][key] } : null;
  };

  const winners = {
    daily: getWinner('daily_points'),
    weekly: getWinner('weekly_points'),
    monthly: getWinner('monthly_points'),
    yearly: getWinner('yearly_points'),
    total: getWinner('total_points')
  };

  // Enhance spontaneous tasks with last execution details & days ago
  const enhancedSpontaneousTasks = (appData.spontaneous_tasks || []).map(t => {
    const lastLog = taskLastLogs[t.name.toLowerCase()];
    let lastExecText = "Mai eseguita";
    let lastExecDays = 999;
    let lastPerformer = null;

    if (lastLog) {
      const logDate = new Date(lastLog.created_at);
      const daysAgo = Math.floor((now - logDate) / (1000 * 60 * 60 * 24));
      lastExecDays = daysAgo;
      lastPerformer = lastLog.member_name;
      if (daysAgo === 0) {
        lastExecText = `Oggi (${lastPerformer})`;
      } else if (daysAgo === 1) {
        lastExecText = `Ieri (${lastPerformer})`;
      } else {
        lastExecText = `${daysAgo}gg fa (${lastPerformer})`;
      }
    }

    return {
      ...t,
      last_executed_text: lastExecText,
      last_executed_days: lastExecDays,
      last_performer: lastPerformer,
      priority: t.priority || "medium"
    };
  });

  // Evaluate Routine Due Statuses & Next Due Dates (supporting Days & Months, and Postponed Dates)
  const routineStatus = (appData.routine_tasks || []).map(r => {
    const warning = parseInt(r.warning_days) || 1;
    const freqUnit = r.frequency_unit || 'days';
    const freqNum = parseInt(r.frequency_number || r.frequency_days) || (freqUnit === 'months' ? 1 : 7);

    let dueDate;
    let targetDateStr;
    const dueTime = (r.due_time && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.due_time)) ? r.due_time : null;

    if (r.postponed_due_date && new Date(r.postponed_due_date + 'T23:59:59') > now) {
      targetDateStr = r.postponed_due_date;
      dueDate = dueTime ? new Date(`${targetDateStr}T${dueTime}:00`) : new Date(`${targetDateStr}T23:59:59`);
    } else if (r.schedule_type === 'from_last' && r.last_completed_at) {
      const calc = calculateRoutineDueDate(r, r.last_completed_at, now);
      dueDate = calc.dueDate;
      targetDateStr = calc.dateStr;
    } else if (r.start_date) {
      targetDateStr = r.start_date.split('T')[0];
      dueDate = dueTime ? new Date(`${targetDateStr}T${dueTime}:00`) : new Date(`${targetDateStr}T23:59:59`);
    } else {
      const calc = calculateRoutineDueDate(r, null, now);
      dueDate = calc.dueDate;
      targetDateStr = calc.dateStr;
    }

    // Confronto calendar-based (giorno di calendario intero per default)
    const targetMidnight = new Date(`${targetDateStr}T00:00:00`);
    const todayMidnight = new Date(`${todayStr}T00:00:00`);
    const calendarDiffDays = Math.round((targetMidnight - todayMidnight) / (1000 * 60 * 60 * 24));

    let diffDays = calendarDiffDays;
    let status = "ok";
    let overdueDays = 0;

    if (calendarDiffDays === 0) {
      // Scade OGGI
      if (dueTime) {
        if (now > dueDate) {
          // Ha un orario specifico ed è già passato
          diffDays = -1;
          status = "overdue";
          overdueDays = 1;
        } else {
          diffDays = 0;
          status = "warning";
        }
      } else {
        // Giorno intero: per tutto il giorno oggi è "in scadenza" (warning / Scade oggi)
        diffDays = 0;
        status = "warning";
      }
    } else if (calendarDiffDays < 0) {
      // Scaduta nel passato
      diffDays = calendarDiffDays;
      status = "overdue";
      overdueDays = Math.abs(calendarDiffDays);
    } else {
      // Futura (tra 1 o più giorni)
      diffDays = calendarDiffDays;
      if (diffDays <= warning) {
        status = "warning";
      } else {
        status = "ok";
      }
    }

    const freqText = (freqUnit === 'months') ? `${freqNum} ${freqNum === 1 ? 'mese' : 'mesi'}` : `${freqNum} gg`;

    return {
      ...r,
      due_date: dueDate.toISOString(),
      due_date_str: targetDateStr,
      due_time: dueTime,
      is_all_day: !dueTime,
      days_remaining: diffDays,
      overdue_days: overdueDays,
      frequency_text: freqText,
      status,
      priority: r.priority || "medium"
    };
  }).sort((a, b) => a.days_remaining - b.days_remaining);

  // Pending single tasks with date consideration
  const pendingSingleTasks = (appData.single_tasks || [])
    .filter(t => t.status === 'pending')
    .map(t => {
      const createdDate = new Date(t.created_at || now);
      const elapsedDays = Math.floor((now - createdDate) / (1000 * 60 * 60 * 24));
      
      let isFuture = false;
      let daysUntil = 0;

      if (t.due_date) {
        const dueDateObj = new Date(t.due_date + 'T23:59:59');
        const diffMs = dueDateObj - now;
        const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (t.due_date > todayStr) {
          isFuture = true;
          daysUntil = diffDays;
        }
      }

      return {
        ...t,
        elapsed_days: elapsedDays,
        is_future: isFuture,
        days_until: daysUntil,
        status_symbol: isFuture ? '📅' : '⚠️',
        priority: t.priority || "medium",
        notes: t.notes || []
      };
    })
    .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));

  // Sort categories by clean sequential order
  const sortedCategories = [...(appData.categories || [])].sort((a, b) => (a.order || 0) - (b.order || 0));

  return {
    members: stats,
    leaderboard: sorted,
    winners,
    categories: sortedCategories,
    pending_single_tasks: pendingSingleTasks,
    spontaneous_tasks: enhancedSpontaneousTasks,
    routine_tasks: routineStatus,
    daily_focus: calculateDailyFocusStats(todayStr, now),
    daily_focus_items: (appData.daily_focus_items || []),
    settings: appData.settings,
    logs: (appData.logs || [])
  };
}

// ==================== HOME ASSISTANT INTEGRATION HELPERS ====================

function getSupervisorToken() {
  if (process.env.SUPERVISOR_TOKEN && process.env.SUPERVISOR_TOKEN.trim()) {
    return process.env.SUPERVISOR_TOKEN.trim();
  }
  if (process.env.HASSIO_TOKEN && process.env.HASSIO_TOKEN.trim()) {
    return process.env.HASSIO_TOKEN.trim();
  }
  // Try reading directly from S6 container environment files
  try {
    const s6Paths = [
      '/run/s6/container_environment/SUPERVISOR_TOKEN',
      '/var/run/s6/container_environment/SUPERVISOR_TOKEN',
      '/run/s6-rc/container_environment/SUPERVISOR_TOKEN',
      '/run/s6/container_environment/HASSIO_TOKEN'
    ];
    for (const p of s6Paths) {
      if (fs.existsSync(p)) {
        const tok = fs.readFileSync(p, 'utf8').trim();
        if (tok) return tok;
      }
    }
  } catch (e) {
    // ignore
  }
  // Optional fallback: manual Long-Lived Access Token in settings
  if (appData?.settings?.notifications?.ha_token && appData.settings.notifications.ha_token.trim()) {
    return appData.settings.notifications.ha_token.trim();
  }
  return null;
}

let cachedAddonInfo = null;

async function getAddonSelfInfo() {
  if (cachedAddonInfo && cachedAddonInfo.slug) return cachedAddonInfo;
  const token = getSupervisorToken();
  if (!token) return null;
  try {
    const res = await fetch("http://supervisor/addons/self/info", {
      headers: {
        'Authorization': `Bearer ${token}`,
        'X-Supervisor-Token': token
      }
    });
    if (res.ok) {
      const json = await res.json();
      if (json && json.data) {
        cachedAddonInfo = json.data;
        return cachedAddonInfo;
      }
    }
  } catch (e) {}
  return cachedAddonInfo;
}

getAddonSelfInfo().catch(() => {});

function getHomeAssistantBaseUrl() {
  if (appData?.settings?.notifications?.ha_url && appData.settings.notifications.ha_url.trim()) {
    let u = appData.settings.notifications.ha_url.trim().replace(/\/+$/, '');
    if (!u.endsWith('/api')) u = `${u}/api`;
    return u;
  }
  return "http://supervisor/core/api";
}

function getHaHeaders(token = getSupervisorToken()) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['X-Supervisor-Token'] = token;
  }
  return headers;
}

function normalizeNotificationServiceId(srv) {
  if (!srv || typeof srv !== 'string') return srv;
  const s = srv.trim();
  if (s === 'none' || s === 'disabled') return s;
  // Se l'utente o il DB contiene notify.<dispositivo> ma in HA il servizio reale è notify.mobile_app_<dispositivo>
  if (s.startsWith('notify.') && !s.startsWith('notify.mobile_app_')) {
    const sub = s.replace(/^notify\./, '');
    if (sub !== 'notify' && sub !== 'persistent_notification' && !sub.startsWith('alexa_') && !sub.startsWith('telegram_')) {
      return `notify.mobile_app_${sub}`;
    }
  }
  return s;
}

function getFamilyNotificationServices() {
  const notifSettings = appData?.settings?.notifications || {};
  if (Array.isArray(notifSettings.default_services) && notifSettings.default_services.length > 0) {
    const list = notifSettings.default_services
      .filter(s => s && s !== 'none' && s !== 'disabled')
      .map(normalizeNotificationServiceId);
    if (list.length > 0) return Array.from(new Set(list));
  }
  if (notifSettings.default_service && notifSettings.default_service !== 'none' && notifSettings.default_service !== 'disabled') {
    return [normalizeNotificationServiceId(notifSettings.default_service)];
  }
  // Se nessun servizio famiglia è configurato, non fare broadcast globale su tutti i telefoni
  return [];
}

// Routing Notifiche Membro: isola le notifiche personali senza disturbare il resto della famiglia
function getMemberNotificationServices(memberId) {
  const notifSettings = appData?.settings?.notifications || {};
  const mCfg = notifSettings.members_config?.[memberId] || {};

  // Se l'utente ha disabilitato le notifiche personali per questo membro, non inviare
  if (mCfg.enabled === false) return [];

  const personalList = [];
  if (Array.isArray(mCfg.services) && mCfg.services.length > 0) {
    mCfg.services
      .filter(s => s && s !== 'none' && s !== 'disabled')
      .forEach(s => personalList.push(normalizeNotificationServiceId(s)));
  } else if (mCfg.service && mCfg.service !== 'none' && mCfg.service !== 'disabled') {
    personalList.push(normalizeNotificationServiceId(mCfg.service));
  } else {
    const legacySrv = notifSettings.member_services?.[memberId];
    if (legacySrv && legacySrv !== 'none' && legacySrv !== 'disabled') {
      personalList.push(normalizeNotificationServiceId(legacySrv));
    }
  }

  const uniquePersonal = Array.from(new Set(personalList));

  // 1. Se il membro ha dispositivi personali assegnati:
  if (uniquePersonal.length > 0) {
    // Inoltra anche ai dispositivi di famiglia SOLO se include_family_devices è esplicitamente abilitato
    if (mCfg.include_family_devices === true) {
      const famServices = getFamilyNotificationServices();
      return Array.from(new Set([...uniquePersonal, ...famServices]));
    }
    // Altrimenti ritorna SOLO i suoi dispositivi personali privati
    return uniquePersonal;
  }

  // 2. Se il membro NON ha dispositivi personali configurati:
  // Usa i dispositivi di famiglia solo se ha richiesto esplicitamente l'inoltro (es. bambini senza smartphone o tablet comune)
  if (mCfg.include_family_devices === true || mCfg.use_family_defaults === true) {
    return getFamilyNotificationServices();
  }

  // 3. Se non ha dispositivi personali e non ha chiesto l'inoltro, non inviare (evita di disturbare tutta la famiglia)
  return [];
}

// Comprehensive Home Assistant Sensors Synchronization via Supervisor API
async function syncToHomeAssistant() {
  const supervisorToken = getSupervisorToken();
  if (!supervisorToken) return;

  const haBase = getHomeAssistantBaseUrl();
  const haHeaders = getHaHeaders(supervisorToken);
  const data = calculateStats();

  const overdueList = data.routine_tasks.filter(r => r.status === 'overdue');
  const warningList = data.routine_tasks.filter(r => r.status === 'warning');
  const overdueCount = overdueList.length;
  const warningCount = warningList.length;
  const pendingCount = data.pending_single_tasks.length;
  const isAllDone = (overdueCount === 0);

  // 1. Individual Member Sensors (Points & Assigned Pending Tasks)
  for (const m of data.leaderboard) {
    const cleanName = m.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    
    // Points Sensor
    try {
      await fetch(`${haBase}/states/sensor.chorequest_${cleanName}_points`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: String(m.total_points),
          attributes: {
            friendly_name: `ChoreQuest: Punti ${m.name}`,
            daily_points: m.daily_points,
            weekly_points: m.weekly_points,
            monthly_points: m.monthly_points,
            yearly_points: m.yearly_points,
            total_points: m.total_points,
            rank: m.rank,
            gap: m.gap_text,
            badges: m.badges.map(b => b.name),
            last_activity: m.last_activity ? `${m.last_activity.task_name} (+${m.last_activity.points}pt)` : null,
            icon: "mdi:trophy-award"
          }
        })
      });
    } catch (err) {}

    // Assigned Pending Tasks Sensor
    try {
      await fetch(`${haBase}/states/sensor.chorequest_${cleanName}_pending_tasks`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: String(m.pending_single_tasks_count),
          attributes: {
            friendly_name: `ChoreQuest: Task Sospesi ${m.name}`,
            pending_count: m.pending_single_tasks_count,
            exclusive_count: m.exclusive_single_tasks_count,
            shared_count: m.shared_single_tasks_count,
            tasks: m.member_pending_tasks || [],
            icon: "mdi:clipboard-check-outline"
          }
        })
      });
    } catch (err) {}
  }

  // 2. Leaderboard Sensor
  try {
    await fetch(`${haBase}/states/sensor.chorequest_leaderboard`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: data.leaderboard[0] ? data.leaderboard[0].name : "Nessuno",
        attributes: {
          friendly_name: "ChoreQuest: Classifica & Vincitori",
          leader: data.leaderboard[0]?.name || "-",
          daily_winner: data.winners.daily?.name || "-",
          weekly_winner: data.winners.weekly?.name || "-",
          monthly_winner: data.winners.monthly?.name || "-",
          yearly_winner: data.winners.yearly?.name || "-",
          leaderboard: data.leaderboard.map(m => ({ rank: m.rank, name: m.name, weekly_points: m.weekly_points, total_points: m.total_points })),
          icon: "mdi:podium-gold"
        }
      })
    });
  } catch (err) {}

  // 3. Due Routines Combined Sensor
  try {
    await fetch(`${haBase}/states/sensor.chorequest_due_routines`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: String(overdueCount + warningCount),
        attributes: {
          friendly_name: "ChoreQuest: Routine da Eseguire (Scadute + In Scadenza)",
          total_due: overdueCount + warningCount,
          overdue_count: overdueCount,
          warning_count: warningCount,
          overdue_routines: overdueList.map(r => ({ name: r.name, overdue_days: r.overdue_days, assigned_to: r.assigned_member, category: r.category })),
          warning_routines: warningList.map(r => ({ name: r.name, days_remaining: r.days_remaining, assigned_to: r.assigned_member, category: r.category })),
          icon: "mdi:clock-alert-outline"
        }
      })
    });
  } catch (err) {}

  // 4. Specifically Overdue Routines Sensor
  try {
    await fetch(`${haBase}/states/sensor.chorequest_overdue_routines`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: String(overdueCount),
        attributes: {
          friendly_name: "ChoreQuest: Routine Scadute",
          overdue_count: overdueCount,
          routines: overdueList.map(r => ({ name: r.name, overdue_days: r.overdue_days, points: r.points, assigned_to: r.assigned_member, category: r.category })),
          icon: "mdi:alert-circle-outline"
        }
      })
    });
  } catch (err) {}

  // 5. Warning Routines Sensor (Approaching Due Date)
  try {
    await fetch(`${haBase}/states/sensor.chorequest_warning_routines`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: String(warningCount),
        attributes: {
          friendly_name: "ChoreQuest: Routine in Scadenza",
          warning_count: warningCount,
          routines: warningList.map(r => ({ name: r.name, days_remaining: r.days_remaining, points: r.points, assigned_to: r.assigned_member, category: r.category })),
          icon: "mdi:clock-outline"
        }
      })
    });
  } catch (err) {}

  // 6. Global Pending Single Tasks Sensor
  try {
    await fetch(`${haBase}/states/sensor.chorequest_pending_tasks`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: String(pendingCount),
        attributes: {
          friendly_name: "ChoreQuest: Task Singoli in Sospeso",
          pending_count: pendingCount,
          tasks: data.pending_single_tasks.map(t => ({ title: t.title, assigned_to: t.assigned_to, elapsed_days: t.elapsed_days, due_date: t.due_date, is_future: t.is_future, category: t.category })),
          icon: "mdi:format-list-checks"
        }
      })
    });
  } catch (err) {}

  // 7. Binary Sensor: All Chores Done (No overdue activities!)
  try {
    await fetch(`${haBase}/states/binary_sensor.chorequest_all_chores_done`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: isAllDone ? "on" : "off",
        attributes: {
          friendly_name: "ChoreQuest: Tutto in Ordine (Nessuna Routine Scaduta)",
          is_clean: isAllDone,
          overdue_count: overdueCount,
          warning_count: warningCount,
          pending_tasks_count: pendingCount,
          icon: isAllDone ? "mdi:check-decagram" : "mdi:alert-decagram"
        }
      })
    });
  } catch (err) {}

  // 8. Binary Sensor: Has Overdue Chores
  try {
    await fetch(`${haBase}/states/binary_sensor.chorequest_has_overdue`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: (overdueCount > 0) ? "on" : "off",
        attributes: {
          friendly_name: "ChoreQuest: Presenza di Routine Scadute",
          device_class: "problem",
          overdue_count: overdueCount,
          icon: (overdueCount > 0) ? "mdi:alert-circle" : "mdi:check-circle"
        }
      })
    });
  } catch (err) {}

  // 9. Summary Status Sensor
  let summaryText = "Tutto in ordine";
  if (overdueCount > 0 && warningCount > 0) {
    summaryText = `${overdueCount} scadute, ${warningCount} in scadenza`;
  } else if (overdueCount > 0) {
    summaryText = `${overdueCount} routine scadute`;
  } else if (warningCount > 0) {
    summaryText = `${warningCount} routine in scadenza`;
  } else if (pendingCount > 0) {
    summaryText = `${pendingCount} task in sospeso`;
  }

  try {
    await fetch(`${haBase}/states/sensor.chorequest_summary`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: summaryText,
        attributes: {
          friendly_name: "ChoreQuest: Riepilogo Casa",
          overdue_count: overdueCount,
          warning_count: warningCount,
          pending_tasks_count: pendingCount,
          leader: data.leaderboard[0]?.name || "-",
          icon: isAllDone ? "mdi:home-heart" : "mdi:home-alert"
        }
      })
    });
  } catch (err) {}

  // 10. Sensor: Daily Focus ("Oggi è la giornata del...")
  if (data.daily_focus && data.daily_focus.today_item) {
    const df = data.daily_focus.today_item;
    const completedBy = (data.daily_focus.today_completions || []).map(c => c.member_name);
    try {
      await fetch(`${haBase}/states/sensor.chorequest_daily_focus`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: df.name,
          attributes: {
            friendly_name: `ChoreQuest: Giornata del ${df.name}`,
            room: df.name,
            description: df.description || "",
            points: df.points || 10,
            icon: df.icon || "mdi:star-circle-outline",
            completed_by: completedBy,
            is_completed_today: completedBy.length > 0
          }
        })
      });
    } catch (err) {}
  }
}

syncToHomeAssistant();

// ==================== HOME ASSISTANT & NATIVE ANDROID APP NOTIFICATIONS ENGINE ====================

// Mappa in memoria degli ultimi deep link recenti per fallback HA Ingress (se Ingress strippa i query params)
const pendingDeepLinks = {}; // key: memberId o 'all' -> { deep_link, title, created_at, consumed }

function buildDeepLinkQuery(deepLink) {
  if (!deepLink || !deepLink.type) return "";
  const params = new URLSearchParams();
  params.set('cq_dl', deepLink.type);
  if (deepLink.id) params.set('cq_id', String(deepLink.id));
  if (deepLink.member_id) params.set('cq_member', String(deepLink.member_id));
  return `?${params.toString()}`;
}

// Accoda notifica nel feed nativo per l'App Android indipendente da Home Assistant
function enqueueAppNotification({ targetMemberId = 'all', title, message, channelType = 'general', deepLink = null }) {
  if (!appData) return null;
  if (!Array.isArray(appData.app_notifications_queue)) appData.app_notifications_queue = [];

  const notifEntry = {
    id: `appn_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    created_at: new Date().toISOString(),
    created_ts: Date.now(),
    target_member_id: targetMemberId || 'all',
    title: title || "ChoreQuest",
    message: message || "",
    channel: channelType || 'general',
    deep_link: deepLink || { type: 'home' }
  };

  appData.app_notifications_queue.push(notifEntry);
  if (appData.app_notifications_queue.length > 120) {
    appData.app_notifications_queue = appData.app_notifications_queue.slice(-120);
  }

  // Salva anche il pending deep link per fallback HA Ingress (valido 3 minuti)
  if (deepLink && deepLink.type && deepLink.type !== 'home') {
    const key = targetMemberId || 'all';
    pendingDeepLinks[key] = {
      id: notifEntry.id,
      deep_link: deepLink,
      title: notifEntry.title,
      created_ts: Date.now(),
      consumed: false
    };
  }

  try { saveData(appData); } catch (e) {}
  return notifEntry;
}

// ==================== FIREBASE CLOUD MESSAGING (FCM HTTP v1 - ZERO LIBRERIE ESTERNE) ====================

let fcmTokenCache = { accessToken: null, expiresAt: 0, projectId: null };

function fcmBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getFcmAccessToken(sa) {
  if (!sa || !sa.private_key || !sa.client_email || !sa.project_id) {
    throw new Error("Service Account Firebase non configurato o incompleto");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (fcmTokenCache.accessToken && fcmTokenCache.projectId === sa.project_id && fcmTokenCache.expiresAt > (nowSec + 120)) {
    return fcmTokenCache.accessToken;
  }

  const header = fcmBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = fcmBase64Url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3300
  }));

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  signer.end();
  const signature = fcmBase64Url(signer.sign(sa.private_key));
  const assertion = `${header}.${claim}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion
  }).toString();

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10000)
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Autenticazione Firebase fallita: ${data.error_description || data.error || res.status}`);
  }

  fcmTokenCache = {
    accessToken: data.access_token,
    expiresAt: nowSec + (parseInt(data.expires_in, 10) || 3300),
    projectId: sa.project_id
  };
  return data.access_token;
}

async function sendFcmNotification({ targetMemberId = 'all', title, message, channelType = 'general', deepLink = null }) {
  const fcmCfg = appData?.settings?.fcm;
  if (!fcmCfg || fcmCfg.enabled === false || !fcmCfg.service_account) {
    return { sent: 0, skipped: true, reason: "FCM non configurato o disattivato" };
  }

  const allTokens = Array.isArray(fcmCfg.tokens) ? fcmCfg.tokens : [];
  const matching = allTokens.filter(t => {
    if (!t || !t.token) return false;
    if (targetMemberId === 'all' || !targetMemberId) return true;
    return t.member_id === 'all' || t.member_id === targetMemberId;
  });

  if (matching.length === 0) {
    return { sent: 0, skipped: true, reason: "Nessun telefono Android registrato per questo destinatario" };
  }

  const sa = fcmCfg.service_account;
  let accessToken;
  try {
    accessToken = await getFcmAccessToken(sa);
  } catch (err) {
    console.error("[FCM Auth Error]", err.message);
    return { sent: 0, error: err.message };
  }

  let channelId = "ChoreQuest_General";
  if (channelType === 'urgent') channelId = "ChoreQuest_Urgent";
  else if (channelType === 'reminders') channelId = "ChoreQuest_Reminders";

  const dl = deepLink || { type: 'home' };
  let sent = 0;
  const deadTokens = [];
  const errors = [];

  for (const entry of matching) {
    try {
      const payload = {
        message: {
          token: entry.token,
          notification: {
            title: title || "ChoreQuest",
            body: message || ""
          },
          data: {
            cq_dl: String(dl.type || 'home'),
            cq_id: String(dl.id || ''),
            cq_member: String(dl.member_id || ''),
            channel: channelId,
            title: String(title || "ChoreQuest"),
            body: String(message || "")
          },
          android: {
            priority: "HIGH",
            notification: {
              channel_id: channelId,
              click_action: "CHOREQUEST_DEEP_LINK"
            }
          }
        }
      };

      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000)
      });

      if (res.ok) {
        sent++;
      } else {
        const errText = await res.text();
        if (res.status === 404 || errText.includes('UNREGISTERED')) {
          deadTokens.push(entry.token);
        } else {
          errors.push(`HTTP ${res.status}: ${errText.slice(0, 150)}`);
        }
      }
    } catch (e) {
      errors.push(e.message);
    }
  }

  if (deadTokens.length > 0) {
    fcmCfg.tokens = fcmCfg.tokens.filter(t => !deadTokens.includes(t.token));
    saveData(appData);
  }

  if (sent > 0) {
    console.log(`[FCM SENT] Inviate ${sent}/${matching.length} push (${channelId})`);
  }
  return { sent, total: matching.length, removed_dead: deadTokens.length, errors };
}

// Invio a singolo servizio / entità Home Assistant
async function sendSingleHomeAssistantNotification({ service, title, message, channelType = 'general', extraData = {}, deepLink = null }) {
  const supervisorToken = getSupervisorToken();
  const haBase = getHomeAssistantBaseUrl();
  const notifSettings = appData?.settings?.notifications || {};

  let targetService = (typeof service === 'string' && service.trim()) ? service.trim() : "notify.notify";
  if (!targetService || targetService === 'none' || targetService === 'disabled') {
    return { success: false, reason: "Servizio di notifica disattivato o non valido", target: targetService };
  }

  // Risoluzione alias automatica: se l'ID è notify.<dispositivo> converti in notify.mobile_app_<dispositivo>
  targetService = normalizeNotificationServiceId(targetService);

  const channels = notifSettings.channels || {
    urgent: "ChoreQuest_Urgent",
    reminders: "ChoreQuest_Reminders",
    general: "ChoreQuest_General"
  };

  let channelName = channels.general || "ChoreQuest_General";
  let importance = "high";
  let priority = "high";
  let interruptionLevel = "active";

  if (channelType === 'urgent') {
    channelName = channels.urgent || "ChoreQuest_Urgent";
    importance = "high";
    priority = "high";
    interruptionLevel = "time-sensitive";
  } else if (channelType === 'reminders') {
    channelName = channels.reminders || "ChoreQuest_Reminders";
    importance = "high";
    priority = "high";
    interruptionLevel = "active";
  } else {
    channelName = channels.general || "ChoreQuest_General";
    importance = "high";
    priority = "high";
    interruptionLevel = "active";
  }

  // Risoluzione dinamica URL di destinazione al click della notifica + Deep Link (evita 404)
  let clickTarget = (notifSettings.click_url && notifSettings.click_url.trim()) ? notifSettings.click_url.trim() : "auto";
  if (clickTarget === 'auto' || !clickTarget) {
    if (cachedAddonInfo && cachedAddonInfo.slug) {
      clickTarget = `/${cachedAddonInfo.slug}`;
    } else {
      clickTarget = "/lovelace";
    }
  }
  const dlQuery = buildDeepLinkQuery(deepLink);
  if (dlQuery && !clickTarget.includes('cq_dl=')) {
    clickTarget += (clickTarget.includes('?') ? '&' + dlQuery.slice(1) : dlQuery);
  }

  if (!supervisorToken) {
    console.log(`[Notification MOCK] Target: ${targetService} | Title: "${title}" | Message: "${message}" | Channel: ${channelName} | Click: ${clickTarget}`);
    return { success: true, mocked: true, target: targetService, click_target: clickTarget };
  }

  try {
    let srvName = targetService.trim();

    // 1. Special Case: Persistent Notification (accetta solo message, title e notification_id)
    if (srvName === 'notify.persistent_notification' || srvName === 'persistent_notification') {
      const url = `${haBase}/services/persistent_notification/create`;
      const callPayload = {
        title: title || "ChoreQuest",
        message: message || ""
      };
      if (extraData && extraData.tag) {
        callPayload.notification_id = extraData.tag;
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: getHaHeaders(supervisorToken),
        body: JSON.stringify(callPayload)
      });
      if (response.ok) {
        console.log(`[Notification SENT] Persistent Notification creata con successo`);
        return { success: true, target: srvName, click_target: clickTarget };
      }
      const errText = await response.text();
      console.error(`[Notification ERROR] Persistent Notification fallita (${response.status}): ${errText}`);
      return { success: false, error: errText, status: response.status, target: srvName };
    }

    const payload = {
      title: title || "ChoreQuest",
      message: message || "",
      data: {
        channel: channelName,
        importance: importance,
        priority: priority,
        ttl: 86400, // 24 ore: evita lo scarto istantaneo di FCM su dispositivi in Doze o standby
        push: {
          "interruption-level": interruptionLevel
        },
        tag: extraData.tag || `chorequest_${channelType}_${Date.now()}`,
        group: "ChoreQuest",
        url: clickTarget,
        clickAction: clickTarget,
        ...extraData
      }
    };

    // Costruisci lista di target da provare in ordine di priorità
    const candidates = [srvName];
    if (srvName.startsWith('notify.mobile_app_')) {
      candidates.push(srvName.replace(/^notify\.mobile_app_/, 'notify.'));
    } else if (srvName.startsWith('notify.')) {
      const rawSub = srvName.replace(/^notify\./, '');
      if (rawSub !== 'notify' && !rawSub.startsWith('alexa_') && !rawSub.startsWith('telegram_')) {
        candidates.unshift(`notify.mobile_app_${rawSub}`);
      }
    }

    const uniqueCandidates = Array.from(new Set(candidates));
    let lastError = null;
    let lastStatus = 500;

    for (const cand of uniqueCandidates) {
      let url;
      if (cand.startsWith('notify.')) {
        const sub = cand.replace(/^notify\./, '');
        url = `${haBase}/services/notify/${sub}`;
      } else if (cand.includes('.')) {
        const parts = cand.split('.');
        url = `${haBase}/services/${parts[0]}/${parts[1]}`;
      } else {
        url = `${haBase}/services/notify/${cand}`;
      }

      try {
        let response = await fetch(url, {
          method: 'POST',
          headers: getHaHeaders(supervisorToken),
          body: JSON.stringify(payload)
        });

        if (response.ok) {
          console.log(`[Notification SENT] Target: ${cand} (${channelName})`);
          return { success: true, target: cand };
        }

        lastStatus = response.status;
        lastError = await response.text();
      } catch (e) {
        lastError = e.message;
      }
    }

    // Modern entity platform fallback: notify.send_message
    if (srvName.startsWith('notify.')) {
      try {
        const fallbackUrl = `${haBase}/services/notify/send_message`;
        const fallbackPayload = {
          entity_id: srvName,
          title: payload.title,
          message: payload.message
        };
        const response = await fetch(fallbackUrl, {
          method: 'POST',
          headers: getHaHeaders(supervisorToken),
          body: JSON.stringify(fallbackPayload)
        });
        if (response.ok) {
          console.log(`[Notification SENT via notify.send_message] Target: ${srvName}`);
          return { success: true, target: srvName };
        }
      } catch (e) {}
    }

    console.error(`[Notification ERROR] Target: ${targetService} - Status: ${lastStatus} - ${lastError}`);
    return { success: false, error: lastError, status: lastStatus, target: targetService };
  } catch (err) {
    console.error(`[Notification EXCEPTION] Target: ${targetService}:`, err);
    return { success: false, error: err.message, target: targetService };
  }
}

// Invio a destinazioni multiple (array di servizi HA + coda nativa App Android)
async function sendHomeAssistantNotification({ service, title, message, channelType = 'general', extraData = {}, deepLink = null, targetMemberId = 'all', enqueueNative = true }) {
  const notifSettings = appData?.settings?.notifications || {};
  if (notifSettings.enabled === false) {
    return { success: false, reason: "Notifiche disattivate nelle impostazioni" };
  }

  // Accoda sempre nel feed indipendente dell'App Android + invia via Firebase FCM HTTP v1!
  let nativeEntry = null;
  let fcmResult = null;
  if (enqueueNative) {
    nativeEntry = enqueueAppNotification({
      targetMemberId: targetMemberId || 'all',
      title,
      message,
      channelType,
      deepLink
    });
    try {
      fcmResult = await sendFcmNotification({
        targetMemberId: targetMemberId || 'all',
        title,
        message,
        channelType,
        deepLink
      });
    } catch (e) {
      fcmResult = { sent: 0, error: e.message };
    }
  }

  let targets = [];
  if (Array.isArray(service)) {
    targets = service.filter(s => s && s !== 'none' && s !== 'disabled');
  } else if (typeof service === 'string' && service.trim() && service !== 'none' && service !== 'disabled') {
    targets = [service.trim()];
  } else if (service === undefined) {
    targets = getFamilyNotificationServices();
  }

  if (targets.length === 0) {
    return {
      success: !!nativeEntry || (fcmResult && fcmResult.sent > 0),
      native_enqueued: !!nativeEntry,
      native_id: nativeEntry?.id || null,
      fcm: fcmResult,
      targets: [],
      reason: (fcmResult && fcmResult.sent > 0)
        ? `Inviata via Firebase FCM (${fcmResult.sent} dispositivi)`
        : (nativeEntry ? "Accodata per App Android (nessun servizio HA selezionato)" : "Nessun servizio di notifica valido selezionato")
    };
  }

  targets = Array.from(new Set(targets));

  const results = await Promise.all(targets.map(srv =>
    sendSingleHomeAssistantNotification({ service: srv, title, message, channelType, extraData, deepLink })
  ));

  const anySuccess = results.some(r => r.success);
  return {
    success: anySuccess || !!nativeEntry || (fcmResult && fcmResult.sent > 0),
    ha_success: anySuccess,
    native_enqueued: !!nativeEntry,
    native_id: nativeEntry?.id || null,
    fcm: fcmResult,
    targets: targets,
    results: results
  };
}

// 🌅 Promemoria Mattutino Programmato (Faccende di oggi, in scadenza & persistenti per singolo membro)
async function checkAndSendDailyReminders() {
  const notifSettings = appData?.settings?.notifications;
  if (!notifSettings || notifSettings.enabled === false) return;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const stats = calculateStats();
  const membersConfig = notifSettings.members_config || {};
  let anyUpdated = false;

  for (const m of Object.values(appData.members || {})) {
    const mCfg = membersConfig[m.id] || {};
    if (mCfg.enabled === false) continue; // Notifiche disattivate per questo membro
    if (mCfg.morning_reminder === false) continue; // Promemoria mattutino disattivato per questo membro

    const targetServices = getMemberNotificationServices(m.id) || [];

    const memberTime = mCfg.morning_time || notifSettings.morning_reminder_time || "08:30";
    if (currentHHMM !== memberTime) continue;
    if (mCfg.last_morning_date === todayIso) continue;

    console.log(`[Notification Scheduler] Inizio invio promemoria mattutino per ${m.name} (${todayIso} alle ${currentHHMM})...`);
    mCfg.last_morning_date = todayIso;
    anyUpdated = true;

    // 1. Routine assegnate a questo membro o alla famiglia
    const memberRoutines = stats.routine_tasks.filter(r => {
      const isAssigned = (r.assigned_member === 'all' || r.assigned_member === m.name);
      if (!isAssigned) return false;
      const policy = r.notification_policy || 'scadenza';
      if (policy === 'nulla') return false;
      if (policy === 'persistente') return true; // Ricordata ogni giorno finché non svolta / in scadenza
      if (policy === 'scaduta') return r.status === 'overdue';
      if (policy === 'scadenza') return r.status === 'overdue' || r.days_remaining === 0;
      if (policy === 'preavviso') return r.status === 'overdue' || r.status === 'warning' || r.days_remaining <= (r.warning_days || 1);
      return false;
    });

    const overdueRoutines = memberRoutines.filter(r => r.status === 'overdue');
    const todayRoutines = memberRoutines.filter(r => r.days_remaining === 0);
    const warningRoutines = memberRoutines.filter(r => r.status === 'warning' && r.days_remaining > 0);
    const persistentRoutines = memberRoutines.filter(r => r.notification_policy === 'persistente' && r.status !== 'overdue' && r.days_remaining > 0 && r.status !== 'warning');

    // 2. Task singoli in sospeso assegnati a questo membro o famiglia
    const memberSingleTasks = stats.pending_single_tasks.filter(st => {
      const assignedList = Array.isArray(st.assigned_to) ? st.assigned_to : [st.assigned_to];
      const isAssigned = (assignedList.includes('all') || assignedList.includes('Tutti') || assignedList.includes('Tutta la Famiglia') || assignedList.includes(m.name));
      if (!isAssigned) return false;
      const policy = st.notification_policy || 'scadenza';
      if (policy === 'nulla') return false;
      if (policy === 'persistente') return true; // Ricordato ogni giorno finché in pending!
      if (policy === 'scaduta') return st.due_date && st.due_date < todayIso;
      if (policy === 'scadenza') return st.due_date && st.due_date <= todayIso;
      if (policy === 'preavviso') return !st.is_future || st.days_until <= 1;
      return false;
    });

    const overdueTasks = memberSingleTasks.filter(st => st.due_date && st.due_date < todayIso);
    const todayTasks = memberSingleTasks.filter(st => st.due_date === todayIso);
    const warningTasks = memberSingleTasks.filter(st => st.due_date && st.due_date > todayIso && st.days_until <= 1);
    const persistentTasks = memberSingleTasks.filter(st => st.notification_policy === 'persistente' && st.due_date && st.due_date > todayIso && st.days_until > 1);

    // Invia avviso urgente per compiti scaduti se abilitato
    const totalOverdue = overdueRoutines.length + overdueTasks.length;
    if (totalOverdue > 0 && mCfg.urgent_alerts !== false) {
      const urgentLines = [];
      overdueRoutines.forEach(r => {
        const days = r.overdue_days || 1;
        const daysStr = days === 1 ? '1 giorno' : `${days} giorni`;
        urgentLines.push(`• ${r.name} (scaduta da ${daysStr}, +${r.points}pt)`);
      });
      overdueTasks.forEach(t => {
        const days = Math.max(1, Math.floor((new Date(todayIso) - new Date(t.due_date)) / 86400000));
        const daysStr = days === 1 ? '1 giorno' : `${days} giorni`;
        urgentLines.push(`• ${t.title} (scaduta da ${daysStr}, +${t.points}pt)`);
      });

      // Deep link mirato: se è 1 solo task/routine scaduto apre direttamente quello, altrimenti l'elenco scaduti
      let urgentDeepLink = { type: 'overdue', label: 'Faccende Scadute' };
      if (totalOverdue === 1) {
        if (overdueTasks.length === 1) urgentDeepLink = { type: 'single_task', id: overdueTasks[0].id, label: overdueTasks[0].title };
        else if (overdueRoutines.length === 1) urgentDeepLink = { type: 'routine', id: overdueRoutines[0].id, label: overdueRoutines[0].name };
      }

      await sendHomeAssistantNotification({
        service: targetServices,
        targetMemberId: m.id,
        title: `🚨 ChoreQuest: ${totalOverdue} Faccende Scadute!`,
        message: `Ciao ${m.name}, hai ${totalOverdue} attività scadute in attesa:\n${urgentLines.slice(0, 5).join('\n')}`,
        channelType: 'urgent',
        deepLink: urgentDeepLink,
        extraData: { tag: `chorequest_urgent_${m.id}` }
      });
    }

    // Includi lo stimolo del giorno ("Oggi è la giornata del...")
    let dailyFocusLine = "";
    if (stats.daily_focus && stats.daily_focus.today_item) {
      const dfItem = stats.daily_focus.today_item;
      dailyFocusLine = `🌟 Oggi è la giornata del: ${dfItem.name} (+${dfItem.points}pt Focus)!\n💡 ${dfItem.description || '5 minuti di ordine veloce'}\n\n`;
    }

    // Invia promemoria del giorno (oggi, preavviso, persistenti o daily focus)
    const totalDueReminders = todayRoutines.length + todayTasks.length + warningRoutines.length + warningTasks.length;
    const totalPersistent = persistentTasks.length + persistentRoutines.length;
    const totalReminders = totalDueReminders + totalPersistent;

    if (totalReminders > 0 || dailyFocusLine) {
      const sections = [];
      if (dailyFocusLine) sections.push(dailyFocusLine.trim());

      if (totalDueReminders > 0) {
        const reminderLines = [
          ...todayRoutines.map(r => `• ${r.name} (Oggi, +${r.points}pt)`),
          ...todayTasks.map(t => `• ${t.title} (Oggi, +${t.points}pt)`),
          ...warningRoutines.map(r => `• ${r.name} (tra ${r.days_remaining}gg)`),
          ...warningTasks.map(t => `• ${t.title} (tra ${t.days_until}gg)`)
        ].slice(0, 5);
        sections.push(`📅 In programma oggi / in scadenza:\n${reminderLines.join('\n')}`);
      }

      if (totalPersistent > 0) {
        const persistentLines = [
          ...persistentTasks.map(t => `• ${t.title} (entro ${t.days_until}gg, +${t.points}pt)`),
          ...persistentRoutines.map(r => `• ${r.name} (tra ${r.days_remaining}gg, +${r.points}pt)`)
        ].slice(0, 5);
        sections.push(`📌 Promemoria persistenti in sospeso (${totalPersistent}):\n${persistentLines.join('\n')}`);
      }

      if (totalReminders === 0) {
        sections.push(`Nessuna scadenza arretrata per oggi! Completa l'attività del giorno dalla tua scheda profilo! ✨`);
      }

      // Deep link intelligente per la notifica mattutina
      let morningDeepLink = { type: 'home' };
      if (totalDueReminders === 1 && totalPersistent === 0) {
        if (todayTasks.length === 1) morningDeepLink = { type: 'single_task', id: todayTasks[0].id, label: todayTasks[0].title };
        else if (warningTasks.length === 1) morningDeepLink = { type: 'single_task', id: warningTasks[0].id, label: warningTasks[0].title };
        else if (todayRoutines.length === 1) morningDeepLink = { type: 'routine', id: todayRoutines[0].id, label: todayRoutines[0].name };
        else if (warningRoutines.length === 1) morningDeepLink = { type: 'routine', id: warningRoutines[0].id, label: warningRoutines[0].name };
      } else if (totalDueReminders > 0) {
        morningDeepLink = { type: 'due_today', label: 'Attività in Scadenza' };
      } else if (totalPersistent === 1 && persistentTasks.length === 1) {
        morningDeepLink = { type: 'single_task', id: persistentTasks[0].id, label: persistentTasks[0].title };
      } else if (totalPersistent > 0) {
        morningDeepLink = { type: 'pending_tasks', label: 'Task in Sospeso' };
      } else if (dailyFocusLine) {
        morningDeepLink = { type: 'daily_focus', member_id: m.id, label: 'Giornata del...' };
      }

      await sendHomeAssistantNotification({
        service: targetServices,
        targetMemberId: m.id,
        title: `🌅 ChoreQuest: Buongiorno ${m.name}!${totalReminders > 0 ? ` (${totalReminders} attività)` : ''}`,
        message: sections.join('\n\n'),
        channelType: 'reminders',
        deepLink: morningDeepLink,
        extraData: { tag: `chorequest_morning_${m.id}` }
      });
    }
  }

  if (anyUpdated) {
    saveData(appData);
  }
}

// 🌙 Riepilogo Serale Programmato (Punti fatti oggi, classifica, scadute con giorni e stato per singolo membro)
async function checkAndSendEveningRecap() {
  const notifSettings = appData?.settings?.notifications;
  if (!notifSettings || notifSettings.enabled === false) return;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const currentHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  // Calcolo domani
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowIso = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;

  const stats = calculateStats();
  const membersConfig = notifSettings.members_config || {};
  const todayLogs = (appData.logs || []).filter(l => l.created_at && l.created_at.startsWith(todayIso));
  let anyUpdated = false;

  for (const m of Object.values(appData.members || {})) {
    const mCfg = membersConfig[m.id] || {};
    if (mCfg.enabled === false) continue; // Notifiche disattivate per questo membro
    if (mCfg.evening_recap === false) continue; // Riepilogo serale disattivato per questo membro

    const targetServices = getMemberNotificationServices(m.id) || [];

    const memberTime = mCfg.evening_time || notifSettings.evening_recap_time || "20:30";
    if (currentHHMM !== memberTime) continue;
    if (mCfg.last_evening_date === todayIso) continue;

    console.log(`[Notification Scheduler] Inizio invio riepilogo serale per ${m.name} (${todayIso} alle ${currentHHMM})...`);
    mCfg.last_evening_date = todayIso;
    anyUpdated = true;

    // Attività completate oggi da questo membro (i punti Focus sono calcolati separatamente)
    const mTodayLogs = todayLogs.filter(l => l.member_name === m.name && !l.is_personal && l.points > 0 && l.task_type !== 'daily_focus');
    const todayPts = mTodayLogs.reduce((acc, l) => acc + (parseInt(l.points) || 0), 0);
    const todayTasksCount = mTodayLogs.length;

    // Posizione e punti settimanali
    const memberStat = stats.members[m.id] || {};
    const weeklyPts = memberStat.weekly_points || 0;
    const rankIndex = stats.leaderboard.findIndex(item => item.id === m.id);
    const rank = rankIndex >= 0 ? rankIndex + 1 : 1;
    const rankMedal = (rank === 1) ? '🥇 1° posto' : (rank === 2) ? '🥈 2° posto' : (rank === 3) ? '🥉 3° posto' : `#${rank}`;

    let gapInfo = "";
    if (rank === 1 && stats.leaderboard.length > 1) {
      const second = stats.leaderboard[1];
      const lead = weeklyPts - (second.weekly_points || 0);
      if (lead > 0) gapInfo = ` (+${lead} pt di vantaggio su ${second.name})`;
    } else if (rank > 1 && stats.leaderboard.length > 0) {
      const first = stats.leaderboard[0];
      const gap = (first.weekly_points || 0) - weeklyPts;
      if (gap > 0) gapInfo = ` (a ${gap} pt dal 1° posto)`;
    }

    // Attività rimaste in sospeso per questo membro
    const memberPendingTasks = stats.pending_single_tasks.filter(st => {
      const assigned = Array.isArray(st.assigned_to) ? st.assigned_to : [st.assigned_to];
      return assigned.includes('all') || assigned.includes(m.name);
    });
    const overdueRoutines = stats.routine_tasks.filter(r => (r.assigned_member === 'all' || r.assigned_member === m.name) && r.status === 'overdue');
    const overdueSingle = memberPendingTasks.filter(st => st.due_date && st.due_date < todayIso);
    const totalOverdue = overdueRoutines.length + overdueSingle.length;

    // Compiti per domani
    const tomorrowRoutines = stats.routine_tasks.filter(r => (r.assigned_member === 'all' || r.assigned_member === m.name) && r.days_remaining === 1);
    const tomorrowSingle = memberPendingTasks.filter(st => st.due_date === tomorrowIso);
    const totalTomorrow = tomorrowRoutines.length + tomorrowSingle.length;

    // Task & Routine con notifica persistente ancora in sospeso (futuri, non già scaduti e non domani)
    const persistentSingle = memberPendingTasks.filter(st => st.notification_policy === 'persistente' && st.due_date && st.due_date >= todayIso && st.due_date !== tomorrowIso);
    const persistentRoutines = stats.routine_tasks.filter(r => (r.assigned_member === 'all' || r.assigned_member === m.name) && r.notification_policy === 'persistente' && r.status !== 'overdue' && r.days_remaining !== 1);
    const totalPersistent = persistentSingle.length + persistentRoutines.length;

    // Costruzione messaggio serale arricchito
    const messageSections = [];

    // 1. Bilancio di oggi
    if (todayTasksCount > 0) {
      const completedSamples = mTodayLogs.slice(0, 3).map(l => `  • ${l.task_name} (+${l.points}pt)`).join('\n');
      const moreCompleted = todayTasksCount > 3 ? `\n  ...e altre ${todayTasksCount - 3} attività` : '';
      messageSections.push(`✨ Oggi: +${todayPts} pt (${todayTasksCount} ${todayTasksCount === 1 ? 'completata' : 'completate'})\n${completedSamples}${moreCompleted}`);
    } else {
      messageSections.push(`💤 Oggi: Nessuna attività registrata`);
    }

    // 2. Classifica e distacco
    messageSections.push(`🏆 Classifica: ${weeklyPts} pt (${rankMedal}${gapInfo})`);

    // 2.5. Stimolo del Giorno (Giornata del...)
    if (stats.daily_focus && stats.daily_focus.today_item) {
      const dfItem = stats.daily_focus.today_item;
      const mStatus = stats.daily_focus.members_status?.[m.id];
      const completedByNames = (stats.daily_focus.today_completions || []).map(c => c.member_name);
      if (mStatus && mStatus.completed) {
        messageSections.push(`🌟 Giornata del ${dfItem.name}: Completata da te! (+${mStatus.points || 10} pt) 🎉`);
      } else if (completedByNames.length > 0) {
        messageSections.push(`🌟 Giornata del ${dfItem.name}: Completata da ${completedByNames.join(', ')}`);
      } else {
        messageSections.push(`🌟 Giornata del ${dfItem.name}: Non completata oggi`);
      }
    }

    // 3. Faccende scadute con giorni esatti
    if (totalOverdue > 0) {
      const overdueLines = [];
      overdueRoutines.forEach(r => {
        const days = r.overdue_days || 1;
        const daysStr = days === 1 ? '1 giorno' : `${days} giorni`;
        overdueLines.push(`  • ${r.name} (scaduta da ${daysStr}, +${r.points}pt)`);
      });
      overdueSingle.forEach(st => {
        const days = Math.max(1, Math.floor((new Date(todayIso) - new Date(st.due_date)) / 86400000));
        const daysStr = days === 1 ? '1 giorno' : `${days} giorni`;
        overdueLines.push(`  • ${st.title} (scaduta da ${daysStr}, +${st.points}pt)`);
      });
      messageSections.push(`⚠️ Faccende scadute (${totalOverdue}):\n${overdueLines.slice(0, 4).join('\n')}`);
    }

    // 4. In programma per domani
    if (totalTomorrow > 0) {
      const tomorrowLines = [
        ...tomorrowRoutines.map(r => `  • ${r.name} (+${r.points}pt)`),
        ...tomorrowSingle.map(st => `  • ${st.title} (+${st.points}pt)`)
      ].slice(0, 3);
      messageSections.push(`📅 Domani (${totalTomorrow} in programma):\n${tomorrowLines.join('\n')}`);
    }

    // 4.5. Promemoria persistenti in sospeso
    if (totalPersistent > 0) {
      const persistentLines = [
        ...persistentSingle.map(st => `  • ${st.title} (${st.days_until === 0 ? 'Oggi' : `entro ${st.days_until}gg`}, +${st.points}pt)`),
        ...persistentRoutines.map(r => `  • ${r.name} (${r.days_remaining === 0 ? 'Oggi' : `tra ${r.days_remaining}gg`}, +${r.points}pt)`)
      ].slice(0, 4);
      messageSections.push(`📌 Promemoria persistenti in sospeso (${totalPersistent}):\n${persistentLines.join('\n')}`);
    }

    if (totalOverdue === 0 && memberPendingTasks.length === 0) {
      messageSections.push(`🎉 Casa al top e tutto in ordine! Grande lavoro!`);
    } else if (totalOverdue === 0) {
      messageSections.push(`👍 Nessuna scadenza arretrata. Buona serata!`);
    } else {
      messageSections.push(`💪 Domani è un ottimo giorno per recuperare i punti!`);
    }

    const recapMessage = `Ciao ${m.name}!\n\n${messageSections.join('\n\n')}`;

    const eveningDeepLink = totalOverdue > 0
      ? { type: 'overdue', label: 'Faccende Scadute' }
      : (totalPersistent > 0 ? { type: 'pending_tasks', label: 'Task in Sospeso' } : { type: 'leaderboard', label: 'Classifica' });

    await sendHomeAssistantNotification({
      service: targetServices,
      targetMemberId: m.id,
      title: `🌙 ChoreQuest: Riepilogo Serale`,
      message: recapMessage,
      channelType: 'reminders',
      deepLink: eveningDeepLink,
      extraData: { tag: `chorequest_evening_${m.id}` }
    });
  }

  if (anyUpdated) {
    saveData(appData);
  }
}

// Scheduler: controllo ogni 30 secondi
setInterval(() => {
  checkAndSendDailyReminders().catch(e => console.error("Error in checkAndSendDailyReminders:", e));
  checkAndSendEveningRecap().catch(e => console.error("Error in checkAndSendEveningRecap:", e));
}, 30000);

// API: Rilevamento Completo e Robusto dei Servizi ed Entità Notifica Home Assistant
app.get('/api/notifications/services', async (req, res) => {
  const supervisorToken = getSupervisorToken();
  const haBase = getHomeAssistantBaseUrl();
  const discoveredMap = new Map();
  let connectedToHa = false;

  // 1. Servizi base sempre garantiti
  discoveredMap.set("notify.notify", {
    id: "notify.notify",
    name: "📢 Broadcast Famiglia (notify.notify - Tutti i telefoni)",
    icon: "📢",
    type: "broadcast"
  });
  discoveredMap.set("notify.persistent_notification", {
    id: "notify.persistent_notification",
    name: "💬 Notifica Persistente (Interfaccia Home Assistant)",
    icon: "💬",
    type: "system"
  });

  // 2. Includi servizi personalizzati salvati dall'utente nel DB
  const customServices = appData?.settings?.notifications?.custom_services || [];
  if (Array.isArray(customServices)) {
    customServices.forEach(cs => {
      if (cs && cs.id) {
        discoveredMap.set(cs.id, {
          id: cs.id,
          name: cs.name || `⚙️ ${cs.id}`,
          icon: "📱",
          type: "custom"
        });
      }
    });
  }

  // 3. Includi eventuali servizi già assegnati nei default o nei membri
  const defServices = appData?.settings?.notifications?.default_services || [];
  if (Array.isArray(defServices)) {
    defServices.forEach(s => {
      if (s && s !== 'none' && s !== 'disabled' && !discoveredMap.has(s)) {
        discoveredMap.set(s, {
          id: s,
          name: `📢 ${s}`,
          icon: "📢",
          type: "family_configured"
        });
      }
    });
  }

  const memberServices = appData?.settings?.notifications?.member_services || {};
  Object.values(memberServices).forEach(srv => {
    if (srv && srv !== 'none' && srv !== 'disabled' && !discoveredMap.has(srv)) {
      discoveredMap.set(srv, {
        id: srv,
        name: `📱 ${srv}`,
        icon: "📱",
        type: "configured"
      });
    }
  });

  const membersConfig = appData?.settings?.notifications?.members_config || {};
  Object.values(membersConfig).forEach(mCfg => {
    if (Array.isArray(mCfg.services)) {
      mCfg.services.forEach(srv => {
        if (srv && srv !== 'none' && srv !== 'disabled' && !discoveredMap.has(srv)) {
          discoveredMap.set(srv, {
            id: srv,
            name: `📱 ${srv}`,
            icon: "📱",
            type: "member_configured"
          });
        }
      });
    }
  });

  if (supervisorToken) {
    const friendlyNames = new Map();

    // 4. Scansione Entità Reali da /states per recuperare i Friendly Name
    try {
      const statesRes = await fetch(`${haBase}/states`, {
        headers: getHaHeaders(supervisorToken),
        signal: AbortSignal.timeout(3500)
      });
      if (statesRes.ok) {
        connectedToHa = true;
        const states = await statesRes.json();
        states.forEach(s => {
          if (s.entity_id && s.attributes?.friendly_name) {
            friendlyNames.set(s.entity_id, s.attributes.friendly_name);
          }
        });
      }
    } catch (e) {
      console.error("Error fetching notification states:", e);
    }

    // 5. Scansione Servizi Registrati sotto il dominio notify da /services (i servizi REALI che inviano notifiche)
    try {
      const resp = await fetch(`${haBase}/services`, {
        headers: getHaHeaders(supervisorToken),
        signal: AbortSignal.timeout(3500)
      });
      if (resp.ok) {
        connectedToHa = true;
        const domains = await resp.json();
        const notifyDomain = domains.find(d => d.domain === 'notify');
        if (notifyDomain && notifyDomain.services) {
          Object.entries(notifyDomain.services).forEach(([srvKey, srvInfo]) => {
            if (srvKey === 'send_message') return; // azione interna generica
            if (srvKey === 'persistent_notification' || srvKey === 'notify') return; // già aggiunti

            const fullId = `notify.${srvKey}`;

            if (srvKey.startsWith('mobile_app_')) {
              const slug = srvKey.replace(/^mobile_app_/, '');
              const friendly = friendlyNames.get(`notify.${slug}`) || 
                               friendlyNames.get(`device_tracker.${slug}`) || 
                               srvInfo?.name || 
                               slug.replace(/_/g, ' ');
              const cleanTitle = friendly.charAt(0).toUpperCase() + friendly.slice(1);
              discoveredMap.set(fullId, {
                id: fullId,
                name: `📱 ${cleanTitle} (${fullId})`,
                icon: "📱",
                category: "mobile",
                type: "mobile_app"
              });
            } else if (srvKey.startsWith('alexa_media_')) {
              const speakerName = srvKey.replace(/^alexa_media_/, '').replace(/_/g, ' ');
              const cleanName = speakerName.charAt(0).toUpperCase() + speakerName.slice(1);
              discoveredMap.set(fullId, {
                id: fullId,
                name: `🔊 ${cleanName} (Alexa)`,
                icon: "🔊",
                category: "alexa",
                type: "speaker"
              });
            } else if (srvKey.startsWith('telegram_')) {
              const tgFriendly = friendlyNames.get(fullId) || srvKey.replace(/_/g, ' ');
              discoveredMap.set(fullId, {
                id: fullId,
                name: `✈️ ${tgFriendly} (Telegram)`,
                icon: "✈️",
                category: "telegram",
                type: "telegram"
              });
            } else {
              const srvTitle = srvInfo?.name || srvKey.replace(/_/g, ' ');
              const cleanTitle = srvTitle.charAt(0).toUpperCase() + srvTitle.slice(1);
              discoveredMap.set(fullId, {
                id: fullId,
                name: `🔔 ${cleanTitle} (${fullId})`,
                icon: "🔔",
                category: "other",
                type: "service"
              });
            }
          });
        }
      }
    } catch (e) {
      console.error("Error discovering notify services:", e);
    }
  }

  const servicesList = Array.from(discoveredMap.values());

  res.json({
    connected_to_ha: connectedToHa,
    discovered_count: servicesList.length,
    services: servicesList,
    current_settings: appData?.settings?.notifications || {}
  });
});

// API: Diagnostica Connessione Home Assistant
app.get('/api/debug/ha', async (req, res) => {
  const token = getSupervisorToken();
  const haBase = getHomeAssistantBaseUrl();
  const envSuper = !!process.env.SUPERVISOR_TOKEN;
  const envHassio = !!process.env.HASSIO_TOKEN;
  let s6TokenFound = false;
  try {
    if (fs.existsSync('/run/s6/container_environment/SUPERVISOR_TOKEN') ||
        fs.existsSync('/var/run/s6/container_environment/SUPERVISOR_TOKEN') ||
        fs.existsSync('/run/s6-rc/container_environment/SUPERVISOR_TOKEN')) {
      s6TokenFound = true;
    }
  } catch (e) {}

  const debug = {
    has_token: !!token,
    token_preview: token ? `${token.substring(0, 6)}...${token.slice(-4)}` : null,
    sources: {
      env_SUPERVISOR_TOKEN: envSuper,
      env_HASSIO_TOKEN: envHassio,
      s6_container_env: s6TokenFound,
      custom_ha_token: !!appData?.settings?.notifications?.ha_token
    },
    ha_base_url: haBase,
    ha_states_ok: false,
    ha_services_ok: false,
    states_count: 0,
    notify_entities_found: [],
    notify_services_found: [],
    mobile_devices_found: [],
    errors: {}
  };

  if (token) {
    try {
      const statesRes = await fetch(`${haBase}/states`, { headers: getHaHeaders(token), signal: AbortSignal.timeout(3500) });
      debug.ha_states_ok = statesRes.ok;
      debug.states_status = statesRes.status;
      if (statesRes.ok) {
        const states = await statesRes.json();
        debug.states_count = states.length;
        debug.notify_entities_found = states
          .filter(s => s.entity_id && s.entity_id.startsWith('notify.'))
          .map(s => ({ id: s.entity_id, name: s.attributes?.friendly_name || s.entity_id }));
        debug.mobile_devices_found = states
          .filter(s => s.entity_id && (s.entity_id.startsWith('device_tracker.') || (s.entity_id.startsWith('sensor.') && s.entity_id.endsWith('_battery_level'))))
          .map(s => ({ id: s.entity_id, name: s.attributes?.friendly_name || s.entity_id }))
          .slice(0, 15);
      } else {
        debug.errors.states = await statesRes.text();
      }
    } catch (e) {
      debug.errors.states = e.message;
    }

    try {
      const srvRes = await fetch(`${haBase}/services`, { headers: getHaHeaders(token), signal: AbortSignal.timeout(3500) });
      debug.ha_services_ok = srvRes.ok;
      debug.services_status = srvRes.status;
      if (srvRes.ok) {
        const domains = await srvRes.json();
        const notifyDomain = domains.find(d => d.domain === 'notify');
        if (notifyDomain && notifyDomain.services) {
          debug.notify_services_found = Object.keys(notifyDomain.services).map(k => `notify.${k}`);
        }
      } else {
        debug.errors.services = await srvRes.text();
      }
    } catch (e) {
      debug.errors.services = e.message;
    }
  }

  const addonInfo = await getAddonSelfInfo();
  debug.addon_slug = addonInfo?.slug || null;
  debug.ingress_url = addonInfo?.ingress_url || null;
  debug.ingress_panel = addonInfo?.ingress_panel ?? null;
  const cfgClickUrl = appData?.settings?.notifications?.click_url;
  debug.resolved_click_target = (cfgClickUrl && cfgClickUrl !== 'auto')
    ? cfgClickUrl
    : (addonInfo?.slug ? `/${addonInfo.slug}` : "/lovelace");

  res.json(debug);
});

// API: Aggiungi Servizio / Entità Notifica Personalizzata
app.post('/api/notifications/custom_service', (req, res) => {
  const { service_id, name } = req.body;
  if (!service_id || !service_id.trim()) return res.status(400).json({ error: "Service ID required" });

  let sId = service_id.trim();
  if (!sId.includes('.')) sId = `notify.${sId}`;

  if (!appData.settings) appData.settings = {};
  if (!appData.settings.notifications) appData.settings.notifications = {};
  if (!Array.isArray(appData.settings.notifications.custom_services)) {
    appData.settings.notifications.custom_services = [];
  }

  const existingIdx = appData.settings.notifications.custom_services.findIndex(s => s.id === sId);
  const sName = (name && name.trim()) ? name.trim() : `📱 ${sId}`;

  if (existingIdx >= 0) {
    appData.settings.notifications.custom_services[existingIdx].name = sName;
  } else {
    appData.settings.notifications.custom_services.push({ id: sId, name: sName });
  }

  saveData(appData);
  res.json({ status: "ok", custom_services: appData.settings.notifications.custom_services });
});

// API: Salvataggio Impostazioni Notifiche
app.post('/api/notifications/settings', (req, res) => {
  const newSettings = req.body;
  if (!appData.settings) appData.settings = {};
  if (!appData.settings.notifications) appData.settings.notifications = {};

  const existing = appData.settings.notifications;

  appData.settings.notifications = {
    ...existing,
    ...newSettings,
    click_url: (newSettings.click_url && newSettings.click_url.trim()) ? newSettings.click_url.trim() : (existing.click_url || "auto"),
    channels: {
      ...existing.channels,
      ...(newSettings.channels || {})
    },
    members_config: {
      ...existing.members_config,
      ...(newSettings.members_config || {})
    },
    member_services: {
      ...existing.member_services,
      ...(newSettings.member_services || {})
    },
    default_services: Array.isArray(newSettings.default_services) 
      ? newSettings.default_services 
      : (existing.default_services || [])
  };

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "saved", notifications: appData.settings.notifications });
});

// API: Invio Notifica di Test Immediata (Supporta: family, member, o singolo servizio, e 12 eventi)
app.post('/api/notifications/test', async (req, res) => {
  const { service, target_type, member_id, channel_type, test_type, member_name, title, message } = req.body;

  let targetServices = [];
  if (target_type === 'family') {
    targetServices = getFamilyNotificationServices();
  } else if (target_type === 'member' && member_id) {
    targetServices = getMemberNotificationServices(member_id);
  } else if (service) {
    targetServices = Array.isArray(service) ? service : [service];
  } else {
    targetServices = getFamilyNotificationServices();
  }

  let finalTitle = title;
  let finalMessage = message;
  let finalChannel = channel_type || "urgent";
  const mName = member_name || Object.values(appData.members || {})[0]?.name || "Filippo";
  const targetMemberId = (target_type === 'member' && member_id) ? member_id : 'all';
  const firstPendingTask = (appData.single_tasks || []).find(t => t.status !== 'completed');
  let deepLink = { type: 'home' };

  if (test_type === 'evening_recap') {
    finalTitle = finalTitle || `🌙 ChoreQuest: Riepilogo Serale (${mName})`;
    finalMessage = finalMessage || `Ciao ${mName}!\n\n✨ Oggi: +45 pt (3 completate)\n  • Bucato & Stendipanni (+20pt)\n  • Svuotare Lavastoviglie (+15pt)\n  • Spazzatura (+10pt)\n\n🏆 Classifica: 120 pt (🥇 1° posto, +25 pt di vantaggio)\n\n⚠️ Faccende scadute (2):\n  • Pulizia filtro cappa (scaduta da 3 giorni, +20pt)\n  • Pulizia forno (scaduta da 1 giorno, +35pt)\n\n📌 Promemoria persistenti in sospeso (1):\n  • Prenotare visita medica (entro 8gg, +15pt)\n\n📅 Domani (1 in programma):\n  • Cambio lenzuola (+25pt)\n\n💪 Domani è un ottimo giorno per recuperare i punti!`;
    finalChannel = "reminders";
    deepLink = { type: 'overdue', label: 'Faccende Scadute' };
  } else if (test_type === 'morning_reminder') {
    finalTitle = finalTitle || `🌅 ChoreQuest: Buongiorno ${mName}!`;
    finalMessage = finalMessage || `Ciao ${mName}, ecco le tue attività in programma per oggi:\n• Lavatrice (Oggi, +5pt)\n• Cambio lenzuola (Oggi, +25pt)\n\n📌 Promemoria persistenti in sospeso:\n• Prenotare visita medica (entro 8gg, +15pt)`;
    finalChannel = "reminders";
    deepLink = { type: 'due_today', label: 'Attività di Oggi' };
  } else if (test_type === 'daily_focus') {
    const focusItem = getOrSelectDailyFocus();
    finalTitle = finalTitle || `🌟 ChoreQuest: Oggi è la Giornata del ${focusItem?.name || 'Salotto'}!`;
    finalMessage = finalMessage || `Stimolo del giorno per tutta la famiglia:\n🧹 ${focusItem?.name || 'Salotto'} (+${focusItem?.points || 10} pt Focus)\n💡 ${focusItem?.description || 'Dedica 5 minuti a questo spazio'}\nApri la tua scheda per registrarla e scalare la classifica Focus! 🏆`;
    finalChannel = "reminders";
    deepLink = { type: 'daily_focus', member_id: member_id || Object.keys(appData.members || {})[0] || '', label: 'Giornata del...' };
  } else if (test_type === 'urgent_alerts' || test_type === 'urgent') {
    finalTitle = finalTitle || `🚨 ChoreQuest: 2 Faccende Scadute!`;
    finalMessage = finalMessage || `Attenzione ${mName}: ci sono 2 attività scadute in attesa:\n• Pulizia profonda bagno (scaduta da 1gg, +35pt)\n• Aspirapolvere (scaduta da 2gg, +30pt)`;
    finalChannel = "urgent";
    deepLink = { type: 'overdue', label: 'Faccende Scadute' };
  } else if (test_type === 'task_due_soon') {
    finalTitle = finalTitle || `⏰ ChoreQuest: Scadenza Imminente!`;
    finalMessage = finalMessage || `Promemoria per ${mName}: "Aspirapolvere salotto" scade tra 2 ore (+15 pt)! Completala per mantenere il bonus puntualità. ⏳`;
    finalChannel = "reminders";
    deepLink = { type: 'due_today', label: 'In Scadenza' };
  } else if (test_type === 'task_assigned') {
    finalTitle = finalTitle || `📋 ChoreQuest: Nuovo Compito Assegnato`;
    finalMessage = finalMessage || `Ciao ${mName}! Ti è stato assegnato un nuovo compito:\n🧹 "Riordinare scrivania e libri"\nValore: +20 pt • Scadenza: Domani sera`;
    finalChannel = "general";
    deepLink = firstPendingTask ? { type: 'single_task', id: firstPendingTask.id, label: firstPendingTask.title } : { type: 'pending_tasks', label: 'Task in Sospeso' };
  } else if (test_type === 'family_task_created') {
    finalTitle = finalTitle || `👥 ChoreQuest: Nuova Attività Famiglia!`;
    finalMessage = finalMessage || `Nuova attività disponibile per tutti:\n🛒 "Spesa settimanale al supermercato" (+50 pt)!\nChi la completa per primo conquista i punti!`;
    finalChannel = "general";
    deepLink = firstPendingTask ? { type: 'single_task', id: firstPendingTask.id, label: firstPendingTask.title } : { type: 'pending_tasks', label: 'Task Famiglia' };
  } else if (test_type === 'task_approved') {
    finalTitle = finalTitle || `🌟 ChoreQuest: Task Approvato (+25 pt)!`;
    finalMessage = finalMessage || `Bravissimo ${mName}! 🎉 Il compito "Svuotare lavastoviglie" è stato approvato da Filippo. Punti accreditati sul tuo profilo!`;
    finalChannel = "general";
    deepLink = { type: 'leaderboard', label: 'Classifica' };
  } else if (test_type === 'task_rejected') {
    finalTitle = finalTitle || `❌ ChoreQuest: Task da Revisionare`;
    finalMessage = finalMessage || `Attenzione ${mName}: il compito "Spolverare mensole" richiede un'ulteriore passata prima della convalida. 🧽`;
    finalChannel = "urgent";
    deepLink = { type: 'pending_tasks', label: 'Task in Sospeso' };
  } else if (test_type === 'reward_claimed') {
    finalTitle = finalTitle || `🎁 ChoreQuest: Premio Riscattato!`;
    finalMessage = finalMessage || `Fantastico ${mName}! 🍿 Hai riscattato il premio "Serata Cinema & Popcorn" scalando 150 pt!`;
    finalChannel = "general";
    deepLink = { type: 'leaderboard', label: 'Classifica' };
  } else if (test_type === 'weekly_winner') {
    finalTitle = finalTitle || `🏆 ChoreQuest: Campione della Settimana!`;
    finalMessage = finalMessage || `Squillino le trombe! 🎺 La settimana si è conclusa e ${mName} vince la coppa d'oro con ben 245 pt! Congratulazioni a tutta la famiglia!`;
    finalChannel = "general";
    deepLink = { type: 'leaderboard', label: 'Classifica' };
  } else if (test_type === 'leaderboard_overtake') {
    finalTitle = finalTitle || `🥇 ChoreQuest: Cambio in Classifica!`;
    finalMessage = finalMessage || `Attenzione ${mName}! ⚡ Giulia ti ha appena superato al 1° posto per soli 5 punti! Completa un compito per riprendere la testa! 🚀`;
    finalChannel = "general";
    deepLink = { type: 'leaderboard', label: 'Classifica' };
  } else if (test_type === 'level_up') {
    finalTitle = finalTitle || `🎖️ ChoreQuest: Level Up Sbloccato!`;
    finalMessage = finalMessage || `Livello 5 Raggiunto! 🚀 ${mName} ha sbloccato il nuovo titolo "Maestro della Casa" e il badge d'oro!`;
    finalChannel = "general";
    deepLink = { type: 'leaderboard', label: 'Classifica' };
  } else {
    finalTitle = finalTitle || "ChoreQuest: Test Notifiche";
    finalMessage = finalMessage || "Questo è un messaggio di test da ChoreQuest! Canale configurato correttamente con priorità alta. 🏆";
    finalChannel = channel_type || "urgent";
    deepLink = { type: 'home' };
  }

  const result = await sendHomeAssistantNotification({
    service: targetServices,
    targetMemberId,
    title: finalTitle,
    message: finalMessage,
    channelType: finalChannel,
    deepLink,
    extraData: { tag: `chorequest_test_${Date.now()}` }
  });
  res.json({ ...result, tested_services: targetServices, test_type, channel: finalChannel, deep_link: deepLink });
});

// API: Stats & Data
app.get('/api/stats', (req, res) => {
  const statsData = calculateStats();
  res.json(statsData);
});

// API: Backup Download
app.get('/api/backup', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  res.setHeader('Content-Disposition', `attachment; filename="chorequest_backup_${dateStr}.json"`);
  res.send(JSON.stringify(appData, null, 2));
});

// API: Restore Backup
app.post('/api/restore', (req, res) => {
  const backupData = req.body;
  if (!backupData || !backupData.members) {
    return res.status(400).json({ error: "Backup file non valido o corrotto" });
  }

  appData = backupData;
  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "restored", message: "Database ripristinato con successo!" });
});

// API: Reset to Defaults
app.post('/api/admin/reset_defaults', (req, res) => {
  const todayIso = new Date().toISOString().split('T')[0];
  appData.categories = getDefaultCategories();
  appData.spontaneous_tasks = getDefaultSpontaneousTasks();
  appData.routine_tasks = getDefaultRoutineTasks(todayIso);
  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "reset", message: "Attività e categorie ripristinate secondo configurazione predefinita!" });
});

// API: Categories Management (CRUD & Order Move Up/Down)
app.post('/api/categories', (req, res) => {
  const { id, name, icon = "mdi:folder" } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name required" });

  const trimmedName = name.trim();
  const catId = id || `cat_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;

  if (!appData.categories) appData.categories = [];
  const idx = appData.categories.findIndex(c => c.id === catId || c.name.toLowerCase() === trimmedName.toLowerCase());

  if (idx >= 0) {
    appData.categories[idx].name = trimmedName;
    appData.categories[idx].icon = icon;
  } else {
    const nextOrder = appData.categories.length + 1;
    appData.categories.push({
      id: catId,
      name: trimmedName,
      icon,
      order: nextOrder
    });
  }

  saveData(appData);
  res.json({ status: "saved", categories: appData.categories });
});

// Move category order Up or Down
app.post('/api/categories/reorder', (req, res) => {
  const { id, direction } = req.body; // direction: 'up' or 'down'
  if (!appData.categories) appData.categories = [];

  appData.categories.sort((a, b) => (a.order || 0) - (b.order || 0));
  const idx = appData.categories.findIndex(c => c.id === id);

  if (idx >= 0) {
    if (direction === 'up' && idx > 0) {
      const temp = appData.categories[idx];
      appData.categories[idx] = appData.categories[idx - 1];
      appData.categories[idx - 1] = temp;
    } else if (direction === 'down' && idx < appData.categories.length - 1) {
      const temp = appData.categories[idx];
      appData.categories[idx] = appData.categories[idx + 1];
      appData.categories[idx + 1] = temp;
    }
    // Reindex 1 to N
    appData.categories.forEach((c, i) => { c.order = i + 1; });
    saveData(appData);
  }

  res.json({ status: "reordered", categories: appData.categories });
});

app.post('/api/categories/delete', (req, res) => {
  const { id } = req.body;
  if (id) {
    appData.categories = (appData.categories || []).filter(c => c.id !== id);
    appData.categories.forEach((c, i) => { c.order = i + 1; });
    saveData(appData);
  }
  res.json({ status: "deleted" });
});

// API: Log Task (with support for custom execution date and notes)
app.post('/api/log', (req, res) => {
  const { 
    member, 
    members, 
    task_name, 
    points = 10, 
    task_type = "spontaneous", 
    category = "Generale", 
    priority = "medium", 
    is_personal = false, 
    created_by = "Utente", 
    execution_date, 
    is_partial = false, 
    partial_pct = 100, 
    partial_note = "", 
    update_routine_schedule = true 
  } = req.body;
  
  const targetMembers = Array.isArray(members) && members.length > 0 ? members : (member ? [member] : []);
  if (targetMembers.length === 0 || !task_name) return res.status(400).json({ error: "Missing parameters" });

  const totalPoints = is_personal ? 0 : (parseInt(points) || 0);
  const dividedPoints = is_personal ? 0 : Math.max(1, Math.round(totalPoints / targetMembers.length));

  const nowIso = new Date().toISOString();
  const effectiveExecDate = execution_date ? new Date(execution_date).toISOString() : nowIso;
  const createdLogs = [];

  targetMembers.forEach(mName => {
    let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === mName.toLowerCase());
    if (!memberObj) {
      const mId = `m_${Date.now()}`;
      memberObj = { id: mId, name: mName, icon: "👤", color: "#6366f1" };
      appData.members[mId] = memberObj;
    }

    const logId = `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
    const newLog = {
      id: logId,
      member_id: memberObj.id,
      member_name: memberObj.name,
      task_name,
      task_type,
      category: category || "Generale",
      priority: priority || "medium",
      created_by: created_by || "Utente",
      task_created_at: nowIso,
      is_personal: !!is_personal,
      is_partial: !!is_partial,
      partial_pct: is_partial ? (parseInt(partial_pct) || 50) : null,
      partial_note: is_partial ? (partial_note || "") : null,
      points: dividedPoints,
      edit_history: [],
      created_at: effectiveExecDate
    };
    appData.logs.push(newLog);
    createdLogs.push(newLog);
  });

  if (task_type === 'routine' && update_routine_schedule !== false) {
    const rout = appData.routine_tasks.find(r => r.name.toLowerCase() === task_name.toLowerCase() || r.id === task_name);
    if (rout) {
      rout.last_completed_at = effectiveExecDate;
      rout.last_completed_by = targetMembers.join(', ');
      rout.postponed_due_date = null; // Clear any postponement when completed
    }
  }

  if (task_type === 'single_task' || req.body.task_id) {
    const sId = req.body.task_id;
    let sTask = null;
    if (sId) {
      sTask = (appData.single_tasks || []).find(t => t.id === sId && t.status === 'pending');
    }
    if (!sTask) {
      sTask = (appData.single_tasks || []).find(t => t.title.toLowerCase() === task_name.toLowerCase() && t.status === 'pending');
    }
    if (sTask) {
      sTask.status = 'completed';
      sTask.completed_at = effectiveExecDate;
      sTask.completed_by = targetMembers.join(', ');
    }
  }

  saveData(appData);
  syncToHomeAssistant();
  res.status(201).json(createdLogs);
});

// API: Update Log Entry with Audit Trail & Accurate Timestamp Comparison
app.post('/api/logs/update', (req, res) => {
  const { id, task_name, points, created_at, member_name, note = "", edited_by = "Famiglia" } = req.body;
  if (!id) return res.status(400).json({ error: "ID required" });

  const log = (appData.logs || []).find(l => l.id === id);
  if (!log) return res.status(404).json({ error: "Log not found" });

  if (!log.edit_history) log.edit_history = [];

  const detailedChanges = [];
  const textChanges = [];

  if (task_name && task_name.trim() !== log.task_name) {
    detailedChanges.push({ type: 'task_name', old_val: log.task_name, new_val: task_name.trim() });
    textChanges.push(`Attività: "${log.task_name}" ➔ "${task_name.trim()}"`);
    log.task_name = task_name.trim();
  }
  if (points !== undefined && parseInt(points) !== parseInt(log.points)) {
    detailedChanges.push({ type: 'points', old_val: log.points, new_val: parseInt(points) || 0 });
    textChanges.push(`Punti: ${log.points}pt ➔ ${parseInt(points) || 0}pt`);
    log.points = parseInt(points) || 0;
  }
  if (created_at) {
    const newTime = new Date(created_at).getTime();
    const oldTime = new Date(log.created_at).getTime();
    // Only register change if difference is greater than 60 seconds
    if (!isNaN(newTime) && Math.abs(newTime - oldTime) > 60000) {
      detailedChanges.push({ type: 'date', old_val: log.created_at, new_val: new Date(created_at).toISOString() });
      textChanges.push(`Data esecuzione modificata`);
      log.created_at = new Date(created_at).toISOString();
    }
  }
  if (member_name && member_name !== log.member_name) {
    detailedChanges.push({ type: 'member_name', old_val: log.member_name, new_val: member_name });
    textChanges.push(`Esecutore: ${log.member_name} ➔ ${member_name}`);
    log.member_name = member_name;
    const mObj = Object.values(appData.members).find(m => m.name.toLowerCase() === member_name.toLowerCase());
    if (mObj) log.member_id = mObj.id;
  }

  if (detailedChanges.length > 0 || note.trim()) {
    log.edit_history.push({
      edited_at: new Date().toISOString(),
      edited_by: edited_by || "Famiglia",
      note: note.trim() || "Modifica dati attività",
      changes: detailedChanges,
      changes_summary: textChanges.join(', ') || "Aggiunta nota"
    });
  }

  // If this log is a routine, recalculate the routine's latest execution date & assignee
  if (log.task_type === 'routine') {
    const rout = (appData.routine_tasks || []).find(r => r.name.toLowerCase() === log.task_name.toLowerCase() || r.id === log.task_name);
    if (rout) {
      const routineLogs = (appData.logs || []).filter(l => l.task_type === 'routine' && (l.task_name.toLowerCase() === rout.name.toLowerCase() || l.task_name === rout.id));
      if (routineLogs.length > 0) {
        routineLogs.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        rout.last_completed_at = routineLogs[0].created_at;
        rout.last_completed_by = routineLogs[0].member_name;
      }
    }
  }

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "updated", log });
});

// API: Delete Log Entry (Undo) & Restore Routine Previous Due Date
app.post('/api/logs/delete', (req, res) => {
  const { id } = req.body;
  if (id) {
    const logToDelete = (appData.logs || []).find(l => l.id === id);
    if (logToDelete) {
      appData.logs = appData.logs.filter(l => l.id !== id);

      if (logToDelete.task_type === 'routine') {
        const rout = (appData.routine_tasks || []).find(r => r.name.toLowerCase() === logToDelete.task_name.toLowerCase() || r.id === logToDelete.task_name);
        if (rout) {
          // Look for previous completion of this routine in remaining logs
          const prevLog = [...appData.logs].reverse().find(l => l.task_type === 'routine' && (l.task_name.toLowerCase() === rout.name.toLowerCase() || l.task_name === rout.id));
          if (prevLog) {
            rout.last_completed_at = prevLog.created_at;
            rout.last_completed_by = prevLog.member_name;
          } else {
            rout.last_completed_at = null;
            rout.last_completed_by = null;
          }
        }
      }

      saveData(appData);
      syncToHomeAssistant();
    }
  }
  res.json({ status: "deleted" });
});

// ==================== DAILY FOCUS API ROUTES ====================

// API: Get Daily Focus state, completions, leaderboard and items
app.get('/api/daily_focus', (req, res) => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const focusStats = calculateDailyFocusStats(todayStr, now);
  res.json({
    status: "ok",
    ...focusStats,
    items: appData.daily_focus_items || []
  });
});

// API: Complete or Undo Daily Focus for a member
app.post('/api/daily_focus/complete', (req, res) => {
  const { member_id, member_name, undo = false } = req.body;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  let memberObj = null;
  if (member_id && appData.members[member_id]) {
    memberObj = appData.members[member_id];
  } else if (member_name) {
    memberObj = Object.values(appData.members || {}).find(m => m.name.toLowerCase() === member_name.toLowerCase());
  }

  if (!memberObj) {
    return res.status(404).json({ error: "Membro non trovato" });
  }

  const currentItem = getOrSelectDailyFocus();
  if (!currentItem) {
    return res.status(400).json({ error: "Nessuna attività del giorno disponibile" });
  }

  if (!appData.logs) appData.logs = [];

  if (undo) {
    // Rimuovi completamento di oggi per questo membro
    const existingIndex = appData.logs.findIndex(l => 
      l.task_type === 'daily_focus' && 
      (l.created_at || '').startsWith(todayStr) && 
      (l.member_id === memberObj.id || l.member_name?.toLowerCase() === memberObj.name.toLowerCase())
    );
    if (existingIndex >= 0) {
      appData.logs.splice(existingIndex, 1);
      saveData(appData);
      syncToHomeAssistant();
    }
    const focusStats = calculateDailyFocusStats(todayStr, now);
    return res.json({ status: "undone", ...focusStats });
  }

  // Verifica se già completato oggi
  const alreadyDone = appData.logs.some(l => 
    l.task_type === 'daily_focus' && 
    (l.created_at || '').startsWith(todayStr) && 
    (l.member_id === memberObj.id || l.member_name?.toLowerCase() === memberObj.name.toLowerCase())
  );

  if (alreadyDone) {
    const focusStats = calculateDailyFocusStats(todayStr, now);
    return res.json({ status: "already_completed", ...focusStats });
  }

  const logId = `log_df_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
  const points = parseInt(currentItem.points) || 10;
  const newLog = {
    id: logId,
    member_id: memberObj.id,
    member_name: memberObj.name,
    task_name: `Giornata del ${currentItem.name}`,
    task_type: 'daily_focus',
    category: 'Casa',
    priority: 'medium',
    created_by: memberObj.name,
    task_created_at: now.toISOString(),
    is_personal: false,
    points: points,
    created_at: now.toISOString(),
    edit_history: []
  };

  appData.logs.push(newLog);
  saveData(appData);
  syncToHomeAssistant();

  const focusStats = calculateDailyFocusStats(todayStr, now);
  res.json({ status: "completed", log: newLog, ...focusStats });
});

// API: Manual Reroll of Daily Focus for Today
app.post('/api/daily_focus/reroll', (req, res) => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const newItem = getOrSelectDailyFocus(true);
  saveData(appData);
  syncToHomeAssistant();

  const focusStats = calculateDailyFocusStats(todayStr, now);
  res.json({ status: "rerolled", item: newItem, ...focusStats });
});

// API: Create or Update Daily Focus Item (Room/Activity)
app.post('/api/daily_focus/items', (req, res) => {
  const { id, name, icon = "mdi:home", description = "", points = 10, enabled = true } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: "Il nome dell'attività/stanza è obbligatorio" });
  }

  if (!appData.daily_focus_items) {
    appData.daily_focus_items = getDefaultDailyFocusItems();
  }

  const itemId = id || `df_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
  const idx = appData.daily_focus_items.findIndex(it => it.id === itemId);

  const itemObj = {
    id: itemId,
    name: name.trim(),
    icon: icon.trim() || "mdi:home",
    description: (description || "").trim(),
    points: parseInt(points) || 10,
    enabled: enabled !== false
  };

  if (idx >= 0) {
    appData.daily_focus_items[idx] = itemObj;
  } else {
    appData.daily_focus_items.push(itemObj);
  }

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "saved", item: itemObj, items: appData.daily_focus_items });
});

// API: Delete Daily Focus Item
app.post('/api/daily_focus/items/delete', (req, res) => {
  const { id } = req.body;
  if (!id) return res.status(400).json({ error: "ID richiesto" });

  if (!appData.daily_focus_items) {
    appData.daily_focus_items = getDefaultDailyFocusItems();
  }

  appData.daily_focus_items = appData.daily_focus_items.filter(it => it.id !== id);
  if (appData.daily_focus_state && appData.daily_focus_state.item_id === id) {
    // Se era l'elemento corrente, riesegui selezione
    getOrSelectDailyFocus(true);
  }

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "deleted", items: appData.daily_focus_items });
});

// API: Reset Daily Focus items to defaults
app.post('/api/daily_focus/reset_defaults', (req, res) => {
  appData.daily_focus_items = getDefaultDailyFocusItems();
  appData.daily_focus_state = { date: null, item_id: null, yesterday_item_id: null, last_reroll_at: null };
  const current = getOrSelectDailyFocus();
  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "reset", current, items: appData.daily_focus_items });
});

// API: Single Task Create (with priority, category, due_mode & notification policy)
app.post('/api/single_tasks', (req, res) => {
  const { 
    title, 
    assigned_to = ["all"], 
    points = 0, 
    due_date, 
    due_mode,
    category = "Varie", 
    priority = "medium", 
    created_by = "Famiglia", 
    notification_policy = "scadenza" 
  } = req.body;

  if (!title || !title.trim()) return res.status(400).json({ error: "Title required" });

  const assignedList = Array.isArray(assigned_to) ? assigned_to : [assigned_to];
  const nowIso = new Date().toISOString();
  const effectivePolicy = notification_policy || "scadenza";
  const effectiveDueMode = due_mode || (effectivePolicy === 'persistente' ? 'by_date' : 'on_date');

  const newTask = {
    id: `st_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
    title: title.trim(),
    assigned_to: assignedList.length > 0 ? assignedList : ["all"],
    points: parseInt(points) || 0,
    due_date: due_date || nowIso.split('T')[0],
    due_mode: effectiveDueMode,
    category: category || "Varie",
    priority: priority || "medium",
    created_by: created_by || "Famiglia",
    notification_policy: effectivePolicy,
    status: 'pending',
    notes: [],
    created_at: nowIso
  };

  if (!appData.single_tasks) appData.single_tasks = [];
  appData.single_tasks.push(newTask);

  saveData(appData);
  syncToHomeAssistant();

  // Instant notification on new task assignment (con Deep Link diretto al task!)
  const notifCfg = appData.settings?.notifications;
  const dueLabel = effectiveDueMode === 'by_date' ? `Entro il ${newTask.due_date}` : `Il ${newTask.due_date}`;
  const taskDeepLink = { type: 'single_task', id: newTask.id, label: newTask.title };

  if (notifCfg && notifCfg.enabled && notifCfg.notify_on_task_assigned && effectivePolicy !== 'nulla') {
    const isSharedAll = assignedList.includes('all') || assignedList.includes('Tutti') || assignedList.includes('Tutta la Famiglia');
    if (isSharedAll) {
      const familyServices = getFamilyNotificationServices();
      sendHomeAssistantNotification({
        service: familyServices,
        targetMemberId: 'all',
        title: `📋 Nuovo Task Famiglia: ${newTask.title}`,
        message: `Assegnato a tutta la famiglia da ${newTask.created_by}. Scadenza: ${dueLabel}. Punti in palio: +${newTask.points}pt!`,
        channelType: 'general',
        deepLink: taskDeepLink
      }).catch(e => console.error("Error sending task notification:", e));
    } else {
      assignedList.forEach(mName => {
        const mObj = Object.values(appData.members || {}).find(m => m.name.toLowerCase() === mName.toLowerCase());
        const mCfg = (mObj && notifCfg.members_config?.[mObj.id]) ? notifCfg.members_config[mObj.id] : null;
        if (mCfg && (mCfg.enabled === false || mCfg.task_assigned === false)) return;
        const targetServices = mObj ? getMemberNotificationServices(mObj.id) : getFamilyNotificationServices();
        sendHomeAssistantNotification({
          service: targetServices || [],
          targetMemberId: mObj ? mObj.id : 'all',
          title: `📋 Nuovo Task Assegnato: ${newTask.title}`,
          message: `Ciao ${mName}, ti è stato assegnato un nuovo task da ${newTask.created_by}. Scadenza: ${dueLabel}. Punti: +${newTask.points}pt!`,
          channelType: 'general',
          deepLink: taskDeepLink
        }).catch(e => console.error("Error sending task notification:", e));
      });
    }
  }

  res.status(201).json(newTask);
});

// API: Add Note & Update Date / Notification Policy on Single Task
app.post('/api/single_tasks/note', (req, res) => {
  const { id, note_text, new_due_date, notification_policy, due_mode, author = "Famiglia" } = req.body;
  const task = (appData.single_tasks || []).find(t => t.id === id);

  if (!task) return res.status(404).json({ error: "Task not found" });

  const nowIso = new Date().toISOString();
  if (!task.notes) task.notes = [];

  let historyNoteDetails = [];

  if (note_text && note_text.trim()) {
    const newNote = {
      id: `n_${Date.now()}_${Math.random().toString(36).substr(2, 3)}`,
      text: note_text.trim(),
      author: author || "Famiglia",
      created_at: nowIso
    };
    task.notes.push(newNote);
    historyNoteDetails.push(`Nota: "${note_text.trim()}"`);
  }

  if (new_due_date && new_due_date !== task.due_date) {
    const oldDate = task.due_date;
    task.due_date = new_due_date;
    historyNoteDetails.push(`Spostata data da ${oldDate} a ${new_due_date}`);
  }

  if (notification_policy && notification_policy !== task.notification_policy) {
    task.notification_policy = notification_policy;
    historyNoteDetails.push(`Notifiche: ${notification_policy}`);
  }

  if (due_mode && due_mode !== task.due_mode) {
    task.due_mode = due_mode;
  }

  if (historyNoteDetails.length > 0) {
    let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === (author || '').toLowerCase());
    const mId = memberObj ? memberObj.id : Object.keys(appData.members)[0] || 'm_1';
    const mName = memberObj ? memberObj.name : (author || 'Famiglia');

    appData.logs.push({
      id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      member_id: mId,
      member_name: mName,
      task_name: `📝 ${task.title} - ${historyNoteDetails.join(' • ')}`,
      task_type: 'task_note',
      category: task.category || "Varie",
      created_by: mName,
      task_created_at: nowIso,
      is_personal: true,
      points: 0,
      edit_history: [],
      created_at: nowIso
    });
  }

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "saved", task });
});

// API: Single Task Split (Split subtask awards 0 pt, full points remain on the parent task)
app.post('/api/single_tasks/split', (req, res) => {
  const { 
    id, 
    completed_title, 
    completed_by = "Famiglia", 
    remaining_title, 
    author = "Famiglia"
  } = req.body;

  const task = (appData.single_tasks || []).find(t => t.id === id && t.status === 'pending');
  if (!task) return res.status(404).json({ error: "Task non trovato" });

  const nowIso = new Date().toISOString();
  const workerList = Array.isArray(completed_by) ? completed_by : [completed_by || 'Famiglia'];

  // 1. Log the completed sub-part with 0 points (points will be awarded when the parent task finishes)
  workerList.forEach(wName => {
    let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === wName.toLowerCase());
    if (!memberObj) {
      memberObj = Object.values(appData.members)[0];
    }
    if (memberObj) {
      appData.logs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        member_id: memberObj.id,
        member_name: memberObj.name,
        task_name: completed_title || `${task.title} (completata parte)`,
        task_type: 'single_task',
        category: task.category || "Varie",
        created_by: task.created_by || "Famiglia",
        task_created_at: task.created_at || nowIso,
        is_personal: true,
        is_partial: true,
        partial_pct: null,
        partial_note: `Splittato da: "${task.title}". Rimane da fare: "${remaining_title}" (I punti matureranno al completamento)`,
        points: 0,
        edit_history: [],
        created_at: nowIso
      });
    }
  });

  // 2. Update remaining task in pending list (PRESERVES the full original points of the task)
  const oldTitle = task.title;
  task.title = remaining_title || `${oldTitle} (rimanente)`;
  if (!task.notes) task.notes = [];
  task.notes.push({
    id: `n_${Date.now()}_${Math.random().toString(36).substr(2, 3)}`,
    text: `✂️ Task splittato: "${completed_title}" eseguito da ${workerList.join(', ')}. Rimane da fare: "${task.title}".`,
    author: author || "Famiglia",
    created_at: nowIso
  });

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "split_success", task });
});

// API: Single Task Complete (awards full points)
app.post('/api/single_tasks/complete', (req, res) => {
  const { id, completed_by, members, created_by, execution_date } = req.body;
  const task = (appData.single_tasks || []).find(t => t.id === id && t.status === 'pending');
  if (task) {
    const nowIso = new Date().toISOString();
    const effectiveExecDate = execution_date ? new Date(execution_date).toISOString() : nowIso;
    task.status = 'completed';
    task.completed_at = effectiveExecDate;

    const workerList = Array.isArray(members) && members.length > 0 
      ? members 
      : (Array.isArray(completed_by) ? completed_by : [completed_by || 'Famiglia']);

    task.completed_by = workerList.join(', ');

    let totalPts = task.points || 0;
    const dividedPts = totalPts > 0 ? Math.max(1, Math.round(totalPts / workerList.length)) : 0;

    workerList.forEach(wName => {
      let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === wName.toLowerCase());
      if (!memberObj) {
        const mId = `m_${Date.now()}`;
        memberObj = { id: mId, name: wName, icon: "👤", color: "#6366f1" };
        appData.members[mId] = memberObj;
      }
      appData.logs.push({
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        member_id: memberObj.id,
        member_name: memberObj.name,
        task_name: task.title,
        task_type: 'single_task',
        category: task.category || "Varie",
        created_by: created_by || task.created_by || "Famiglia",
        task_created_at: task.created_at || nowIso,
        is_personal: totalPts === 0,
        is_partial: false,
        points: dividedPts,
        edit_history: [],
        created_at: effectiveExecDate
      });
    });

    saveData(appData);
    syncToHomeAssistant();
    return res.json({ status: "completed", task });
  }
  res.status(404).json({ error: "Task not found or already completed" });
});

// API: Single Task Delete with confirmation & audit log
app.post('/api/single_tasks/delete', (req, res) => {
  const { id, author = "Famiglia" } = req.body;
  const task = (appData.single_tasks || []).find(t => t.id === id);

  if (task) {
    const nowIso = new Date().toISOString();
    appData.single_tasks = appData.single_tasks.filter(t => t.id !== id);

    let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === (author || '').toLowerCase());
    const mId = memberObj ? memberObj.id : Object.keys(appData.members)[0] || 'm_1';
    const mName = memberObj ? memberObj.name : (author || 'Famiglia');

    appData.logs.push({
      id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      member_id: mId,
      member_name: mName,
      task_name: `🗑️ Eliminato task singolo: "${task.title}"`,
      task_type: 'task_deleted',
      category: task.category || "Varie",
      created_by: mName,
      task_created_at: task.created_at || nowIso,
      is_personal: true,
      points: 0,
      edit_history: [],
      created_at: nowIso
    });

    saveData(appData);
    syncToHomeAssistant();
  }
  res.json({ status: "deleted" });
});

// API: Postpone Routine Due Date
app.post('/api/routine_tasks/postpone', (req, res) => {
  const { id, new_due_date, reason = "", author = "Famiglia" } = req.body;
  const rout = (appData.routine_tasks || []).find(r => r.id === id || r.name.toLowerCase() === (id || '').toLowerCase());

  if (!rout) return res.status(404).json({ error: "Routine non trovata" });

  const nowIso = new Date().toISOString();
  rout.postponed_due_date = new_due_date;

  let memberObj = Object.values(appData.members).find(m => m.name.toLowerCase() === (author || '').toLowerCase());
  const mId = memberObj ? memberObj.id : Object.keys(appData.members)[0] || 'm_1';
  const mName = memberObj ? memberObj.name : (author || 'Famiglia');

  appData.logs.push({
    id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
    member_id: mId,
    member_name: mName,
    task_name: `📅 Posticipata routine "${rout.name}" al ${new_due_date}${reason ? ' • Motivo: ' + reason : ''}`,
    task_type: 'task_note',
    category: rout.category || "Routine",
    created_by: mName,
    task_created_at: nowIso,
    is_personal: true,
    points: 0,
    edit_history: [],
    created_at: nowIso
  });

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "postponed", routine: rout });
});

// API: Save / Add Member
app.post('/api/members', (req, res) => {
  const { id, name, icon = "👤", color = "#6366f1" } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name required" });

  const trimmedName = name.trim();
  let mId = id;

  if (mId && appData.members[mId]) {
    appData.members[mId].name = trimmedName;
    appData.members[mId].icon = icon;
    appData.members[mId].color = color;
  } else {
    const existing = Object.values(appData.members).find(m => m.name.toLowerCase() === trimmedName.toLowerCase());
    if (existing) {
      existing.icon = icon;
      existing.color = color;
      mId = existing.id;
    } else {
      mId = `m_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
      appData.members[mId] = { id: mId, name: trimmedName, icon, color };
    }
  }

  saveData(appData);
  syncToHomeAssistant();
  res.status(200).json(appData.members[mId]);
});

// API: Delete Member
app.post('/api/members/delete', (req, res) => {
  const { id } = req.body;
  if (id && appData.members[id]) {
    delete appData.members[id];
    saveData(appData);
    syncToHomeAssistant();
  }
  res.json({ status: "deleted" });
});

// API: Save Spontaneous Task
app.post('/api/spontaneous_tasks', (req, res) => {
  const { id, name, points = 10, icon = "mdi:lightning-bolt", category = "Pulizia & Casa", priority = "medium", is_personal = false } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name required" });

  const trimmedName = name.trim();
  const tId = id || `s_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
  const idx = appData.spontaneous_tasks.findIndex(t => t.id === tId || t.name.toLowerCase() === trimmedName.toLowerCase());
  const item = {
    id: tId,
    name: trimmedName,
    points: is_personal ? 0 : (parseInt(points) || 10),
    icon,
    category: category || "Pulizia & Casa",
    priority: priority || "medium",
    is_personal: !!is_personal
  };

  if (idx >= 0) appData.spontaneous_tasks[idx] = item;
  else appData.spontaneous_tasks.push(item);

  saveData(appData);
  res.json({ status: "saved", item });
});

// API: Delete Spontaneous Task
app.post('/api/spontaneous_tasks/delete', (req, res) => {
  const { id } = req.body;
  appData.spontaneous_tasks = appData.spontaneous_tasks.filter(t => t.id !== id);
  saveData(appData);
  res.json({ status: "deleted" });
});

// API: Save Routine Task (with Days or Months frequency units, optional due_time & notification policy)
app.post('/api/routine_tasks', (req, res) => {
  const { 
    id, 
    name, 
    points = 20, 
    frequency_number, 
    frequency_unit = "days", 
    frequency_days, 
    warning_days = 1, 
    start_date, 
    due_time = null,
    schedule_type = "from_last", 
    icon = "mdi:calendar-sync", 
    category = "Routine", 
    priority = "medium", 
    is_personal = false, 
    assigned_member = "all",
    notification_policy = "scadenza"
  } = req.body;

  if (!name || !name.trim()) return res.status(400).json({ error: "Name required" });

  const trimmedName = name.trim();
  const tId = id || `r_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
  const idx = appData.routine_tasks.findIndex(t => t.id === tId || t.name.toLowerCase() === trimmedName.toLowerCase());
  
  const freqNum = parseInt(frequency_number || frequency_days) || (frequency_unit === 'months' ? 1 : 7);
  const approxDays = (frequency_unit === 'months') ? (freqNum * 30) : freqNum;

  // Normalizza orario se fornito (formato HH:MM)
  const cleanDueTime = (due_time && /^([01]\d|2[0-3]):[0-5]\d$/.test(due_time.trim())) ? due_time.trim() : null;

  const existingItem = idx >= 0 ? appData.routine_tasks[idx] : {};
  const item = {
    ...existingItem,
    id: tId,
    name: trimmedName,
    points: is_personal ? 0 : (parseInt(points) || 20),
    frequency_number: freqNum,
    frequency_unit: frequency_unit || "days",
    frequency_days: approxDays,
    warning_days: parseInt(warning_days) || 1,
    start_date: start_date || existingItem.start_date || new Date().toISOString().split('T')[0],
    due_time: cleanDueTime,
    schedule_type: schedule_type || "from_last",
    icon,
    category: category || "Routine",
    priority: priority || "medium",
    is_personal: !!is_personal,
    assigned_member: assigned_member || "all",
    notification_policy: notification_policy || existingItem.notification_policy || "scadenza"
  };

  if (idx >= 0) appData.routine_tasks[idx] = item;
  else appData.routine_tasks.push(item);

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "saved", item });
});

// API: Storico Esecuzioni di una Specifica Routine
app.get('/api/routine_tasks/history', (req, res) => {
  const { id, name } = req.query;
  const targetId = (id || '').trim().toLowerCase();
  const targetName = (name || '').trim().toLowerCase();

  if (!targetId && !targetName) {
    return res.status(400).json({ error: "id o name richiesti" });
  }

  const rout = (appData.routine_tasks || []).find(r => 
    (targetId && r.id.toLowerCase() === targetId) || 
    (targetName && r.name.toLowerCase() === targetName)
  );

  const routName = rout ? rout.name.toLowerCase() : targetName;
  const routId = rout ? rout.id.toLowerCase() : targetId;

  const historyLogs = (appData.logs || [])
    .filter(l => {
      if (l.task_type !== 'routine') return false;
      const tName = (l.task_name || '').toLowerCase();
      return (tName === routName || tName === routId);
    })
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

  res.json({
    routine: rout || { id: targetId, name: targetName },
    total_executions: historyLogs.length,
    history: historyLogs
  });
});

// API: Delete Routine Task
app.post('/api/routine_tasks/delete', (req, res) => {
  const { id } = req.body;
  appData.routine_tasks = appData.routine_tasks.filter(t => t.id !== id);
  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "deleted" });
});

// API: Save Settings
app.post('/api/settings', (req, res) => {
  const { leaderboard_period_mode, primary_score_display, theme_mode } = req.body;
  if (!appData.settings) appData.settings = {};
  if (leaderboard_period_mode) appData.settings.leaderboard_period_mode = leaderboard_period_mode;
  if (primary_score_display) appData.settings.primary_score_display = primary_score_display;
  if (theme_mode) appData.settings.theme_mode = theme_mode;

  saveData(appData);
  syncToHomeAssistant();
  res.json({ status: "saved", settings: appData.settings });
});

// API: Check for Updates via GitHub Raw Config
app.get('/api/system/check_update', async (req, res) => {
  let currentVersion = "2.8.4";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    if (pkg.version) currentVersion = pkg.version;
  } catch (e) {}
  try {
    const githubRes = await fetch("https://raw.githubusercontent.com/filidam89/chore-quest-addon/main/config.yaml");
    if (githubRes.ok) {
      const text = await githubRes.text();
      const match = text.match(/version:\s*["']?([^"'\r\n]+)["']?/);
      const remoteVersion = match ? match[1] : currentVersion;
      return res.json({
        current_version: currentVersion,
        remote_version: remoteVersion,
        update_available: remoteVersion !== currentVersion,
        checked_at: new Date().toISOString()
      });
    }
  } catch (err) {
    console.error("Error checking updates:", err);
  }
  res.json({
    current_version: currentVersion,
    remote_version: currentVersion,
    update_available: false,
    checked_at: new Date().toISOString()
  });
});

// API: Get Current Logged-in Home Assistant User & Person entities
app.get('/api/current_user', async (req, res) => {
  const supervisorToken = getSupervisorToken();
  const haBase = getHomeAssistantBaseUrl();
  
  const clientProfileParam = req.query.client_profile || req.query.ha_profile || null;

  // Collect all possible headers from Ingress and proxies
  const haUserId = req.headers['x-hass-user-id'] || 
                   req.headers['x-remote-user-id'] || 
                   req.headers['x-ingress-user'] || 
                   req.headers['x-remote-user'] || 
                   req.headers['x-forwarded-user'] || 
                   req.headers['remote-user'] || 
                   req.headers['x-ha-user'] || 
                   req.query.ha_user || 
                   null;

  const rawHeaderName = req.headers['x-hass-user-name'] || 
                        req.headers['x-ha-username'] || 
                        req.headers['x-remote-user-name'] || 
                        req.headers['x-user-name'] || 
                        null;

  let haProfileName = clientProfileParam || null;
  let haUsername = rawHeaderName;
  let detectedPersons = [];

  if (supervisorToken) {
    try {
      // 1. Check person.* entities from Home Assistant states (attributes.friendly_name is the Profile Name)
      const statesRes = await fetch(`${haBase}/states`, {
        headers: getHaHeaders(supervisorToken)
      });
      if (statesRes.ok) {
        const states = await statesRes.json();
        const persons = states.filter(s => s.entity_id && s.entity_id.startsWith('person.'));
        detectedPersons = persons.map(p => ({
          entity_id: p.entity_id,
          name: p.attributes.friendly_name || p.entity_id.replace('person.', ''),
          user_id: p.attributes.user_id || null,
          picture: p.attributes.entity_picture || null
        }));

        // Search by user_id first (most accurate for logged-in profile)
        if (haUserId) {
          const matchedPerson = detectedPersons.find(p => p.user_id === haUserId);
          if (matchedPerson && matchedPerson.name) {
            haProfileName = matchedPerson.name;
          }
        }

        // If not matched by user_id, check if person entity_id or name matches rawHeaderName
        if (!haProfileName && rawHeaderName) {
          const matchedPerson = detectedPersons.find(p => 
            p.entity_id.toLowerCase() === `person.${rawHeaderName.toLowerCase()}` ||
            p.name.toLowerCase() === rawHeaderName.toLowerCase()
          );
          if (matchedPerson && matchedPerson.name) {
            haProfileName = matchedPerson.name;
          }
        }
      }

      // 2. Try supervisor auth/users if still not resolved
      if (!haProfileName && haUserId) {
        try {
          const authRes = await fetch("http://supervisor/auth", {
            headers: { 'Authorization': `Bearer ${supervisorToken}` }
          });
          if (authRes.ok) {
            const authData = await authRes.json();
            const users = authData.data?.users || authData.users || [];
            const foundUser = users.find(u => u.id === haUserId || u.username === haUserId || u.username === rawHeaderName);
            if (foundUser) {
              haProfileName = foundUser.name || foundUser.display_name || foundUser.friendly_name || null;
              if (foundUser.username) haUsername = foundUser.username;
            }
          }
        } catch (e) {}
      }

      // 3. Try supervisor/users or supervisor/core/api/config
      if (!haProfileName && haUserId) {
        try {
          const usersRes = await fetch("http://supervisor/users", {
            headers: { 'Authorization': `Bearer ${supervisorToken}` }
          });
          if (usersRes.ok) {
            const usersData = await usersRes.json();
            const users = usersData.data?.users || usersData.users || [];
            const foundUser = users.find(u => u.id === haUserId || u.username === haUserId || u.username === rawHeaderName);
            if (foundUser) {
              haProfileName = foundUser.name || foundUser.display_name || foundUser.friendly_name || null;
              if (foundUser.username) haUsername = foundUser.username;
            }
          }
        } catch (e) {}
      }
    } catch (e) {
      console.error("Error detecting HA profile:", e);
    }
  }

  // Final fallback
  let finalProfileName = haProfileName;
  if (!finalProfileName && rawHeaderName) {
    finalProfileName = rawHeaderName.charAt(0).toUpperCase() + rawHeaderName.slice(1);
  } else if (!finalProfileName && haUserId && !/^[0-9a-f]{20,}$/i.test(haUserId)) {
    finalProfileName = haUserId.charAt(0).toUpperCase() + haUserId.slice(1);
  }

  res.json({
    ha_user_id: haUserId,
    ha_user_name: finalProfileName,
    ha_profile_name: finalProfileName,
    ha_username: haUsername,
    detected_persons: detectedPersons,
    members: Object.values(appData.members || {})
  });
});

// ==================== NATIVE ANDROID APP & DEEP LINK API ====================

const APK_FILE_PATH = path.join(__dirname, 'public', 'downloads', 'ChoreQuest.apk');

// API: Ping per verifica connessione e lista membri dall'App Android
app.get('/api/app/ping', (req, res) => {
  let pkgVersion = "2.10.0";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    pkgVersion = pkg.version || pkgVersion;
  } catch (e) {}

  res.json({
    status: "ok",
    app: "ChoreQuest",
    version: pkgVersion,
    server_time: Date.now(),
    members: Object.values(appData.members || {}).map(m => ({
      id: m.id,
      name: m.name,
      icon: m.icon || "👤",
      color: m.color || "#6366f1"
    }))
  });
});

// API: Dati compatti per il Widget Android Home Screen (filtrabili per membro)
app.get('/api/app/widget', (req, res) => {
  const memberId = (req.query.member_id || 'all').trim();
  const stats = calculateStats();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

  const targetMemberObj = (memberId && memberId !== 'all') ? appData.members?.[memberId] : null;
  const targetMemberName = targetMemberObj ? targetMemberObj.name.toLowerCase() : null;

  // 1. Stanza del Giorno ("Oggi è la giornata del...")
  const df = stats.daily_focus || {};
  const dfItem = df.today_item || null;
  const dfCompletedBy = (df.today_completions || []).map(c => c.member_name);
  const memberDfDone = targetMemberObj ? !!(df.members_status?.[targetMemberObj.id]?.completed) : (dfCompletedBy.length > 0);

  // 2. Routine scadute & oggi
  const allRoutines = (stats.routine_tasks || []).filter(r => {
    if (!targetMemberName) return true;
    const assigned = (r.assigned_member || 'all').toLowerCase();
    return assigned === 'all' || assigned === targetMemberName;
  });
  const overdueRoutines = allRoutines
    .filter(r => r.status === 'overdue')
    .map(r => ({ id: r.id, name: r.name, overdue_days: r.overdue_days || 1, points: r.points || 0 }));
  const todayRoutines = allRoutines
    .filter(r => r.status !== 'overdue' && r.days_remaining === 0)
    .map(r => ({ id: r.id, name: r.name, due_time: r.due_time || '', points: r.points || 0 }));
  const warningRoutines = allRoutines
    .filter(r => r.status === 'warning' && r.days_remaining > 0)
    .map(r => ({ id: r.id, name: r.name, days_remaining: r.days_remaining, points: r.points || 0 }));

  // 3. Task Singoli in Sospeso
  const pendingTasks = (stats.pending_single_tasks || []).filter(t => {
    if (!targetMemberName) return true;
    const assignedList = Array.isArray(t.assigned_to) ? t.assigned_to : [t.assigned_to];
    return assignedList.some(a => {
      const s = String(a || '').toLowerCase();
      return s === 'all' || s === 'tutti' || s === 'tutta la famiglia' || s === targetMemberName;
    });
  }).map(t => ({
    id: t.id,
    title: t.title,
    due_date: t.due_date || '',
    days_until: t.days_until,
    is_future: !!t.is_future,
    is_persistent: t.notification_policy === 'persistente',
    points: t.points || 0
  }));

  // 4. Classifica Settimanale
  const leaderboard = (stats.leaderboard || []).slice(0, 4).map((m, i) => ({
    id: m.id,
    name: m.name,
    icon: m.icon || '👤',
    weekly_points: m.weekly_points || 0,
    rank: i + 1
  }));

  res.json({
    status: "ok",
    updated_at: hhmm,
    member_filter: targetMemberObj ? targetMemberObj.name : "Famiglia",
    daily_focus: dfItem ? {
      name: dfItem.name,
      description: dfItem.description || '',
      points: dfItem.points || 10,
      completed_by: dfCompletedBy,
      member_completed: memberDfDone
    } : null,
    overdue_routines: overdueRoutines,
    today_routines: todayRoutines,
    warning_routines: warningRoutines,
    pending_tasks: pendingTasks,
    leaderboard
  });
});

// API: Info su APK scaricabile dalle Impostazioni di ChoreQuest
app.get('/api/app/info', (req, res) => {
  let pkgVersion = "2.10.0";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    pkgVersion = pkg.version || pkgVersion;
  } catch (e) {}

  let apkAvailable = false;
  let apkSizeBytes = 0;
  let apkUpdatedAt = null;
  try {
    if (fs.existsSync(APK_FILE_PATH)) {
      const st = fs.statSync(APK_FILE_PATH);
      apkAvailable = st.size > 0;
      apkSizeBytes = st.size;
      apkUpdatedAt = st.mtime.toISOString();
    }
  } catch (e) {}

  res.json({
    version: pkgVersion,
    apk_available: apkAvailable,
    apk_size_bytes: apkSizeBytes,
    apk_size_kb: Math.round(apkSizeBytes / 1024),
    apk_updated_at: apkUpdatedAt,
    queue_count: (appData.app_notifications_queue || []).length,
    direct_port: PORT,
    github_apk_url: "https://raw.githubusercontent.com/filidam89/chore-quest-addon/main/public/downloads/ChoreQuest.apk"
  });
});

// API: Download diretto APK Android (con Content-Length esplicito per DownloadManager Android)
app.get('/api/app/download/apk', (req, res) => {
  if (!fs.existsSync(APK_FILE_PATH)) {
    return res.status(404).json({ error: "APK non trovato sul server" });
  }
  let pkgVersion = "2.10.1";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    pkgVersion = pkg.version || pkgVersion;
  } catch (e) {}

  try {
    const apkBuffer = fs.readFileSync(APK_FILE_PATH);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="ChoreQuest-v${pkgVersion}.apk"`);
    res.setHeader('Content-Length', String(apkBuffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(apkBuffer);
  } catch (e) {
    res.status(500).json({ error: "Errore lettura APK" });
  }
});

// API: Polling Notifiche Indipendenti per App Android
app.get('/api/app/notifications/poll', (req, res) => {
  const memberId = (req.query.member_id || 'all').trim();
  const sinceTs = parseInt(req.query.since_ts || '0', 10) || 0;
  const sinceId = (req.query.since_id || '').trim();

  const queue = appData.app_notifications_queue || [];
  let filtered = queue.filter(n => {
    const targetMatch = (n.target_member_id === 'all' || memberId === 'all' || n.target_member_id === memberId);
    if (!targetMatch) return false;
    if (sinceTs > 0) return (n.created_ts || 0) > sinceTs;
    return true;
  });

  if (sinceId) {
    const idx = filtered.findIndex(n => n.id === sinceId);
    if (idx >= 0) filtered = filtered.slice(idx + 1);
  }

  // Se è il primissimo poll (sinceTs === 0 e nessun sinceId), non inondiamo il telefono con vecchie notifiche:
  // restituiamo solo il server_ts attuale così riceverà tutte le nuove da questo momento in poi.
  if (sinceTs === 0 && !sinceId) {
    return res.json({
      status: "ok",
      server_ts: Date.now(),
      notifications: []
    });
  }

  res.json({
    status: "ok",
    server_ts: Date.now(),
    notifications: filtered.slice(-20)
  });
});

// API: Invia Notifica di Test Diretta all'App Android (indipendente da Home Assistant)
app.post('/api/app/notifications/test', (req, res) => {
  const { member_id = 'all', test_type = 'task_assigned' } = req.body || {};
  const firstPendingTask = (appData.single_tasks || []).find(t => t.status !== 'completed');
  let title = "📱 ChoreQuest App: Test Notifica!";
  let message = "Notifica Android indipendente da Home Assistant ricevuta correttamente! Tocca per aprire direttamente il task.";
  let channel = "reminders";
  let deepLink = { type: 'pending_tasks', label: 'Task in Sospeso' };

  if (test_type === 'overdue') {
    title = "🚨 ChoreQuest App: Faccende Scadute!";
    message = "Hai attività scadute in attesa. Tocca questa notifica per aprire direttamente l'elenco scaduti!";
    channel = "urgent";
    deepLink = { type: 'overdue', label: 'Faccende Scadute' };
  } else if (test_type === 'daily_focus') {
    const df = getOrSelectDailyFocus();
    title = `🌟 Giornata del ${df?.name || 'Salotto'} (+${df?.points || 10}pt Focus)`;
    message = `Tocca per aprire subito la tua scheda e registrare il mini-task di oggi!`;
    channel = "reminders";
    deepLink = { type: 'daily_focus', member_id: member_id !== 'all' ? member_id : (Object.keys(appData.members || {})[0] || ''), label: 'Giornata del...' };
  } else if (firstPendingTask) {
    title = `📋 Task: ${firstPendingTask.title}`;
    message = `Notifica di test con Deep Link! Tocca per aprire direttamente il dettaglio di "${firstPendingTask.title}".`;
    channel = "general";
    deepLink = { type: 'single_task', id: firstPendingTask.id, label: firstPendingTask.title };
  }

  const entry = enqueueAppNotification({
    targetMemberId: member_id || 'all',
    title,
    message,
    channelType: channel,
    deepLink
  });

  res.json({ status: "queued", notification: entry });
});

// API: Fallback Deep Link per Home Assistant Ingress (se HA strippa i query params dell'URL)
app.get('/api/deep_link/pending', (req, res) => {
  const memberId = (req.query.member_id || '').trim();
  const now = Date.now();
  const maxAgeMs = 120000; // 2 minuti di finestra per apertura da click notifica HA

  let matchKey = null;
  if (memberId && pendingDeepLinks[memberId] && !pendingDeepLinks[memberId].consumed && (now - pendingDeepLinks[memberId].created_ts) <= maxAgeMs) {
    matchKey = memberId;
  } else if (pendingDeepLinks['all'] && !pendingDeepLinks['all'].consumed && (now - pendingDeepLinks['all'].created_ts) <= maxAgeMs) {
    matchKey = 'all';
  }

  if (!matchKey) {
    return res.json({ has_pending: false });
  }

  const entry = pendingDeepLinks[matchKey];
  entry.consumed = true;
  res.json({
    has_pending: true,
    deep_link: entry.deep_link,
    title: entry.title
  });
});

// ==================== HOME ASSISTANT EXTERNAL AUTH API ====================

async function verifyHomeAssistantCredentials(username, password) {
  const haCoreUrls = [
    "http://homeassistant:8123",
    "http://supervisor/core"
  ];
  const customUrl = appData?.settings?.notifications?.ha_url;
  if (customUrl && customUrl.trim()) {
    haCoreUrls.unshift(customUrl.trim().replace(/\/$/, ''));
  }

  for (const base of haCoreUrls) {
    try {
      // Step 1: avvia login_flow su Home Assistant
      const initRes = await fetch(`${base}/auth/login_flow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: `${base}/`,
          handler: ["homeassistant", null],
          redirect_uri: `${base}/`
        }),
        signal: AbortSignal.timeout(4000)
      });
      if (!initRes.ok) continue;
      const initData = await initRes.json();
      if (!initData || !initData.flow_id) continue;

      // Step 2: invia username e password
      const stepRes = await fetch(`${base}/auth/login_flow/${initData.flow_id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: `${base}/`,
          username: username.trim(),
          password: password
        }),
        signal: AbortSignal.timeout(4000)
      });
      if (!stepRes.ok) continue;
      const stepData = await stepRes.json();

      // Se HA risponde create_entry (login riuscito!) o richiede MFA (credenziali corrette ma 2FA attiva)
      if (stepData.type === 'create_entry') {
        return { ok: true, user: username.trim() };
      }
      if (stepData.step_id === 'mfa') {
        return { ok: false, mfa_required: true, error: "Il tuo account Home Assistant ha l'autenticazione a 2 fattori (2FA) attiva: usa un Long-Lived Access Token di Home Assistant oppure la Chiave Rapida Famiglia." };
      }
      return { ok: false, error: "Username o password Home Assistant non validi." };
    } catch (e) {
      // Prova il prossimo URL HA
    }
  }
  return { ok: false, error: "Impossibile contattare il server di autenticazione Home Assistant. Usa la Chiave Rapida Famiglia." };
}

async function verifyHomeAssistantLongLivedToken(haToken) {
  const haCoreUrls = [
    "http://homeassistant:8123",
    "http://127.0.0.1:8123"
  ];
  const customUrl = appData?.settings?.notifications?.ha_url;
  if (customUrl && customUrl.trim()) {
    haCoreUrls.unshift(customUrl.trim().replace(/\/$/, ''));
  }

  for (const base of haCoreUrls) {
    try {
      const res = await fetch(`${base}/api/`, {
        headers: { 'Authorization': `Bearer ${haToken.trim()}` },
        signal: AbortSignal.timeout(4000)
      });
      if (res.ok) {
        return { ok: true, user: "Home Assistant Token" };
      }
    } catch (e) {}
  }
  return { ok: false, error: "Long-Lived Access Token Home Assistant non valido." };
}

// API: Stato autenticazione corrente
app.get('/api/auth/status', (req, res) => {
  const cfg = appData?.settings?.external_auth || { enabled: true, require_in_lan: false };
  const external = isExternalRequest(req);
  const ingress = isHaIngressRequest(req);
  const mustAuth = (cfg.enabled !== false) && (external || (cfg.require_in_lan === true && !ingress));
  const token = getAuthTokenFromReq(req);
  const authenticated = !mustAuth || isValidAuthToken(token);

  res.json({
    external,
    ingress,
    auth_required: mustAuth && !authenticated,
    authenticated,
    protection_enabled: cfg.enabled !== false,
    require_in_lan: cfg.require_in_lan === true
  });
});

// API: Login (Credenziali Home Assistant, Long-Lived Token HA, o Chiave Rapida Famiglia)
app.post('/api/auth/login', async (req, res) => {
  const { username, password, ha_token, access_key } = req.body || {};
  const cfg = appData.settings.external_auth;
  let verifiedUser = null;

  if (access_key && typeof access_key === 'string' && access_key.trim()) {
    if (cfg.access_key && access_key.trim() === cfg.access_key) {
      verifiedUser = "Chiave Famiglia";
    } else {
      return res.status(401).json({ error: "Chiave di accesso non valida." });
    }
  } else if (ha_token && typeof ha_token === 'string' && ha_token.trim()) {
    const check = await verifyHomeAssistantLongLivedToken(ha_token);
    if (!check.ok) return res.status(401).json({ error: check.error });
    verifiedUser = check.user;
  } else if (username && password) {
    const check = await verifyHomeAssistantCredentials(username, password);
    if (!check.ok) return res.status(401).json({ error: check.error, mfa_required: !!check.mfa_required });
    verifiedUser = check.user;
  } else {
    return res.status(400).json({ error: "Inserisci credenziali Home Assistant, Long-Lived Token o Chiave Famiglia." });
  }

  const sessionToken = `cqs_${crypto.randomBytes(24).toString('hex')}`;
  const now = Date.now();
  const expiresAt = now + (90 * 24 * 60 * 60 * 1000); // 90 giorni

  if (!Array.isArray(cfg.sessions)) cfg.sessions = [];
  cfg.sessions = cfg.sessions.filter(s => !s.expires_at || s.expires_at > now);
  cfg.sessions.push({
    token: sessionToken,
    user: verifiedUser,
    created_at: new Date(now).toISOString(),
    expires_at: expiresAt
  });
  if (cfg.sessions.length > 30) cfg.sessions = cfg.sessions.slice(-30);
  saveData(appData);

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-ray'];
  const cookieAttrs = [
    `cq_session=${encodeURIComponent(sessionToken)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${90 * 24 * 60 * 60}`
  ];
  if (isHttps) cookieAttrs.push('Secure');
  res.setHeader('Set-Cookie', cookieAttrs.join('; '));

  res.json({
    status: "ok",
    user: verifiedUser,
    token: sessionToken
  });
});

// API: Logout
app.post('/api/auth/logout', (req, res) => {
  const token = getAuthTokenFromReq(req);
  if (token && appData?.settings?.external_auth?.sessions) {
    appData.settings.external_auth.sessions = appData.settings.external_auth.sessions.filter(s => s.token !== token);
    saveData(appData);
  }
  res.setHeader('Set-Cookie', 'cq_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ status: "logged_out" });
});

// API: Impostazioni sicurezza accesso esterno (protetta dal middleware auth se da esterno)
app.get('/api/security/settings', (req, res) => {
  const cfg = appData.settings.external_auth;
  const now = Date.now();
  const activeSessions = (cfg.sessions || []).filter(s => !s.expires_at || s.expires_at > now).length;
  res.json({
    enabled: cfg.enabled !== false,
    require_in_lan: cfg.require_in_lan === true,
    access_key: cfg.access_key,
    active_sessions: activeSessions
  });
});

app.post('/api/security/settings', (req, res) => {
  const { enabled, require_in_lan, regenerate_key, revoke_sessions } = req.body || {};
  const cfg = appData.settings.external_auth;
  if (enabled !== undefined) cfg.enabled = !!enabled;
  if (require_in_lan !== undefined) cfg.require_in_lan = !!require_in_lan;
  if (regenerate_key) cfg.access_key = `cq_${crypto.randomBytes(18).toString('hex')}`;
  if (revoke_sessions) cfg.sessions = [];
  saveData(appData);
  res.json({
    status: "saved",
    enabled: cfg.enabled,
    require_in_lan: cfg.require_in_lan,
    access_key: cfg.access_key,
    active_sessions: (cfg.sessions || []).length
  });
});

// ==================== FIREBASE FCM API ENDPOINTS ====================

// API: Registra / aggiorna token FCM di un telefono Android
app.post('/api/fcm/register', (req, res) => {
  const { token, member_id = 'all', device_name = 'Android' } = req.body || {};
  if (!token || typeof token !== 'string' || token.trim().length < 20) {
    return res.status(400).json({ error: "Token FCM non valido" });
  }
  if (!appData.settings.fcm) appData.settings.fcm = { enabled: true, service_account: null, tokens: [] };
  if (!Array.isArray(appData.settings.fcm.tokens)) appData.settings.fcm.tokens = [];

  const cleanToken = token.trim();
  const mObj = (member_id && member_id !== 'all') ? appData.members?.[member_id] : null;
  const memberName = mObj ? mObj.name : 'Tutta la Famiglia';

  const existingIdx = appData.settings.fcm.tokens.findIndex(t => t.token === cleanToken);
  const record = {
    token: cleanToken,
    member_id: mObj ? mObj.id : 'all',
    member_name: memberName,
    device_name: (device_name || 'Android').trim().slice(0, 60),
    updated_at: new Date().toISOString()
  };

  if (existingIdx >= 0) {
    appData.settings.fcm.tokens[existingIdx] = record;
  } else {
    appData.settings.fcm.tokens.push(record);
  }
  saveData(appData);
  console.log(`[FCM REGISTER] Dispositivo "${record.device_name}" registrato per ${record.member_name}`);
  res.json({ status: "registered", device: { ...record, token_preview: `${cleanToken.slice(0, 10)}...${cleanToken.slice(-6)}` } });
});

// API: Stato configurazione Firebase FCM (senza esporre la private_key)
app.get('/api/fcm/settings', (req, res) => {
  const fcm = appData.settings.fcm || { enabled: true, service_account: null, tokens: [] };
  const sa = fcm.service_account;
  res.json({
    enabled: fcm.enabled !== false,
    configured: !!(sa && sa.project_id && sa.client_email && sa.private_key),
    project_id: sa?.project_id || null,
    client_email: sa?.client_email || null,
    tokens: (fcm.tokens || []).map(t => ({
      token_preview: `${t.token.slice(0, 12)}...${t.token.slice(-6)}`,
      token_id: crypto.createHash('sha256').update(t.token).digest('hex').slice(0, 16),
      member_id: t.member_id,
      member_name: t.member_name,
      device_name: t.device_name,
      updated_at: t.updated_at
    }))
  });
});

// API: Salva configurazione Firebase FCM (Service Account JSON + toggle)
app.post('/api/fcm/settings', (req, res) => {
  const { enabled, service_account_json, clear_service_account } = req.body || {};
  if (!appData.settings.fcm) appData.settings.fcm = { enabled: true, service_account: null, tokens: [] };
  const fcm = appData.settings.fcm;

  if (enabled !== undefined) fcm.enabled = !!enabled;
  if (clear_service_account) {
    fcm.service_account = null;
    fcmTokenCache = { accessToken: null, expiresAt: 0, projectId: null };
  }
  if (service_account_json && typeof service_account_json === 'string' && service_account_json.trim()) {
    try {
      const parsed = JSON.parse(service_account_json.trim());
      if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
        return res.status(400).json({ error: "Il JSON Service Account deve contenere project_id, client_email e private_key." });
      }
      fcm.service_account = {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key
      };
      fcmTokenCache = { accessToken: null, expiresAt: 0, projectId: null };
    } catch (e) {
      return res.status(400).json({ error: "JSON Service Account non valido: " + e.message });
    }
  }

  saveData(appData);
  res.json({
    status: "saved",
    enabled: fcm.enabled,
    configured: !!(fcm.service_account && fcm.service_account.project_id),
    project_id: fcm.service_account?.project_id || null
  });
});

// API: Rimuovi un dispositivo FCM registrato
app.post('/api/fcm/tokens/delete', (req, res) => {
  const { token_id } = req.body || {};
  if (token_id && Array.isArray(appData.settings.fcm?.tokens)) {
    appData.settings.fcm.tokens = appData.settings.fcm.tokens.filter(t => {
      const hash = crypto.createHash('sha256').update(t.token).digest('hex').slice(0, 16);
      return hash !== token_id;
    });
    saveData(appData);
  }
  res.json({ status: "deleted" });
});

// API: Invia Notifica Push di Test via Firebase FCM
app.post('/api/fcm/test', async (req, res) => {
  const { member_id = 'all', test_type = 'task_assigned' } = req.body || {};
  const firstPendingTask = (appData.single_tasks || []).find(t => t.status !== 'completed');
  let title = "🔥 ChoreQuest Push (Firebase)";
  let message = "Notifica push Google FCM ricevuta istantaneamente! Tocca per aprire direttamente il task.";
  let channel = "reminders";
  let deepLink = { type: 'pending_tasks', label: 'Task in Sospeso' };

  if (test_type === 'overdue') {
    title = "🚨 ChoreQuest: Faccende Scadute!";
    message = "Hai attività scadute in attesa. Tocca questa notifica per aprire direttamente l'elenco scaduti!";
    channel = "urgent";
    deepLink = { type: 'overdue', label: 'Faccende Scadute' };
  } else if (test_type === 'daily_focus') {
    const df = getOrSelectDailyFocus();
    title = `🌟 Giornata del ${df?.name || 'Salotto'} (+${df?.points || 10}pt Focus)`;
    message = "Tocca per aprire la tua scheda e registrare il mini-task di oggi!";
    channel = "reminders";
    deepLink = { type: 'daily_focus', member_id: member_id !== 'all' ? member_id : (Object.keys(appData.members || {})[0] || ''), label: 'Giornata del...' };
  } else if (firstPendingTask) {
    title = `📋 Task: ${firstPendingTask.title}`;
    message = `Test Push Firebase con Deep Link! Tocca per aprire "${firstPendingTask.title}".`;
    channel = "general";
    deepLink = { type: 'single_task', id: firstPendingTask.id, label: firstPendingTask.title };
  }

  const result = await sendFcmNotification({
    targetMemberId: member_id || 'all',
    title,
    message,
    channelType: channel,
    deepLink
  });
  res.json({ status: result.sent > 0 ? "sent" : "not_sent", ...result, deep_link: deepLink });
});

// Fallback for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🚀 ChoreQuest Add-on server attivo su porta ${PORT}`);
});
