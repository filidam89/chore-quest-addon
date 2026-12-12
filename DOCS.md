# 🏆 ChoreQuest — Documentazione & App Android

## 📱 Scarica App Android (Notifiche Push Google Firebase + Deep Link)

Scarica e installa l'app Android nativa direttamente sul tuo smartphone:

- **Download diretto HTTPS (consigliato):**  
  [⬇️ Scarica ChoreQuest.apk (v2.12.1)](https://raw.githubusercontent.com/filidam89/chore-quest-addon/main/public/downloads/ChoreQuest.apk)
- **Download da rete locale LAN:**  
  `http://<IP-HOME-ASSISTANT>:9006/api/app/download/apk`

### Configurazione rapida sull'App Android:
1. Apri l'app **ChoreQuest** installata sul telefono.
2. Inserisci l'indirizzo del server (es. `http://192.168.1.12:9006` in casa, oppure `https://home.filippodambrosio.it/chorequest` se esposto).
3. Premi **🔍 Verifica Connessione & Carica Membri**, scegli il tuo profilo familiare e premi **💾 Salva, Registra Push & Apri ChoreQuest**.
4. Il telefono verrà registrato automaticamente su **Firebase Cloud Messaging (FCM)** per ricevere notifiche push istantanee indipendenti da Home Assistant, con apertura diretta del task al click!

---

## ⚙️ Impostazioni dentro ChoreQuest
- **App Android & Firebase Push**: `Admin ➔ ⚙️ Regole` (oppure tasto rapido `📱 Scarica App Android` in alto nella pagina Admin e nella scheda `🔔 Notifiche`).
- **Notifiche Home Assistant**: `Admin ➔ 🔔 Notifiche`.
- **Giornata del... (Focus Stanze)**: `Admin ➔ 🌟 Giornata del...`.
