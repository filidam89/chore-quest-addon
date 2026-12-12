# Changelog - ChoreQuest

Tutte le novità, miglioramenti e correzioni introdotte nelle versioni di ChoreQuest.

---

## [2.15.0] - 2026-12-12

### ✨ Novità — Riprogettazione Completa Widget Android (Design Pro & Personalizzazione Geek)
- **Design Pulito & Zero Tasti Artigianali**:
  - Rimossi completamente i pulsanti `🔄` e `⚙️` dal widget: l'interfaccia è ora pulita, minimalista e tipograficamente curata (riconfigurabile tramite gesto nativo Android *tieni premuto sul widget ➔ matita*).
  - Sfondo disegnato dinamicamente in alta risoluzione con **glassmorphism**, bordo sottile opzionale, opacità e raggio angoli continui.
- **Configuratore Geek con Anteprima Live in Tempo Reale**:
  - **Anteprima Live** fissa in cima allo schermo che aggiorna il widget istantaneamente ad ogni modifica.
  - **5 Preset Rapidi 1-Tap**: *Dashboard Pro*, *Glass Minimal*, *Solo Stanza*, *AMOLED Geek*, *Nordic Light*.
  - **6 Palette Tema** (*Obsidian Dark*, *Pure AMOLED*, *Nordic Light*, *Deep Indigo*, *Midnight Forest*, *Warm Charcoal*) + **7 Colori Accento** (*Indigo*, *Smeraldo*, *Ambra*, *Corallo*, *Ciano*, *Viola*, *Monocromatico*).
  - **Slider continui**: Opacità Sfondo (`0%`–`100%`), Raggio Angoli (`0dp`–`32dp`), Dimensione Testo (`10sp`–`15sp`).
  - **Layout & Filtri Avanzati**: Bordo vetro on/off, Riquadri interni vs Minimal, Mostra/nascondi header e orario sync, Nascondi Stanza del Giorno se completata, Filtro Routine (*Solo Scadute* / *Scadute + Oggi* / *+ Preavviso*), Filtro Task (*Tutti* / *Solo Persistenti* / *Scaduti-Oggi-Domani*), Mostra/nascondi punti (`+pt`), righe massime `1`–`8`.

### 🐛 Correzioni Bug
- **Risolto Widget "Offline" su Android (Doze / Cambio Rete)**:
  - Introdotto `goAsync()` in `ChoreQuestWidgetProvider` (impedisce al sistema Android di terminare il BroadcastReceiver prima della risposta HTTP), **retry automatico** e **cache JSON persistente** per singolo widget: in caso di momentanea assenza di rete il widget mantiene sempre i dati reali invece di sovrascriverli con "Offline".

---

## [2.14.0] - 2026-12-12

### ✨ Novità
- **Aggiornamento Automatico In-App (OTA) su Android (`ChoreQuest.apk` v2.14.0)**:
  - All'avvio, l'app Android confronta automaticamente la versione installata con quella del server ChoreQuest (`/api/app/ping`).
  - Quando è disponibile una nuova versione, appare una **notifica/dialogo in-app** con pulsante **`⬇️ Aggiorna Ora`**: scarica l'APK con barra di avanzamento percentuale (dal server ChoreQuest o con fallback automatico da GitHub HTTPS) e avvia direttamente l'installer di sistema Android tramite `FileProvider` — senza dover aprire il browser né scaricare file manualmente!
  - Aggiunto pulsante **`🔄 Controlla Aggiornamenti App`** anche nelle impostazioni dell'app (`⚙️`).

---

## [2.13.0] - 2026-12-12

### ✨ Novità
- **Widget Home Screen Android Personalizzabile (`ChoreQuest.apk` v2.13.0)**:
  - Aggiunto un vero **Widget nativo ridimensionabile** per la schermata Home di Android (`ChoreQuestWidgetProvider` + `WidgetConfigActivity`).
  - **Multi-istanza**: puoi posizionare anche più widget diversi sulla Home, ognuno con la propria configurazione indipendente (modificabile in qualsiasi momento toccando `⚙️` sul widget):
    - **Titolo personalizzato** (es. *"Casa Oggi"*, *"Task Filippo"*, *"Focus Stanza"*).
    - **Filtro per Membro** (*Tutta la Famiglia* oppure singolo componente).
    - **Sezioni attivabili/disattivabili singolarmente**:
      - `🌟 Stanza del Giorno` ("Oggi è la giornata del..." con stato completamento ✅/🌟);
      - `🚨 Routine Scadute & Oggi` (con conteggio e giorni di ritardo);
      - `📋 Task Singoli in Sospeso` (con badge `📌` se persistente e giorni mancanti);
      - `🏆 Classifica Settimanale` (podio compatto con medaglie).
    - **Numero massimo righe per elenco** (da 2 a 6 righe).
    - **4 Temi Visivi** (`🌙 Scuro Slate`, `☀️ Chiaro`, `💜 Indigo`, `🖤 AMOLED Nero`) + opzione **✨ Sfondo Semi-Trasparente**.
  - **Deep Linking dal Widget**: ogni sezione toccata apre direttamente la vista corrispondente nell'app (scheda membro per la Stanza del Giorno, filtro Scadute, elenco Task in Sospeso, Classifica).
  - **Aggiornamento Automatico & Manuale**: pulsante `🔄` sul widget, refresh automatico ogni 30 minuti, all'uscita dall'app e all'arrivo di ogni notifica push Firebase.
- **Nuovo Endpoint Backend `GET /api/app/widget`**:
  - Restituisce in formato compatto e filtrabile per membro tutti i dati del widget (protetto da `X-ChoreQuest-Token` per gli accessi esterni).

---

## [2.12.1] - 2026-12-12

### ⚡ Miglioramenti
- **Collegamento Diretto App Android (`ChoreQuest.apk`) Ovunque nelle Impostazioni del Plugin**:
  - Aggiunto pulsante diretto **`📱 Scarica App Android (.apk)`** in cima alla pagina **Admin** (subito visibile), nella scheda **Admin ➔ 🔔 Notifiche** (insieme al tasto rapido *🔥 Firebase Push*) e nella scheda **Admin ➔ ⚙️ Regole**.
  - Aggiunto il file **`DOCS.md`** nella root dell'add-on così Home Assistant mostra il link diretto all'APK e la guida rapida anche nella scheda **Documentazione** delle impostazioni dell'add-on nello Store/Supervisor.

---

## [2.12.0] - 2026-12-12

### ✨ Novità
- **Notifiche Push Native Google Firebase (FCM HTTP v1) — Identiche ad App RFI**:
  - Implementato in `server.js` il motore nativo **Firebase Cloud Messaging HTTP v1** con firma JWT RS256 e cache Bearer token (zero librerie esterne), completamente indipendente da Home Assistant.
  - Le notifiche push arrivano istantaneamente su Android anche in 4G/5G, ad app chiusa e schermo spento, **senza polling e senza consumo batteria**, e funzionano in uscita anche se ChoreQuest non è esposto su Internet.
  - Rimozione automatica dei token FCM obsoleti (`UNREGISTERED` / `404`).
  - Nuova scheda **🔥 Firebase Push (FCM HTTP v1)** in `Admin ➔ ⚙️ Regole` per configurare il Service Account JSON di Firebase, monitorare/rimuovere i telefoni registrati per membro e inviare un **Test Push FCM** immediato.
- **App Android v2.12.0 (`ChoreQuest.apk`) con Firebase Messaging SDK**:
  - Ricompilata con Gradle + `com.google.firebase:firebase-messaging:24.1.0` e `ChoreQuestFirebaseService` (rimosso il vecchio Foreground Service di polling).
  - Registra automaticamente il token FCM del dispositivo sul server ChoreQuest per il profilo membro selezionato.
  - Deep linking nativo diretto al click della notifica Firebase (`CHOREQUEST_DEEP_LINK`) verso il task singolo, l'elenco scadute, la scheda membro Focus o la classifica.

---

## [2.11.0] - 2026-12-07

### ✨ Novità
- **Supporto Nativo Subpath `/chorequest` (Cloudflare Tunnel / Reverse Proxy senza nuovi sottodomini)**:
  - Aggiunto middleware dedicato in `server.js` che gestisce nativamente `/chorequest` (con redirect automatico a `/chorequest/` per i percorsi relativi) e `/chorequest/*`, funzionando direttamente con una regola Cloudflare Tunnel Path senza necessità di strip o nuovi sottodomini.
- **Autenticazione Integrata Home Assistant per Accesso Esterno (Cloudflare / Internet)**:
  - Riconoscimento automatico delle richieste provenienti da Cloudflare / Internet (`cf-ray`, `cf-connecting-ip`, host esterno) rispetto a **Home Assistant Ingress** e **LAN locale** (che mantengono accesso diretto senza attrito).
  - Nuova schermata di login per accessi remoti con 3 modalità supportate:
    1. **Username & Password di Home Assistant** (verifica diretta contro `/auth/login_flow` di Home Assistant locale);
    2. **Long-Lived Access Token di Home Assistant** (ideale per account con 2FA attiva);
    3. **Chiave Famiglia ChoreQuest (`cq_...`)** generata automaticamente e consultabile/rigenerabile in `Admin ➔ Regole`.
  - Sessioni persistenti sicure (cookie `HttpOnly; SameSite=Lax; Secure` valido 90 giorni).
- **App Android v2.11.0 con Supporto Remoto & Autenticazione**:
  - Aggiornata e ricompilata `ChoreQuest.apk` (v2.11.0, firmata con la stessa chiave per aggiornamento diretto) con campo **🔑 Chiave Famiglia** nelle impostazioni dell'app: autentica automaticamente sia la WebView sia il servizio notifiche in background (`NotificationService`) anche su URL esterno `/chorequest` in 4G/5G!

---

## [2.10.1] - 2026-12-07

### 🐛 Correzioni Bug
- **Risoluzione Download APK Annullato in Home Assistant Companion App / Ingress**:
  - Risolto il problema per cui il `DownloadManager` di Android avviava il download dell'APK tramite URL Ingress ma lo annullava subito a causa della mancanza del cookie di sessione `ingress_session` (risposta 401).
  - Il pulsante principale **"Scarica App Android (.apk)"** utilizza ora il link HTTPS diretto senza cookie di sessione, compatibile con Home Assistant Companion App e qualsiasi browser Android.
  - Aggiunto pulsante secondario **"LAN (:9006)"** per il download diretto dalla porta locale dell'add-on (senza autenticazione Ingress) e introdotto `Content-Length` esplicito sull'endpoint `/api/app/download/apk`.

---

## [2.10.0] - 2026-12-07

### ✨ Novità
- **Notifiche Persistenti ("Da fare il..." vs "Da fare entro il...")**:
  - Aggiunta la nuova policy notifiche **`📌 Persistente (promemoria ogni giorno finché in sospeso / entro il...)`** sia nei **Task Singoli** che nelle **Routine**.
  - Nei Task Singoli è stato introdotto il selettore chiaro **Tipo Scadenza**: *"📅 Da fare IL (giorno esatto)"* oppure *"⏳ Da fare ENTRO IL (promemoria continuo)"* (che imposta automaticamente la policy persistente).
  - I task e le routine persistenti vengono ricordati ogni giorno nei riepiloghi mattutini e serali in una sezione dedicata (`📌 Promemoria persistenti in sospeso`) finché non vengono completati o non passano nello stato in scadenza/scaduto.
  - Possibilità di modificare a posteriori la modalità di scadenza e la policy notifiche aprendo il dettaglio di qualsiasi Task Singolo già creato.
- **App Android Nativa ChoreQuest (`ChoreQuest.apk`) con Notifiche Indipendenti da Home Assistant**:
  - Creata e compilata l'App Android dedicata (`com.chorequest.app`, Android 8.0–16, ~25 KB, firmata v2/v3) scaricabile **direttamente dalle Impostazioni di ChoreQuest in Home Assistant** (`Admin ➔ Regole ➔ Scarica App Android`).
  - Include WebView full-screen, configurazione guidata con rilevamento automatico dei membri famiglia (`/api/app/ping`) e servizio nativo in background (`NotificationService`) con 3 canali Android dedicati (`ChoreQuest_Urgent`, `ChoreQuest_Reminders`, `ChoreQuest_General`) e avvio automatico al riavvio del telefono (`BootReceiver`).
  - Funziona in totale indipendenza da Home Assistant: le notifiche vengono recapitate anche se il membro non ha dispositivi HA configurati.
  - Aggiunto pulsante di test dedicato *"Invia ad App"* nelle Impostazioni per testare subito notifiche e deep-link sui telefoni Android.
- **Deep Linking Diretto dalle Notifiche (App Android & Home Assistant)**:
  - Cliccando su una notifica (sia dell'App Android che della Companion App di Home Assistant), ChoreQuest apre direttamente il contesto specifico della notifica:
    - Nuovo task / singolo task scaduto ➔ apre il dettaglio esatto di quel task;
    - Faccende scadute ➔ attiva il filtro *Scadute* e scorre all'elenco;
    - Promemoria mattutino / persistenti ➔ evidenzia l'elenco *Oggi / In Sospeso*;
    - Giornata del... ➔ apre la scheda del membro pronta per la spunta `Fatta ✓`;
    - Classifica / Riepilogo ➔ apre *Classifica & Statistiche*.
  - Incluso fallback server-side (`/api/deep_link/pending`) per gestire i casi in cui Home Assistant Ingress rimuove i parametri query dall'URL.
- **Supporto WebApp PWA**: Aggiunti `manifest.json` e `icon.svg` per installazione opzionale anche come WebApp da browser.

### ⚡ Miglioramenti
- Badge visivo `📌 Persistente` e dicitura `Entro tra Xgg` sulle card dei Task Singoli in Home.
- Scheduler mattutino e serale aggiornati per accodare sempre le notifiche anche nel feed indipendente dell'App Android.

---

## [2.9.1] - 2026-11-11

### ✨ Novità & Affinamenti "Giornata del..."
- **Isolamento Completo Punti Focus dalla Classifica Generale**:
  - I punti guadagnati completando l'attività del giorno sono ora **a sé stanti**: concorrono esclusivamente alla classifica speciale *"Giornata del..."* con serie consecutive (streak 🔥) e non influenzano in alcun modo i punti totali, settimanali o le posizioni della classifica generale.
  - Nei registri attività e nello storico membro, i punti del mini-task sono esplicitamente etichettati come `+X pt Focus`.
- **Interfaccia Home Minimale & Senza Riquadro Ingombrante**:
  - Rimosso il riquadro/card separato in Home in favore di un testo fluido, elegante e pulito: `🌟 Oggi è la giornata del [Stanza] (+X pt Focus) — [Suggerimento]`, con link rapido alla *Classifica Focus*.
  - Rimosso il pulsante dado (`🎲`) dalla schermata Home.
- **Registrazione Minitask Esclusiva dalla Scheda Membro**:
  - Rimossi i pulsanti/chip di registrazione rapida dalla Home: la marcatura del minitask avviene unicamente aprendo la scheda personale del singolo utente (cliccando sul membro familiare) tramite il pulsante dedicato **`[ Fatta ✓ ]`**.
- **Snellimento Scheda Admin "Giornata del..."**:
  - Rimosso il pulsante "Ripristina Default" dalla scheda di gestione admin per evitare reset accidentali delle stanze personalizzate.

---

## [2.9.0] - 2026-11-11

### ✨ Novità
- **Nuova Funzione "Oggi è la Giornata del..." (Focus Stanze & Attività)**:
  - Introdotto uno stimolo quotidiano per tutta la famiglia per prendersi cura ogni giorno di uno spazio o stanza diversa con un mini-task rapido (5 minuti) che non appesantisce la routine giornaliera.
  - Elenco di stanze e ambienti configurabile da Admin (predefinite: *Cucina, Salotto / Zona Giorno, Bagno Principale, Camera da Letto, Ingresso & Corridoio, Balcone / Terrazzo, Ripostiglio & Lavanderia, Cameretta / Studio*).
- **Algoritmo di Rotazione Intelligente Senza Ripetizioni**:
  - Estrazione quotidiana pesata che favorisce le stanze non curate da più tempo.
  - Regola anti-ripetizione rigorosa: impedisce assolutamente che la stessa stanza venga riproposta per 2 giorni consecutivi, anche se il giorno prima nessuno l'ha eseguita.
  - Supporto al re-roll manuale immediato (`🎲`) sia dal widget Home che dal pannello Admin.
- **Completamento Multi-Membro e Classifica Dedicata**:
  - Tutti i membri della famiglia possono completare l'attività del giorno per se stessi e guadagnare punti.
  - Classifica a parte *"Giornata del..."* con podio, medaglie (🥇 🥈 🥉), conteggio stanze completate e serie di giorni consecutivi attivi (**streak 🔥**).
- **Integrazione Notifiche Home Assistant & Sensore HA**:
  - Il promemoria mattutino include in apertura lo stimolo del giorno: `🌟 Oggi è la giornata del: [Stanza] (+X pt)! \n💡 [Suggerimento]`.
  - Il riepilogo serale riporta se l'attività è stata completata dal membro o dagli altri familiari.
  - Aggiunto evento di test dedicato `"🌟 Stimolo: Oggi è la Giornata del..."` nel drawer di prova notifiche HA.
  - Esportato sensore Home Assistant `sensor.chorequest_daily_focus` con stato, friendly_name, descrizione, punti, esecutori di oggi e attributo `is_completed_today`.
- **Interazione Diretta da Card Membro e Home**:
  - Widget dedicato e prominente in Home con chip veloci per registrare o revocare il completamento di ciascun membro con un solo tocco.
  - Quando si tocca la card di un componente della famiglia, nel pannello personale appare in evidenza il banner *"Attività del Giorno"* con pulsante diretto **`[ Fatta ✓ ]`**.
- **Piena Modificabilità a Posteriori e Audit Trail**:
  - Ogni completamento del Focus Giornaliero è memorizzato come log di tipo `daily_focus`, visibile sia nello storico del membro che nel registro generale con badge `🌟 Giornata del...`.
  - Modificabile a posteriori (data effettiva, punti, esecutore, note) o eliminabile con tracciamento audit in qualsiasi momento.
- **Pannello di Amministrazione Dedicato**:
  - Nuova scheda Admin *"🌟 Giornata del..."* con gestione CRUD delle stanze/attività (nome, icona MDI, punti, descrizione/suggerimento, toggle attiva/disattiva).
  - Funzione di estrazione rapida (`🎲`) e ripristino configurazione iniziale (`↺`).

### ⚡ Miglioramenti
- Visualizzazione immediata dello streak 🔥 attivo dei membri nel widget e nella classifica.
- Sincronizzazione in tempo reale dello stato dell'attività tra Home, modale membro e sensori Home Assistant.

---

## [2.8.7] - 2026-10-06

### ✨ Novità
- **Storico Esecuzioni della Routine con Dettaglio Completo**:
  - Aggiunta la visualizzazione cronologica delle esecuzioni passate all'interno del modale di gestione e posticipo routine (`modal-routine-postpone`), raggiungibile cliccando su qualsiasi routine o attività in scadenza.
  - Per ciascun completamento passato vengono indicati: data e ora formattata, chi l'ha svolta (con avatar/badge membro), punti assegnati e note registrate.
  - Aggiunto il pulsante rapido *"📜 Storico"* anche nella tabella di gestione amministrativa delle routine.
  - Nuovo endpoint API dedicato `GET /api/routine_tasks/history?id=...&name=...` per estrarre lo storico puntuale ordinato cronologicamente.
- **Supporto ad Orario di Scadenza Opzionale per le Routine**:
  - Introdotto il campo opzionale `⏰ Orario Scadenza (HH:MM)` nel form di creazione e modifica routine.
  - Se specificato, l'attività scade a quell'ora prestabilita della giornata (es. `15:30`) e la UI indica con chiarezza `Scade oggi (entro le HH:MM)`.
  - Se non specificato, la routine adotta la modalità standard a **giorno intero**, rimanendo valida per l'intera giornata fino alla mezzanotte.

### ⚡ Miglioramenti
- **Routine a Giorno Intero per Impostazione Predefinita (All-Day Standard)**:
  - Eliminata l'influenza dell'orario di completamento precedente sul calcolo della nuova scadenza.
  - Le date di scadenza vengono ora confrontate a livello di giorno di calendario (`YYYY-MM-DD`): per tutta la giornata odierna l'attività mostra in modo coerente e rassicurante il badge **`🟡 Scade oggi`** (`days_remaining = 0`), senza scattare prematuramente in stato scaduto.

### 🐛 Correzioni Bug
- **Risoluzione Bug Scadenza Anticipata "Fra 1 giorno" / Orario Residuo**:
  - Risolto il bug matematico generato da `Math.ceil` sui millisecondi residui (`diffMs`), che per attività completate nel pomeriggio (come *"Barbiere"*) faceva apparire erroneamente la scritta *"Fra 1 gg"* prima dell'ora esatta di completamento e scattava subito dopo in scaduta saltando lo stato *"Oggi"*.

---

## [2.8.6] - 2026-09-25

### ✨ Novità
- **Orari Promemoria e Riepiloghi Indipendenti per Singolo Utente**:
  - Spostati gli orari e i relativi toggle di attivazione dalla sezione globale Famiglia alla scheda personale di ogni singolo membro.
  - Ciascun membro della famiglia può ora configurare in piena autonomia il proprio orario mattutino (es. 07:30 per un adulto, 08:30 per i ragazzi) e il proprio orario serale (es. 20:30 o 21:30), oppure disattivare il promemoria desiderato.
  - Aggiunto un interruttore master dedicato per ciascun profilo (*"🔔 Abilita Notifiche <Nome>"*) per attivare o disattivare rapidamente tutti gli avvisi personali.
- **Notifica di Riepilogo Serale Arricchita**:
  - Dettaglio puntuale delle faccende scadute con indicazione esatta dei giorni di ritardo: `• <nome> (scaduta da X giorni, +Y pt)`.
  - Elenco delle attività completate oggi con relativo punteggio accumulato.
  - Posizione in classifica con medaglia e calcolo automatico del distacco/vantaggio rispetto ai concorrenti più vicini.
  - Anticipazione delle faccende e delle routine in programma per domani.
  - Messaggi di incoraggiamento e congratulazioni personalizzati.

### ⚡ Miglioramenti
- **Semplificazione e Riorganizzazione Sezione Famiglia**:
  - La prima scheda delle impostazioni notifiche è stata ripensata e snellita: contiene ora unicamente la selezione e la ricerca rapida dei dispositivi condivisi del gruppo famiglia per i compiti comuni.
  - Rimosso qualsiasi dato ridondante per una gestione chiara e intuitiva.
- **Timeout Robusti e Prevenzione Blocchi API**:
  - Aggiunto `AbortSignal.timeout` a tutte le chiamate fetch verso Home Assistant e l'API Supervisor, scongiurando blocchi indefiniti del backend o della UI.

### 🐛 Correzioni Bug
- **Risoluzione Notifiche Ricevute Anche Se Non Impostate**:
  - Eliminato il fallback automatico che ripristinava `notify.notify` (il canale che effettua un broadcast globale a tutti i dispositivi registrati in Home Assistant).
  - Se un utente o la famiglia non ha dispositivi selezionati o ha disattivato le notifiche, il sistema non invia alcuna notifica.
- **Risoluzione Blocco *"Caricamento stato connessione HA..."***:
  - Risolto il blocco infinito del badge di connessione introducendo timeout espliciti sul client e fallback immediato nel blocco `catch`, informando tempestivamente se l'istanza è in modalità Standalone o non raggiungibile.

---

## [2.8.5] - 2026-09-23

### ✨ Novità
- **Matrice Capillare a 12 Eventi di Notifica**:
  - Aggiunti 12 eventi granulari configurabili sia per singolo membro che per tutta la famiglia con tasti rapidi "Attiva Tutti" / "Disattiva Tutti":
    1. 🌅 **Promemoria Mattutino**: Routine e faccende in scadenza oggi.
    2. 🌙 **Riepilogo Serale**: Punti guadagnati oggi, posizione e medaglia classifica.
    3. 🚨 **Avvisi Urgenze**: Faccende e routine scadute.
    4. ⏰ **Preavviso Scadenze**: Avviso preventivo 2 ore prima della scadenza.
    5. 📋 **Task Assegnato a Me**: Compiti singoli affidati a te.
    6. 👥 **Nuovi Task Famiglia**: Attività aperte e disponibili per tutti.
    7. 🌟 **Task Approvato & Punti**: Convalida compito e accredito punti.
    8. ❌ **Task da Rifare**: Compito completato respinto per revisione.
    9. 🎁 **Premio Riscattato**: Riscatto premi dal catalogo.
    10. 🏆 **Vincitore della Settimana**: Proclamazione campione settimanale del podio.
    11. 🥇 **Sorpasso in Classifica**: Avviso quando vieni superato o superi un membro.
    12. 🎖️ **Level Up & Nuovi Badge**: Sblocco traguardi gamification.
- **Azione al Click della Notifica (Deep Link Senza Errori 404)**:
  - Nuova scheda impostazioni per configurare dove indirizzare lo smartphone o lo smartwatch quando si tocca la notifica:
    - *Rilevamento Automatico*: Apre direttamente la schermata di ChoreQuest all'interno di Home Assistant.
    - *Web UI Diretta*: Apre l'interfaccia autonoma sulla porta 9006.
    - *Dashboard Lovelace Home Assistant* (`/lovelace`).
    - *Home Page Home Assistant* (`/`).
    - *URL o Percorso Personalizzato*.
- **Pannello Test Notifiche Avanzato**:
  - Test rapido per tutti i 12 eventi con messaggi realistici, icone dedicate e riscontro immediato della priorità ALTA.

### ⚡ Miglioramenti
- **Separazione Netta Notifiche Personali vs Famiglia ("Predefiniti Famiglia")**:
  - Le notifiche personali (promemoria mattutino, riepilogo serale, compiti assegnati a un membro) vengono recapitate **esclusivamente sui dispositivi privati selezionati** per quel membro, senza disturbare gli altri membri della famiglia.
  - L'opzione *"👥 Inoltra anche a Famiglia"* è ora un'impostazione esplicita e facoltativa, pensata appositamente per chi non ha uno smartphone personale (es. bambini piccoli) o per tablet comuni a muro.

### 🐛 Correzioni Bug
- **Risoluzione Mancato Arrivo Promemoria Mattutino e Riepilogo Serale (FCM Push Priority & TTL)**:
  - Corretto il parametro FCM: impostato `priority: "high"` e `importance: "high"` su tutte le notifiche.
  - Rimosso `ttl: 0` (che faceva scartare istantaneamente la notifica da Google FCM se il telefono era in standby/Doze mode) e impostato un buffer di 24 ore (`ttl: 86400`).
- **Eliminazione Errore 404 al Click della Notifica**:
  - Rimosso il percorso fisso non valido `/chorequest` e implementato il rilevamento automatico del vero slug dell'add-on da `http://supervisor/addons/self/info`.

---

## [2.8.4] - 2026-09-23

### ✨ Novità
- **Ricerca e Filtro Rapido Dispositivi di Notifica**:
  - **Famiglia**: Aggiunta barra di ricerca live per filtrare istantaneamente i dispositivi predefiniti digitando qualsiasi parola chiave (es. "pixel", "giulia", "tablet", "alexa").
  - **Singoli Membri**: Aggiunta barra di ricerca dedicata in ogni scheda membro per individuare e associare subito i dispositivi personali anche in case con decine di dispositivi.
  - **Pannello di Test**: Aggiunto campo di ricerca istantaneo sul selettore del dispositivo per i test manuali.
  - **Tasti Rapidi "Tutti" / "Nessuno"**: Aggiunti pulsanti per selezionare o deselezionare con un click tutti i dispositivi (anche filtrati) per la famiglia e per ogni membro.

### 🐛 Correzioni Bug
- **Risoluzione Automatica e Priorità Servizi `notify.mobile_app_*`**:
  - Risolto il mancato recapito delle notifiche quando veniva selezionata l'entità `notify.<dispositivo>` anziché il servizio `notify.mobile_app_<dispositivo>`. L'API ora mappa e indirizza automaticamente qualsiasi chiamata verso il servizio corretto registrato dall'app Home Assistant Companion.
  - Deduplicazione intelligente della lista dispositivi: eliminati i duplicati non funzionanti e assegnati i friendly name ufficiali (es. *"Pixel 7"*, *"Samsung A40 Giulia"*, *"11T Pro"*, *"Galaxy Watch7"*) ai servizi `mobile_app_*`.
- **Correzione Notifiche Persistenti (`notify.persistent_notification`)**:
  - Ripulito il payload inviato a `persistent_notification/create` rimuovendo i parametri `data` incompatibili con lo schema di Home Assistant, eliminando l'errore 400 Bad Request.
- **Retrocompatibilità e Auto-Aliasing**:
  - Qualsiasi configurazione già salvata nel database contenente `notify.<dispositivo>` viene automaticamente normalizzata ed eseguita verso `notify.mobile_app_<dispositivo>`.

---

## [2.8.3] - 2026-09-23

### 🐛 Correzioni Bug
- **Polyfill Fetch Universale (Node.js & Alpine Container)**: Risolto l'errore `fetch is not defined` che impediva al backend Node.js dell'add-on di comunicare con gli endpoint Home Assistant (`/states` e `/services`). Implementato un polyfill nativo autonomo basato sui moduli standard `http` e `https` di Node.js, che garantisce il funzionamento di `fetch` su qualsiasi versione di Node (Node 14, 16, 18, 20, 22) e qualsiasi base Alpine senza dipendenze npm esterne.
- **Risoluzione Chiamate API Home Assistant**: Ora tutte le chiamate interne verso `/states`, `/services`, l'aggiornamento dei sensori virtuali di ChoreQuest, l'invio delle notifiche e l'endpoint `/api/debug/ha` completano con successo le richieste HTTP verso il Supervisor `http://supervisor/core/api`.
- **Supporto Redirect HTTP/HTTPS & Timeout**: Il motore di richiesta gestisce automaticamente i reindirizzamenti (301, 302, 307, 308) e applica protezioni di timeout contro blocchi di rete.

### ⚡ Miglioramenti
- **Aggiornamento Immagine Base Dockerfile**: Aggiornata l'immagine base predefinita a `ghcr.io/home-assistant/amd64-base:3.20` per fornire runtime Alpine e Node.js moderni.
- **Rilevamento Versione Dinamico**: L'endpoint `/api/system/check_update` legge ora in tempo reale la versione da `package.json` anziché usare una costante statica.

---

## [2.8.2] - 2026-09-22

### ✨ Novità & Multi-Dispositivo per Famiglia e Membri
- **Supporto Multi-Dispositivo Completo**:
  - **Membri della Famiglia**: Ogni membro può ora associare contemporaneamente **più smartphone, tablet e canali** (es. iPhone personale + Tablet Android + Notifica Persistente HA). Tutti i dispositivi selezionati riceveranno in parallelo promemoria, riepiloghi serali e avvisi per nuove faccende assegnate.
  - **Dispositivi Predefiniti Famiglia**: La famiglia può ora selezionare una lista multipla di dispositivi predefiniti (`default_services`), con contatore dinamico e fallback automatico per i membri che scelgono di utilizzare le impostazioni generali.
- **Risoluzione Definitiva Connessione Supervisor & Iniezione Token S6**:
  - Risolto il mancato passaggio delle variabili d'ambiente in ambienti Docker HA Add-on tramite `/usr/bin/with-contenv sh` in `run.sh`.
  - Motore di fallback a 4 livelli per il recupero del token Supervisor (`process.env.SUPERVISOR_TOKEN`, `process.env.HASSIO_TOKEN`, `/run/s6/container_environment/SUPERVISOR_TOKEN`, `/var/run/s6/container_environment/SUPERVISOR_TOKEN`, token Long-Lived manuale).
  - Invio simultaneo delle intestazioni `Authorization: Bearer` e `X-Supervisor-Token`.
- **Nuovo Strumento di Diagnostica Live Home Assistant**:
  - Nuovo endpoint API `/api/debug/ha` e modale interattivo *"Diagnostica HA"* accessibile con un click dalla barra Notifiche, che mostra in tempo reale stato del token, sorgente, risposta degli endpoint `/states` e `/services` ed elenco di tutte le entità e smartphone rilevati.
- **Pannello Test Notifiche Multi-Target**:
  - Possibilità di testare istantaneamente l'invio verso:
    - 📢 *Tutta la Famiglia* (tutti i dispositivi di default);
    - 👤 *Membro Specifico* (tutti i dispositivi associati a quell'utente);
    - 📱 *Singolo Dispositivo* specifico.
- **Connessione Manuale Avanzata (Opzionale)**:
  - Possibilità di inserire nelle impostazioni un URL personalizzato Home Assistant e un Token di Accesso a Lungo Termine per installazioni esterne o standalone.

---

## [2.8.1] - 2026-09-22

### ✨ Novità & Rilevamento Esteso Dispositivi
- **Scansione Multi-Livello Dispositivi Mobile & Entità**: Rilevamento unificato e universale per qualsiasi istanza di Home Assistant:
  - Scansione diretta entità `notify.*` da `/states`.
  - Riconoscimento automatico di tutti gli smartphone e tablet collegati tramite l'app Companion da `device_tracker.*` e sensori batteria `sensor.*_battery_level` (con mappatura automatica a `notify.mobile_app_<nome_dispositivo>` e recupero del `friendly_name` ufficiale).
  - Scansione servizi registrati sotto il dominio `notify` da `/services`.
- **Aggiunta Servizi ed Entità Personalizzate con 1 Click**: Nuovo pulsante *"Aggiungi Servizio Manuale"* che permette all'utente di inserire qualsiasi ID entità o servizio di notifica (`notify.telegram`, `notify.alexa_media_*`, gruppi personalizzati, ecc.), rendendoli immediatamente disponibili nei selettori di tutta la famiglia.
- **Supporto Invio Diretto & Fallback Modern Entity Platform**: Gestione automatica dell'invio sia tramite endpoint di servizio `/services/notify/<servizio>` che con l'azione universale `notify.send_message` con target entity_id, garantendo compatibilità totale con le ultime versioni di Home Assistant 2024/2025/2026.
- **Badge di Stato Connessione Live**: Indicatore dinamico in tempo reale nella sezione Notifiche che mostra lo stato di connessione alle API Home Assistant e il numero esatto di dispositivi ed entità rilevati.

---

## [2.8.0] - 2026-09-22

### ✨ Novità
- **Scansione Reale Servizi & Dispositivi Notifica Home Assistant**: Rilevamento automatico di tutte le entità `notify.*` e dei dispositivi mobile reali (`mobile_app_*`) tramite le API Supervisor (`/states` e `/services`), con visualizzazione dei nomi amichevoli reali (`friendly_name`). Eliminati tutti i dispositivi fittizi/placeholder di test.
- **Preferenze Granulari per Membro della Famiglia**: Ogni utente può associare il proprio dispositivo personale e personalizzare in modo indipendente i 4 interruttori di notifica:
  - 🌅 *Promemoria Mattina* (avviso quotidiano sulle attività della giornata).
  - 🌙 *Riepilogo Serale* (bilancio dei punti guadagnati, classifica e task da completare).
  - 🚨 *Avvisi Urgenze & Scadenze* (faccende scadute o ad alta priorità).
  - 📋 *Nuovi Task Assegnati* (notifica istantanea all'assegnazione di un nuovo compito).
- **Riepilogo Serale Automatico (Evening Recap)**: Motore di riepilogo serale a orario programmabile (default `20:30`) che calcola per ogni membro:
  - Punti guadagnati oggi e compiti completati durante la giornata.
  - Posizione e medaglia nella classifica settimanale (🥇, 🥈, 🥉).
  - Conteggio faccende in sospeso o scadute da terminare prima di andare a dormire.
- **Riprogettazione Menu Navigazione Admin (No Scroll)**: Sostituita la barra a scorrimento orizzontale con una griglia CSS responsive pulita ed elegante (`grid-cols-2 sm:grid-cols-4 lg:grid-cols-8`) che rende accessibili tutti gli 8 pannelli di amministrazione con 1 solo click senza dover scorrere.

### 🛠️ Miglioramenti & Correzioni
- **Pannello Test Notifiche Completo**: Aggiunta la possibilità di simulare ed inviare notifiche di prova per Riepilogo Serale, Promemoria Mattina, Allarme Urgente e Notifica Generica verso qualsiasi dispositivo selezionato.
- **Struttura Dati Notifiche Flessibile**: Salvataggio e migrazione automatica delle impostazioni di notifica e dei flag individuali `members_config` all'interno del database JSON.

---

## [2.7.0] - 2026-09-22

### ✨ Novità & Notifiche Native Home Assistant
- **Motore Notifiche Diretto**: Invio nativo delle notifiche tramite Supervisor API (`notify.*`) senza necessità di creare automazioni esterne in Home Assistant.
- **Mappatura Membri ➔ Dispositivi**: Associazione individuale di ciascun membro della famiglia al proprio dispositivo smartphone/tablet personale o al servizio generale di famiglia (`notify.notify`).
- **Canali Android & Priorità iOS Dedicati**:
  - `ChoreQuest_Urgent` (Priorità Alta per compiti scaduti con possibilità di impostare suonerie/allarmi persistenti su Android).
  - `ChoreQuest_Reminders` (Priorità Standard per promemoria mattutini e compiti in scadenza).
  - `ChoreQuest_General` (Per nuove assegnazioni compiti e vincitori settimanali).
- **Criteri di Notifica Granulari**: Selezione della policy di notifica per ciascuna routine e task singolo (*Preavviso + Scadenza*, *Solo Scadenza & Scadute*, *Solo se Scaduta*, *Disattivata*).
- **Promemoria Giornaliero Schedulato**: Invio programmato a orario configurabile (es. `08:30`) con riepilogo personalizzato per membro e protezione anti-duplicati.
- **Notifiche Istantanee**: Avviso immediato sul cellulare all'assegnazione di un nuovo task singolo.
- **Pannello Test Notifiche Live**: Strumento integrato nella sezione Admin per inviare notifiche di prova immediate.

### 🛠️ Miglioramenti & Correzioni
- **Ordinamento Cronologico**: L'elenco delle attività del singolo membro ordina rigorosamente per data e orario effettivo di esecuzione, recependo modifiche orarie retroattive.
- **Modifica Rapida**: Aggiunto il pulsante "Modifica" accanto a ogni singola riga nella cronologia delle attività del membro.
- **Audit Trail & Fuso Orario**: Formattazione locale corretta delle date e degli orari negli audit log delle modifiche.
- **Rilevamento Profilo HA**: Acquisizione precisa del nome profilo visualizzato di Home Assistant (`hass.user.name`).

---

## [2.6.0] - 2026-09-08

### ✨ Novità
- **Audit Trail Completo**: Registrazione e visualizzazione dello storico di tutte le modifiche apportate alle attività.
- **Integrazione Profilo Utente**: Tracciamento di chi compie le modifiche e le registrazioni.
- **Selezione Data/Ora Flessibile**: Possibilità di retrodatare o programmare le registrazioni e i task.

---

## [2.5.0] - 2026-08-20

### ✨ Novità
- **Task Splitting**: Possibilità di dividere un compito in più parti completando la prima parte a 0 punti.
- **Posticipo Scadenze Routine**: Pulsanti rapidi per posticipare la scadenza di una routine (+1g, +3g, +1sett).
- **Libreria Icone Estesa**: Oltre 450 icone MDI e set completo di emoji.
- **Filtri Rapidi**: Filtro per routine urgenti e compiti ad alta priorità.

---

## [2.0.0] - 2026-08-01

### ✨ Novità
- **Rilascio Ufficiale Add-on Home Assistant**: Architettura Node.js autonoma con Ingress e sincronizzazione sensori Core API.
